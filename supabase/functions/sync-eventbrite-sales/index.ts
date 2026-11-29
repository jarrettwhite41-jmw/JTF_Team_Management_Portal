import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

type ShowRow = {
  show_id: number;
};

type TicketingRow = {
  show_id: number;
  external_event_id: string | null;
};

type EventbriteEvent = {
  id: string;
  url?: string;
  capacity?: number;
  status?: string;
};

type EventbriteOrder = { costs?: { gross?: { major_value?: string } } };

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
      .select('access_id')
      .eq('auth_user_id', user.id)
      .eq('portal_name', 'team')
      .eq('is_active', true)
      .maybeSingle();
    if (teamError) return json(500, { error: 'Unable to verify Team portal access.' });
    if (!teamAccess) return json(403, { error: 'Active Team portal access is required.' });

    const { data: config, error: configError } = await supabase
      .from('ticketing_integrations')
      .select('api_key,organization_id,is_active')
      .eq('platform', 'eventbrite')
      .maybeSingle();
    if (configError) throw new Error('Unable to load Eventbrite integration settings.');
    if (!config?.is_active) return json(200, { success: true, skipped: true, syncedShows: 0, message: 'Eventbrite is not active.' });
    const token = config.api_key?.trim();
    const organization = config.organization_id?.trim();
    if (!token || !organization) throw new Error('Eventbrite integration is missing its API key or organization ID.');

    const { data: shows, error: showsError, count: showCount } = await supabase
      .from('show_information')
      .select('show_id', { count: 'exact' })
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

    const base = 'https://www.eventbriteapi.com/v3';
    const events = await fetchEventbritePages<EventbriteEvent>(
      `${base}/organizations/${encodeURIComponent(organization)}/events/?status=all&page_size=100`,
      token,
      'events',
    );
    const existingByEvent = new Map<string, number>();
    const existingShows = new Set<number>();
    for (const row of existing ?? []) {
      if (!row.external_event_id) continue;
      if (existingByEvent.has(row.external_event_id)) throw new Error('An Eventbrite event is linked to multiple shows.');
      if (existingShows.has(row.show_id)) throw new Error('A show is linked to multiple Eventbrite events.');
      existingByEvent.set(row.external_event_id, row.show_id);
      existingShows.add(row.show_id);
    }
    const availableShows = new Set(shows.map((show) => show.show_id));
    const candidates = events.map((event) => {
      if (!event.id) return { event, show: null };
      const linkedId = existingByEvent.get(String(event.id));
      return { event, show: linkedId !== undefined && availableShows.has(linkedId) ? { show_id: linkedId } : null };
    });
    const matchCounts = new Map<number, number>();
    for (const { show } of candidates) {
      if (show) matchCounts.set(show.show_id, (matchCounts.get(show.show_id) ?? 0) + 1);
    }
    const updates = [];
    let skippedEvents = 0;

    for (const { event, show } of candidates) {
      if (!show || matchCounts.get(show.show_id) !== 1) {
        skippedEvents++;
        continue;
      }
      const eventPath = `${base}/events/${encodeURIComponent(String(event.id))}`;
      const orders = await fetchEventbritePages<EventbriteOrder>(`${eventPath}/orders/`, token, 'orders');
      const attendees = await fetchEventbritePages<unknown>(`${eventPath}/attendees/`, token, 'attendees');
      const gross = orders.reduce((sum, order) => {
        const amount = order.costs?.gross?.major_value;
        if (typeof amount !== 'string' || !amount.trim()) throw new Error('Eventbrite returned an invalid revenue amount.');
        return sum + Number(amount);
      }, 0);
      if (!Number.isFinite(gross)) throw new Error('Eventbrite returned an invalid revenue amount.');
      updates.push({
        show_id: show.show_id,
        platform: 'eventbrite',
        external_event_id: String(event.id),
        external_event_url: event.url || '',
        total_capacity: event.capacity || 100,
        sold_count: attendees.length,
        gross_revenue: Math.round(gross * 100) / 100,
        ticket_status: event.status === 'completed' ? 'closed' : 'open',
        updated_at: new Date().toISOString(),
      });
    }

    if (updates.length) {
      const { error } = await supabase.from('show_ticketing').upsert(updates, { onConflict: 'show_id,platform' });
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
      message: `Eventbrite sync updated ${updates.length} shows; ${skippedEvents} events were skipped.`,
    });
  } catch (error) {
    return json(500, { error: error instanceof Error ? error.message : 'Eventbrite sync failed.' });
  }
});
