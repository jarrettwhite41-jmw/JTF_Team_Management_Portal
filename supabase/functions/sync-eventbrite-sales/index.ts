import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

type ShowRow = {
  show_id: number;
  show_date: string;
  show_time: string | null;
  venue: string | null;
  program_category: string | null;
  show_types: { show_type_name: string } | null;
};

type TicketingRow = {
  show_id: number;
  external_event_id: string | null;
};

type ConfirmedLink = {
  show_id: number;
  event_id: string;
  event_name: string;
  event_start_local: string;
  show_date: string;
  show_time: string | null;
  show_type_name: string;
  match_method: 'manual' | 'automatic';
};

type AutoMatchBlock = { show_id: number };

type EventbriteEvent = {
  id: string;
  name?: { text?: string };
  start?: { local?: string };
  url?: string;
  capacity?: number;
  status?: string;
};

type EventbriteOrder = { costs?: { gross?: { major_value?: string } } };
type EventbriteAttendee = { cancelled?: boolean; refunded?: boolean };

function compareName(left?: string | null, right?: string | null): boolean | null {
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!left?.trim() || !right?.trim()) return null;
  return normalize(left) === normalize(right);
}

function compareTime(eventStart?: string | null, showTime?: string | null): boolean | null {
  const eventTime = eventStart?.match(/^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/);
  const time = showTime?.match(/^(\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/);
  if (!eventTime || !time) return null;
  return eventTime[1] === time[1] && eventTime[2] === time[2] &&
    Number(eventTime[3] ?? 0) === Number(time[3] ?? 0);
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

async function fetchEventbritePages<T>(url: string, token: string, collection: string): Promise<T[]> {
  const items: T[] = [];
  const seenContinuations = new Set<string>();
  let next: string | null = url;

  while (next) {
    const response = await fetch(next, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Eventbrite ${collection} request failed (${response.status}).`);

    const page: {
      pagination?: { has_more_items?: boolean; continuation?: string };
      [key: string]: unknown;
    } = await response.json();
    if (!Array.isArray(page[collection]) || typeof page.pagination?.has_more_items !== 'boolean') {
      throw new Error(`Eventbrite returned invalid ${collection} data.`);
    }
    items.push(...page[collection] as T[]);

    if (!page.pagination?.has_more_items) break;
    const continuation = page.pagination.continuation;
    if (!continuation || seenContinuations.has(continuation)) {
      throw new Error(`Eventbrite ${collection} pagination could not be completed.`);
    }
    seenContinuations.add(continuation);
    const nextUrl = new URL(url);
    nextUrl.searchParams.set('continuation', continuation);
    next = nextUrl.toString();
  }
  return items;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return json(500, { error: 'Supabase server environment is not configured.' });

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json(401, { error: 'Authentication required.' });
  const authClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } } });
  const supabase = createClient(url, serviceKey);

  try {
    const { data: { user }, error: userError } = await authClient.auth.getUser();
    if (userError || !user) return json(401, { error: 'Invalid session.' });
    const { data: teamAccess, error: teamError } = await supabase
      .from('portal_user_access')
      .select('access_id,portal_role')
      .eq('auth_user_id', user.id)
      .eq('portal_name', 'team')
      .eq('is_active', true)
      .maybeSingle();
    if (teamError) return json(500, { error: 'Unable to verify Team portal access.' });
    if (!teamAccess) return json(403, { error: 'Active Team portal access is required.' });

    let mode: unknown;
    let body: Record<string, unknown> = {};
    const requestBody = await req.text();
    if (requestBody) {
      try {
        const parsed: unknown = JSON.parse(requestBody);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          return json(400, { error: 'Invalid request body.' });
        }
        body = parsed as Record<string, unknown>;
        mode = body.mode;
      } catch {
        return json(400, { error: 'Invalid request body.' });
      }
    }
    if (mode !== undefined && mode !== 'review' && mode !== 'confirm' && mode !== 'unconfirm' && mode !== 'summary') return json(400, { error: 'Invalid request mode.' });
    if (mode !== undefined && mode !== 'summary' && !['admin', 'manager'].includes(teamAccess.portal_role)) {
      return json(403, { error: 'Only Team admins and managers can review Eventbrite links.' });
    }
    if (mode === 'summary') {
      const { data: links, error, count } = await supabase
        .from('eventbrite_confirmed_links')
        .select('show_id,event_id,show_date,show_time,show_type_name,last_synced_at,match_method', { count: 'exact' });
      if (error || count === null || !links || links.length !== count) {
        return json(500, { error: 'Unable to load confirmed Eventbrite links.' });
      }
      return json(200, { success: true, links });
    }
    if (mode === 'unconfirm') {
      if (typeof body.showId !== 'number' || !Number.isSafeInteger(body.showId) ||
          typeof body.eventId !== 'string' || !body.eventId.trim()) {
        return json(400, { error: 'Invalid Eventbrite confirmation.' });
      }
      const { error } = await supabase.rpc('unconfirm_eventbrite_link', {
        p_user_id: user.id, p_show_id: body.showId, p_expected_event_id: body.eventId,
      });
      if (error?.code === 'P0001') return json(409, { error: 'The confirmed link changed. Refresh and review it again.' });
      if (error) return json(500, { error: 'Unable to remove the Eventbrite confirmation.' });
      return json(200, { success: true });
    }

    const { data: config, error: configError } = await supabase
      .from('ticketing_integrations')
      .select('api_key,organization_id,is_active')
      .eq('platform', 'eventbrite')
      .maybeSingle();
    if (configError) throw new Error('Unable to load Eventbrite integration settings.');
    if (!config?.is_active) {
      if (mode === 'review' || mode === 'confirm') return json(400, { error: 'Eventbrite is not active.' });
      return json(200, { success: true, skipped: true, syncedShows: 0, message: 'Eventbrite is not active.' });
    }
    const token = config.api_key?.trim();
    const organization = config.organization_id?.trim();
    if (!token || !organization) throw new Error('Eventbrite integration is missing its API key or organization ID.');

    const { data: shows, error: showsError, count: showCount } = await supabase
      .from('show_information')
      .select('show_id,show_date,show_time,venue,program_category,show_types(show_type_name)', { count: 'exact' })
      .returns<ShowRow[]>();
    if (showsError) throw new Error('Unable to load shows for Eventbrite sync.');
    if (showCount === null || !shows || shows.length !== showCount) throw new Error('Unable to load the complete show list for Eventbrite sync.');
    const { data: existing, error: existingError, count: existingCount } = await supabase
      .from('show_ticketing')
      .select('show_id,external_event_id', { count: 'exact' })
      .eq('platform', 'eventbrite')
      .returns<TicketingRow[]>();
    if (existingError) throw new Error('Unable to load existing Eventbrite show links.');
    if (existingCount === null || !existing || existing.length !== existingCount) throw new Error('Unable to load all Eventbrite show links.');
    const { data: confirmed, error: confirmedError, count: confirmedCount } = await supabase
      .from('eventbrite_confirmed_links')
      .select('show_id,event_id,event_name,event_start_local,show_date,show_time,show_type_name,match_method', { count: 'exact' })
      .returns<ConfirmedLink[]>();
    if (confirmedError || confirmedCount === null || !confirmed || confirmed.length !== confirmedCount) {
      throw new Error('Unable to load all confirmed Eventbrite links.');
    }
    const { data: blocks, error: blockError, count: blockCount } = await supabase
      .from('eventbrite_auto_match_blocks')
      .select('show_id', { count: 'exact' })
      .returns<AutoMatchBlock[]>();
    if (blockError || blockCount === null || !blocks || blocks.length !== blockCount) {
      throw new Error('Unable to load Eventbrite automatic-match exclusions.');
    }
    const blockedShows = new Set(blocks.map((block) => block.show_id));

    const base = 'https://www.eventbriteapi.com/v3';
    const events = await fetchEventbritePages<EventbriteEvent>(
      `${base}/organizations/${encodeURIComponent(organization)}/events/?status=all&page_size=100`,
      token,
      'events',
    );
    const eventIds = new Set<string>();
    for (const event of events) {
      if (typeof event?.id !== 'string' || !event.id.trim() || eventIds.has(event.id)) {
        throw new Error('Eventbrite returned invalid or duplicate event IDs.');
      }
      eventIds.add(event.id);
    }
    if (mode === 'review') {
      const showById = new Map(shows.map((show) => [show.show_id, show]));
      const confirmedByShow = new Map(confirmed.map((link) => [link.show_id, link]));
      const existingByShow = new Map(existing.map((link) => [link.show_id, link.external_event_id]));
      const showInfo = (show: ShowRow) => ({
        showId: show.show_id,
        date: show.show_date,
        time: show.show_time,
        name: show.show_types?.show_type_name ?? 'Unknown show',
        venue: show.venue,
        existingEventId: existingByShow.get(show.show_id) ?? null,
        confirmedEventId: confirmedByShow.get(show.show_id)?.event_id ?? null,
        matchMethod: confirmedByShow.get(show.show_id)?.match_method ?? null,
        autoMatchBlocked: blockedShows.has(show.show_id),
        excluded: show.program_category === 'jtf_presents' ||
          show.show_types?.show_type_name?.trim().toLowerCase() === 'jtf presents',
      });
      const linksByEvent = new Map<string, number[]>();
      for (const row of existing) {
        if (!row.external_event_id) continue;
        const links = linksByEvent.get(row.external_event_id) ?? [];
        links.push(row.show_id);
        linksByEvent.set(row.external_event_id, links);
      }
      for (const row of confirmed) {
        const links = linksByEvent.get(row.event_id) ?? [];
        if (!links.includes(row.show_id)) links.push(row.show_id);
        linksByEvent.set(row.event_id, links);
      }
      const reviewEvents = events.map((event) => ({
        eventId: String(event.id),
        name: event.name?.text ?? 'Unknown event',
        startsAt: event.start?.local ?? null,
        linkedShows: (linksByEvent.get(String(event.id)) ?? [])
          .map((id) => showById.get(id))
          .filter((show): show is ShowRow => !!show)
          .map(showInfo),
        dateCandidates: shows.filter((show) =>
          event.start?.local && show.show_date === event.start.local.slice(0, 10)
        ).map((show) => ({
          ...showInfo(show),
          nameMatches: compareName(event.name?.text, show.show_types?.show_type_name),
          timeMatches: compareTime(event.start?.local, show.show_time),
        })).sort((a, b) => Number(a.excluded) - Number(b.excluded) ||
          (Number(b.timeMatches === true) * 2 + Number(b.nameMatches === true)) -
          (Number(a.timeMatches === true) * 2 + Number(a.nameMatches === true))),
      }));
      const missingEvents = [...linksByEvent.entries()]
        .filter(([eventId]) => !eventIds.has(eventId))
        .flatMap(([eventId, showIds]) => showIds.map((showId) => ({
          eventId,
          show: showById.has(showId) ? showInfo(showById.get(showId)!) : null,
        })));
      return json(200, { success: true, events: reviewEvents, missingEvents });
    }
    if (mode === 'confirm') {
      if (typeof body.eventId !== 'string' || typeof body.showId !== 'number' ||
          !Number.isSafeInteger(body.showId) || typeof body.eventName !== 'string' ||
          typeof body.eventStart !== 'string' || typeof body.showDate !== 'string' ||
          (body.showTime !== null && typeof body.showTime !== 'string') ||
          typeof body.showName !== 'string' ||
          (body.existingEventId !== null && typeof body.existingEventId !== 'string') ||
          (body.confirmedEventId !== null && typeof body.confirmedEventId !== 'string')) {
        return json(400, { error: 'Invalid Eventbrite confirmation.' });
      }
      const event = events.find((item) => item.id === body.eventId);
      if (!event || event.name?.text !== body.eventName || event.start?.local !== body.eventStart) {
        return json(409, { error: 'The Eventbrite event changed. Refresh and review it again.' });
      }
      const { error } = await supabase.rpc('confirm_eventbrite_link', {
        p_user_id: user.id,
        p_show_id: body.showId,
        p_event_id: event.id,
        p_event_name: event.name.text,
        p_event_start_local: event.start.local,
        p_expected_show_date: body.showDate,
        p_expected_show_time: body.showTime,
        p_expected_show_type_name: body.showName,
        p_expected_existing_event_id: body.existingEventId,
        p_expected_confirmed_event_id: body.confirmedEventId,
      });
      if (error) {
        if (error.code === '23505' || error.code === 'P0001') {
          return json(409, { error: 'The link could not be confirmed. It may have changed or already be linked to another show; refresh and review it again.' });
        }
        return json(500, { error: 'Unable to save the Eventbrite confirmation.' });
      }
      return json(200, { success: true });
    }
    const confirmedByEvent = new Map(confirmed.map((link) => [link.event_id, link]));
    const confirmedShows = new Set(confirmed.map((link) => link.show_id));
    const existingByShow = new Map(existing.map((row) => [row.show_id, row.external_event_id]));
    const missingConfirmedEvents = confirmed.filter((link) => !eventIds.has(link.event_id)).length;
    const availableShows = new Map(shows.map((show) => [show.show_id, show]));
    const exactMatches = events.map((event) => ({
      event,
      shows: shows.filter((show) =>
        show.program_category !== 'jtf_presents' &&
        show.show_types?.show_type_name?.trim().toLowerCase() !== 'jtf presents' &&
        !!event.start?.local && event.start.local.slice(0, 10) === show.show_date &&
        compareTime(event.start.local, show.show_time) === true &&
        compareName(event.name?.text, show.show_types?.show_type_name) === true),
    }));
    const exactMatchCounts = new Map<number, number>();
    for (const match of exactMatches) {
      for (const show of match.shows) {
        exactMatchCounts.set(show.show_id, (exactMatchCounts.get(show.show_id) ?? 0) + 1);
      }
    }
    const candidates = events.map((event) => {
      const link = confirmedByEvent.get(event.id);
      const show = link ? availableShows.get(link.show_id) : undefined;
      if (!link) {
        const matches = exactMatches.find((match) => match.event.id === event.id)?.shows ?? [];
        const matched = matches.length === 1 ? matches[0] : undefined;
        const oldEvent = matched ? existingByShow.get(matched.show_id) ?? null : null;
        if (matched && exactMatchCounts.get(matched.show_id) === 1 &&
            !confirmedShows.has(matched.show_id) && !blockedShows.has(matched.show_id) &&
            (oldEvent === null || oldEvent === event.id) &&
            !existing.some((row) => row.show_id !== matched.show_id && row.external_event_id === event.id)) {
          return { event, show: matched, automaticMatch: true, expectedExistingEventId: oldEvent };
        }
        return { event, show: null, automaticMatch: false, expectedExistingEventId: null };
      }
      if (!show || show.program_category === 'jtf_presents' ||
          show.show_types?.show_type_name?.trim().toLowerCase() === 'jtf presents' ||
          !link || event.name?.text !== link.event_name || event.start?.local !== link.event_start_local ||
          show.show_date !== link.show_date || show.show_time !== link.show_time ||
          show.show_types?.show_type_name !== link.show_type_name ||
          !event.start?.local || event.start.local.slice(0, 10) !== show.show_date) {
        return { event, show: null, automaticMatch: false, expectedExistingEventId: null };
      }
      return { event, show, automaticMatch: false, expectedExistingEventId: null };
    });
    const matchCounts = new Map<number, number>();
    for (const { show } of candidates) {
      if (show) matchCounts.set(show.show_id, (matchCounts.get(show.show_id) ?? 0) + 1);
    }
    const updates = [];
    let skippedEvents = 0;

    for (const { event, show, automaticMatch, expectedExistingEventId } of candidates) {
      if (!show || matchCounts.get(show.show_id) !== 1) {
        skippedEvents++;
        continue;
      }
      const eventPath = `${base}/events/${encodeURIComponent(String(event.id))}`;
      const orders = await fetchEventbritePages<EventbriteOrder>(`${eventPath}/orders/`, token, 'orders');
      const attendees = await fetchEventbritePages<EventbriteAttendee>(`${eventPath}/attendees/`, token, 'attendees');
      if (attendees.some((attendee) => attendee.cancelled || attendee.refunded)) {
        throw new Error('Eventbrite returned a cancelled or refunded attendee. Sales need review before syncing.');
      }
      const gross = orders.reduce((sum, order) => {
        const amount = order.costs?.gross?.major_value;
        if (typeof amount !== 'string' || !amount.trim()) throw new Error('Eventbrite returned an invalid revenue amount.');
        return sum + Number(amount);
      }, 0);
      if (!Number.isFinite(gross)) throw new Error('Eventbrite returned an invalid revenue amount.');
      updates.push({
        show_id: show.show_id,
        event_id: event.id,
        event_name: event.name!.text,
        event_start_local: event.start!.local,
        external_event_url: event.url || '',
        total_capacity: event.capacity || 100,
        sold_count: attendees.length,
        gross_revenue: Math.round(gross * 100) / 100,
        ticket_status: event.status === 'completed' ? 'closed' : 'open',
        automatic_match: automaticMatch === true,
        expected_existing_event_id: expectedExistingEventId ?? null,
      });
    }

    if (updates.length) {
      const { error } = await supabase.rpc('save_confirmed_eventbrite_sales', { p_user_id: user.id, p_updates: updates });
      if (error) throw new Error('Unable to save Eventbrite ticketing data.');
    }
    const { error: statusError } = await supabase.from('ticketing_integrations')
      .update({ last_synced_at: new Date().toISOString(), sync_status: 'success', sync_error: null })
      .eq('platform', 'eventbrite');
    if (statusError) throw new Error('Eventbrite data synced, but the integration status could not be updated.');

    return json(200, {
      success: true,
      syncedShows: updates.length,
      skippedEvents,
      missingConfirmedEvents,
      message: `Eventbrite sync updated ${updates.length} shows; ${skippedEvents} events were skipped; ${missingConfirmedEvents} confirmed events were not returned by Eventbrite.${skippedEvents || missingConfirmedEvents ? ' Review Eventbrite links; skipped events may include non-theater events.' : ''}`,
    });
  } catch (error) {
    return json(500, { error: error instanceof Error ? error.message : 'Eventbrite sync failed.' });
  }
});
