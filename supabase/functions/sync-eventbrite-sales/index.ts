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
  show_date: string;
  show_time: string | null;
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
  const eventTime = eventStart?.match(/^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/);
  const time = showTime?.match(/^(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/);
  return eventTime && time ? eventTime[1] === time[1] : null;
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
        .select('show_id,event_id,show_date,show_time,show_type_name,last_synced_at', { count: 'exact' });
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
      .select('show_id,event_id,show_date,show_time,match_method', { count: 'exact' })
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
      })).filter((event) =>
        event.linkedShows.length > 0 || event.dateCandidates.some((candidate) => !candidate.excluded)
      );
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
          !Number.isSafeInteger(body.showId) || typeof body.showDate !== 'string' ||
          (body.showTime !== null && typeof body.showTime !== 'string') ||
          typeof body.showName !== 'string' ||
          (body.existingEventId !== null && typeof body.existingEventId !== 'string') ||
          (body.confirmedEventId !== null && typeof body.confirmedEventId !== 'string')) {
        return json(400, { error: 'Invalid Eventbrite confirmation.' });
      }
      const event = events.find((item) => item.id === body.eventId);
      if (!event || !event.start?.local || event.start.local.slice(0, 10) !== body.showDate ||
          typeof body.showTime !== 'string' || compareTime(event.start.local, body.showTime) !== true) {
        return json(409, { error: 'The Eventbrite event date and time must match the show. Refresh and review it again.' });
      }
      const eventName = event.name?.text;
      if (!eventName?.trim()) return json(409, { error: 'The Eventbrite event title is unavailable.' });
      const { error } = await supabase.rpc('confirm_eventbrite_link', {
        p_user_id: user.id,
        p_show_id: body.showId,
        p_event_id: event.id,
        p_event_name: eventName,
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
    const isJtfPresents = (show: ShowRow) =>
      show.program_category === 'jtf_presents' ||
      show.show_types?.show_type_name?.trim().toLowerCase() === 'jtf presents';
    const eligibleShows = shows.filter((show) => !isJtfPresents(show));
    const eligibleShowIds = new Set(eligibleShows.map((show) => show.show_id));
    const confirmedByShow = new Map(confirmed.map((link) => [link.show_id, link]));
    const confirmedEventOwner = new Map(confirmed.map((link) => [link.event_id, link.show_id]));
    const existingByShow = new Map(existing.map((row) => [row.show_id, row.external_event_id]));
    const eventById = new Map(events.map((event) => [event.id, event]));
    const eventsByDateTime = new Map<string, EventbriteEvent[]>();
    for (const event of events) {
      const match = event.start?.local?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
      if (!match) continue;
      const key = `${match[1]}T${match[2]}`;
      const list = eventsByDateTime.get(key) ?? [];
      list.push(event);
      eventsByDateTime.set(key, list);
    }
    const showsByDateTimeCount = new Map<string, number>();
    for (const show of eligibleShows) {
      const timeMatch = show.show_time?.match(/^(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/);
      if (!timeMatch) continue;
      const key = `${show.show_date}T${timeMatch[1]}`;
      showsByDateTimeCount.set(key, (showsByDateTimeCount.get(key) ?? 0) + 1);
    }

    let missingConfirmedEvents = 0;
    let skippedEvents = 0;
    for (const link of confirmed) {
      if (!eligibleShowIds.has(link.show_id)) {
        skippedEvents++;
      } else if (!eventById.has(link.event_id)) {
        missingConfirmedEvents++;
      }
    }

    const candidates: {
      show: ShowRow;
      event: EventbriteEvent;
      automaticMatch: boolean;
      expectedExistingEventId: string | null;
    }[] = [];

    for (const show of eligibleShows) {
      const link = confirmedByShow.get(show.show_id);
      if (link) {
        const event = eventById.get(link.event_id);
        if (!event) continue;
        if (show.show_date !== link.show_date || show.show_time !== link.show_time ||
            !event.start?.local || event.start.local.slice(0, 10) !== show.show_date ||
            compareTime(event.start.local, show.show_time) !== true) {
          skippedEvents++;
          continue;
        }
        candidates.push({ show, event, automaticMatch: false, expectedExistingEventId: null });
        continue;
      }

      if (blockedShows.has(show.show_id)) {
        continue;
      }
      const timeMatch = show.show_time?.match(/^(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/);
      if (!timeMatch) {
        if (existingByShow.has(show.show_id)) skippedEvents++;
        continue;
      }
      const key = `${show.show_date}T${timeMatch[1]}`;
      const matchingEvents = eventsByDateTime.get(key) ?? [];
      const showCountAtSlot = showsByDateTimeCount.get(key) ?? 0;
      if (matchingEvents.length === 0) {
        continue;
      }
      if (showCountAtSlot !== 1 || matchingEvents.length !== 1) {
        skippedEvents++;
        continue;
      }
      const event = matchingEvents[0];
      const owner = confirmedEventOwner.get(event.id);
      if (owner !== undefined && owner !== show.show_id) {
        skippedEvents++;
        continue;
      }
      const oldEvent = existingByShow.get(show.show_id) ?? null;
      if ((oldEvent !== null && oldEvent !== event.id) ||
          existing.some((row) => row.show_id !== show.show_id && row.external_event_id === event.id)) {
        skippedEvents++;
        continue;
      }
      candidates.push({ show, event, automaticMatch: true, expectedExistingEventId: oldEvent });
    }

    const eventMatchCounts = new Map<string, number>();
    for (const { event } of candidates) {
      eventMatchCounts.set(event.id, (eventMatchCounts.get(event.id) ?? 0) + 1);
    }

    const updates = [];
    const refundReviewShows: string[] = [];

    for (const { event, show, automaticMatch, expectedExistingEventId } of candidates) {
      if (eventMatchCounts.get(event.id) !== 1) {
        skippedEvents++;
        continue;
      }
      const eventPath = `${base}/events/${encodeURIComponent(String(event.id))}`;
      const orders = await fetchEventbritePages<EventbriteOrder>(`${eventPath}/orders/`, token, 'orders');
      const attendees = await fetchEventbritePages<EventbriteAttendee>(`${eventPath}/attendees/`, token, 'attendees');
      if (attendees.some((attendee) => attendee.cancelled || attendee.refunded)) {
        refundReviewShows.push(`${show.show_date} ${show.show_time?.slice(0, 5) ?? ''}`.trim());
        continue;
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
        event_name: event.name?.text?.trim() || 'Unknown event',
        event_start_local: event.start!.local,
        external_event_url: event.url || '',
        total_capacity: event.capacity || 100,
        sold_count: attendees.length,
        gross_revenue: Math.round(gross * 100) / 100,
        ticket_status: event.status === 'completed' ? 'closed' : 'open',
        automatic_match: automaticMatch,
        expected_existing_event_id: expectedExistingEventId,
      });
    }

    if (updates.length === 0 && refundReviewShows.length > 0) {
      throw new Error('Eventbrite returned a cancelled or refunded attendee. Sales need review before syncing.');
    }

    if (updates.length) {
      const { error } = await supabase.rpc('save_confirmed_eventbrite_sales', { p_user_id: user.id, p_updates: updates });
      if (error) throw new Error('Unable to save Eventbrite ticketing data.');
    }
    const { error: statusError } = await supabase.from('ticketing_integrations')
      .update({ last_synced_at: new Date().toISOString(), sync_status: 'success', sync_error: null })
      .eq('platform', 'eventbrite');
    if (statusError) throw new Error('Eventbrite data synced, but the integration status could not be updated.');

    const refundNote = refundReviewShows.length
      ? ` ${refundReviewShows.length} show(s) had cancelled or refunded attendees and were skipped for review (${refundReviewShows.join(', ')}).`
      : '';
    return json(200, {
      success: true,
      syncedShows: updates.length,
      skippedEvents,
      missingConfirmedEvents,
      refundReviewCount: refundReviewShows.length,
      message: `Eventbrite sync updated ${updates.length} of ${eligibleShows.length} portal shows; ${skippedEvents} skipped; ${missingConfirmedEvents} confirmed events were not returned.${refundNote}`,
    });
  } catch (error) {
    return json(500, { error: error instanceof Error ? error.message : 'Eventbrite sync failed.' });
  }
});
