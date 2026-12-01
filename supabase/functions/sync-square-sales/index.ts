import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

type ShowRow = {
  show_id: number;
  show_date: string;
  program_category: string | null;
  show_types: { show_type_name: string } | null;
};

type SquareOrder = {
  id?: string;
  created_at?: string;
  refunds?: unknown[];
  returns?: unknown[];
  line_items?: {
    uid?: string;
    name?: string;
    quantity?: string;
    total_money?: { amount?: number; currency?: string };
  }[];
};

type PotItem = {
  order_id: string;
  line_item_id: string;
  sale_date: string;
  item_name: string;
  quantity: number;
  amount_cents: number;
};

const theaterTicketNames = new Set(['dale improv', 'fnl', 'big show']);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json(405, { error: 'Method not allowed.' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json(500, { error: 'Supabase server environment is not configured.' });
  }

  const authorization = req.headers.get('Authorization');
  if (!authorization) {
    return json(401, { error: 'Authentication required.' });
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    global: {
      headers: { Authorization: authorization },
    },
  });
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  try {
    const {
      data: { user },
      error: userError,
    } = await authClient.auth.getUser();

    if (userError || !user) {
      return json(401, { error: 'Invalid session.' });
    }

    const { data: teamAccess, error: teamAccessError } = await supabase
      .from('portal_user_access')
      .select('access_id')
      .eq('auth_user_id', user.id)
      .eq('portal_name', 'team')
      .eq('is_active', true)
      .maybeSingle();

    if (teamAccessError) {
      return json(500, { error: `Unable to verify Team access: ${teamAccessError.message}` });
    }

    if (!teamAccess) {
      return json(403, { error: 'Active Team portal access is required to sync ticketing data.' });
    }

    let body: Record<string, unknown> = {};
    const requestBody = await req.text();
    if (requestBody) {
      try {
        const parsed: unknown = JSON.parse(requestBody);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          return json(400, { error: 'Invalid request body.' });
        }
        body = parsed as Record<string, unknown>;
      } catch {
        return json(400, { error: 'Invalid request body.' });
      }
    }
    if (body.mode !== undefined && body.mode !== 'review' && body.mode !== 'allocate') {
      return json(400, { error: 'Invalid request mode.' });
    }
    if (body.mode === 'allocate') {
      if (typeof body.itemId !== 'string' || typeof body.revision !== 'string' ||
          !Array.isArray(body.allocations) || body.allocations.some((allocation: unknown) =>
            typeof allocation !== 'object' || allocation === null ||
            !('show_id' in allocation) || !Number.isSafeInteger(allocation.show_id) ||
            !('quantity' in allocation) || !Number.isSafeInteger(allocation.quantity))) {
        return json(400, { error: 'Invalid Square allocation.' });
      }
      const { error } = await supabase.rpc('allocate_square_item', {
        p_user_id: user.id, p_item_id: body.itemId, p_expected_revision: body.revision,
        p_allocations: body.allocations,
      });
      if (error?.code === 'P0001') return json(409, { error: 'The allocation could not be saved. Check the show, ticket counts, and whether the item changed; then refresh.' });
      if (error) return json(500, { error: 'Unable to save the Square allocation.' });
      return json(200, { success: true });
    }
    if (body.mode === 'review') {
      const { data: items, error: itemError, count: itemCount } = await supabase
        .from('square_unassigned_items')
        .select('item_id,order_id,line_item_id,sale_date,item_name,quantity,amount_cents,revision', { count: 'exact' });
      const { data: allocations, error: allocationError, count: allocationCount } = await supabase
        .from('square_item_allocations')
        .select('item_id,show_id,quantity,amount_cents', { count: 'exact' });
      if (itemError || itemCount === null || !items || items.length !== itemCount ||
          allocationError || allocationCount === null || !allocations || allocations.length !== allocationCount) {
        return json(500, { error: 'Unable to load all unassigned Square sales.' });
      }
      return json(200, { success: true, items, allocations });
    }

    // 1. Get Square integration credentials from database
    const { data: sqConfig, error: configErr } = await supabase
      .from('ticketing_integrations')
      .select('*')
      .eq('platform', 'square')
      .single();

    if (configErr || !sqConfig) {
      return json(400, { error: 'Square integration not found in ticketing_integrations.' });
    }
    if (!sqConfig.is_active) {
      return json(200, { success: true, skipped: true, syncedShows: 0, message: 'Square is not active.' });
    }

    const apiKey = sqConfig.api_key;
    const locationId = sqConfig.location_id?.trim();

    if (!apiKey || !locationId) {
      return json(400, { error: 'Square API access token or Location ID is missing.' });
    }

    // 2. Fetch scheduled shows from Supabase first (excluding JTF Presents)
    const { data: shows, error: showsErr, count: showCount } = await supabase
      .from('show_information')
      .select('show_id, show_date, show_time, program_category, show_types(show_type_name)', { count: 'exact' })
      .order('show_date', { ascending: false })
      .returns<ShowRow[]>();

    if (showsErr) {
      return json(500, { error: `Failed to fetch shows: ${showsErr.message}` });
    }
    if (showCount === null || !shows || shows.length !== showCount) {
      return json(500, { error: 'Unable to load the complete show list for Square sync.' });
    }
    const eligibleShows = shows.filter((show) =>
      show.program_category !== 'jtf_presents' &&
      show.show_types?.show_type_name?.trim().toLowerCase() !== 'jtf presents'
    );
    const eligibleShowsByDate = new Map<string, ShowRow[]>();
    for (const show of eligibleShows) {
      const list = eligibleShowsByDate.get(show.show_date) ?? [];
      list.push(show);
      eligibleShowsByDate.set(show.show_date, list);
    }
    const { data: managed, error: managedError, count: managedCount } = await supabase
      .from('square_unassigned_items')
      .select('sale_date,order_id', { count: 'exact' })
      .returns<{ sale_date: string; order_id: string }[]>();
    if (managedError || managedCount === null || !managed || managed.length !== managedCount) {
      throw new Error('Unable to load all previously unassigned Square sales.');
    }
    const managedDates = new Set(managed.map((item) => item.sale_date));

    // 3. Query Square orders from the last 90 days
    const startSearchDate = new Date();
    startSearchDate.setDate(startSearchDate.getDate() - 90);
    const localDate = (date: Date) => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(date);
    const completeAfter = localDate(startSearchDate);
    const relevantDates = [...eligibleShows.map((show) => show.show_date), ...managed.map((item) => item.sale_date)];
    if (relevantDates.some((date) => typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Number.isNaN(Date.parse(`${date}T00:00:00Z`)))) {
      throw new Error('A show or recorded Square sale has an invalid date. Refund history cannot be checked safely.');
    }
    if (eligibleShows.length === 0 && managed.length === 0) {
      const now = new Date().toISOString();
      const { error: statusErr } = await supabase
        .from('ticketing_integrations')
        .update({ last_synced_at: now, sync_status: 'success', sync_error: null })
        .eq('platform', 'square');
      if (statusErr) throw new Error('Square data synced, but the integration status could not be updated.');
      return json(200, {
        success: true,
        syncedShows: 0,
        matchedShows: 0,
        message: 'Square sync checked 0 eligible portal shows; 0 updated.',
      });
    }
    const earliestRelevantDate = relevantDates.sort()[0];
    const refundSearchStart = earliestRelevantDate && earliestRelevantDate < completeAfter
      ? new Date(Date.parse(`${earliestRelevantDate}T00:00:00Z`) - 24 * 60 * 60 * 1000)
      : startSearchDate;

    const orders: SquareOrder[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const sqRes = await fetch('https://connect.squareup.com/v2/orders/search', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          location_ids: [locationId],
          query: {
            filter: {
              state_filter: { states: ['COMPLETED'] },
              date_time_filter: {
                created_at: {
                  start_at: startSearchDate.toISOString(),
                },
              },
            },
          },
          limit: 250,
          ...(cursor ? { cursor } : {}),
        }),
      });

      if (!sqRes.ok) {
        return json(502, { error: `Square API request failed (${sqRes.status}).` });
      }

      const sqData = await sqRes.json();
      if (sqData.orders !== undefined && !Array.isArray(sqData.orders)) {
        throw new Error('Square returned invalid orders data.');
      }
      orders.push(...(sqData.orders || []));
      cursor = sqData.cursor;
      if (cursor && (typeof cursor !== 'string' || seenCursors.has(cursor))) {
        throw new Error('Square pagination could not be completed.');
      }
      if (cursor) seenCursors.add(cursor);
    } while (cursor);

    // Refunds may be separate from the order returned by the Orders API.
    const orderIds = new Set(orders.map((order) => order.id).filter((id): id is string => !!id));
    if (orderIds.size !== orders.length) {
      throw new Error('Square returned orders with missing or duplicate IDs.');
    }
    const managedOrderIds = new Set(managed.map((item) => item.order_id));
    const managedDateByOrderId = new Map(managed.map((item) => [item.order_id, item.sale_date]));
    const ordersById = new Map(orders.filter((order): order is SquareOrder & { id: string } => !!order.id)
      .map((order) => [order.id, order]));
    const isTheaterOrder = (order: SquareOrder) => {
      const admissionItems = order.line_items?.filter((item) =>
        theaterTicketNames.has((item.name || '').trim().toLowerCase())
      ) ?? [];
      if (!admissionItems.length || !order.created_at) return false;
      const orderDateStr = localDate(new Date(order.created_at));
      return (eligibleShowsByDate.get(orderDateStr)?.length ?? 0) > 0 || managedDates.has(orderDateStr);
    };
    const excludedOrderIds = new Set(orders.filter((order) =>
      order.id && !managedOrderIds.has(order.id) && Array.isArray(order.line_items) &&
      (!order.returns || (Array.isArray(order.returns) && order.returns.length === 0)) &&
      order.line_items.length > 0 && order.line_items.every((item) =>
        item.name?.trim().toLowerCase() === 'jtf presents')
    ).map((order) => order.id));
    const refundReviewDates = new Set<string>();
    const refundCursors = new Set<string>();
    let refundCursor: string | undefined;
    do {
      const refundUrl = new URL('https://connect.squareup.com/v2/refunds');
      refundUrl.searchParams.set('location_id', locationId);
      refundUrl.searchParams.set('begin_time', refundSearchStart.toISOString());
      refundUrl.searchParams.set('limit', '100');
      if (refundCursor) refundUrl.searchParams.set('cursor', refundCursor);
      const response = await fetch(refundUrl, { headers: { Authorization: `Bearer ${apiKey}` } });
      if (!response.ok) {
        throw new Error(`Square refund lookup failed (${response.status}). Check the connection and PAYMENTS_READ permission.`);
      }
      const page = await response.json();
      if (page.refunds !== undefined && !Array.isArray(page.refunds)) {
        throw new Error('Square returned invalid refund data.');
      }
      for (const refund of page.refunds ?? []) {
        if (!refund || !['COMPLETED', 'PENDING', 'REJECTED', 'FAILED'].includes(refund.status)) {
          throw new Error('Square returned a refund with an unknown status.');
        }
        if (refund.status === 'REJECTED' || refund.status === 'FAILED') continue;
        if (typeof refund.order_id === 'string') {
          if (excludedOrderIds.has(refund.order_id)) continue;
          const matchingOrder = ordersById.get(refund.order_id);
          const hasReturns = !!matchingOrder?.returns &&
            (!Array.isArray(matchingOrder.returns) || matchingOrder.returns.length > 0);
          if (!managedOrderIds.has(refund.order_id) && !hasReturns &&
              (!matchingOrder || !isTheaterOrder(matchingOrder))) {
            continue;
          }
          const refundDate = matchingOrder?.created_at
            ? localDate(new Date(matchingOrder.created_at))
            : managedDateByOrderId.get(refund.order_id);
          if (refundDate) {
            refundReviewDates.add(refundDate);
            continue;
          }
        }
        throw new Error('Square returned a refund needing review. Sales were not synced.');
      }
      refundCursor = page.cursor;
      if (refundCursor && (typeof refundCursor !== 'string' || refundCursors.has(refundCursor))) {
        throw new Error('Square refund pagination could not be completed.');
      }
      if (refundCursor) refundCursors.add(refundCursor);
    } while (refundCursor);

    // Attribute door sales only when their date identifies one theater show.
    const showSalesMap: Record<number, { tickets: number; revenue: number }> = {};
    let skippedOrders = 0;
    let unclassifiedItems = 0;
    const potItems: PotItem[] = [];
    const potDates = new Set([...managedDates].filter((date) => date > completeAfter && !refundReviewDates.has(date)));

    orders.forEach((o) => {
      if ((o.refunds && (!Array.isArray(o.refunds) || o.refunds.length > 0)) ||
          (o.returns && (!Array.isArray(o.returns) || o.returns.length > 0))) {
        if (o.id && !excludedOrderIds.has(o.id) && (managedOrderIds.has(o.id) || isTheaterOrder(o))) {
          if (o.created_at) {
            refundReviewDates.add(localDate(new Date(o.created_at)));
            return;
          }
          throw new Error('Square returned a refund or return. Sales need review before syncing.');
        }
      }
      const admissionItems = o.line_items?.filter((item) => {
        return theaterTicketNames.has((item.name || '').trim().toLowerCase());
      }) ?? [];
      unclassifiedItems += (o.line_items?.length ?? 0) - admissionItems.length;
      if (!admissionItems.length) return;
      if (!o.created_at) throw new Error('Square returned an admission order without a purchase date.');
      const orderDateStr = localDate(new Date(o.created_at));
      if (refundReviewDates.has(orderDateStr)) {
        skippedOrders++;
        return;
      }
      if (orderDateStr <= completeAfter) {
        skippedOrders++;
        return;
      }

      const candidateShows = eligibleShowsByDate.get(orderDateStr) ?? [];
      if (candidateShows.length === 0 && !managedDates.has(orderDateStr)) {
        skippedOrders++;
        return;
      }
      if (candidateShows.length !== 1 || managedDates.has(orderDateStr)) {
        skippedOrders++;
        potDates.add(orderDateStr);
        for (const item of admissionItems) {
          const quantity = Number(item.quantity);
          const amount = item.total_money?.amount;
          if (!o.id || !item.uid || !item.name || !Number.isSafeInteger(quantity) || quantity <= 0 ||
              !Number.isSafeInteger(amount) || amount === undefined || amount < 0 ||
              item.total_money?.currency !== 'USD') {
            throw new Error('Square returned an ambiguous ticket item without a usable ID, whole quantity, or USD amount.');
          }
          potItems.push({ order_id: o.id, line_item_id: item.uid, sale_date: orderDateStr,
            item_name: item.name, quantity, amount_cents: amount });
        }
        return;
      }

      const targetShow = candidateShows[0];
      admissionItems.forEach((item) => {
        const qty = Number(item.quantity);
        const cents = item.total_money?.amount;
        if (!item.quantity || !Number.isSafeInteger(qty) || qty <= 0 ||
            cents === undefined || !Number.isSafeInteger(cents) || cents < 0 ||
            item.total_money?.currency !== 'USD') {
          throw new Error('Square returned invalid ticket sales data.');
        }

        if (!showSalesMap[targetShow.show_id]) {
          showSalesMap[targetShow.show_id] = { tickets: 0, revenue: 0 };
        }
        showSalesMap[targetShow.show_id].tickets += qty;
        showSalesMap[targetShow.show_id].revenue += cents / 100;
      });
    });

    // 5. Upsert into show_ticketing
    const now = new Date().toISOString();
    const updates = Object.entries(showSalesMap)
      .filter(([showIdStr]) => {
        const show = eligibleShows.find((s) => s.show_id === parseInt(showIdStr, 10));
        return !show || !refundReviewDates.has(show.show_date);
      })
      .map(([showIdStr, agg]) => ({
        show_id: parseInt(showIdStr, 10),
        platform: 'square',
        door_walkup_count: agg.tickets,
        door_walkup_revenue: Math.round(agg.revenue * 100) / 100,
        sold_count: agg.tickets,
        gross_revenue: Math.round(agg.revenue * 100) / 100,
        ticket_status: 'open',
        updated_at: now,
      }));
    const filteredPotItems = potItems.filter((item) => !refundReviewDates.has(item.sale_date));
    if (updates.length === 0 && filteredPotItems.length === 0 && refundReviewDates.size > 0) {
      throw new Error('Square returned a refund or return (refund needing review). Sales were not synced.');
    }
    if (potDates.size) {
      const { error } = await supabase.rpc('ingest_square_unassigned_items', {
        p_user_id: user.id, p_dates: [...potDates], p_items: filteredPotItems,
      });
      if (error) throw new Error('Unable to update unassigned Square sales. A previously recorded item may have changed or disappeared; review is required.');
    }
    if (updates.length) {
      const { error: upsertErr } = await supabase.from('show_ticketing').upsert(
        updates, { onConflict: 'show_id,platform' }
      );
      if (upsertErr) throw new Error('Unable to save Square ticketing data.');
    }

    // 6. Update ticketing_integrations status
    const { error: statusErr } = await supabase
      .from('ticketing_integrations')
      .update({ last_synced_at: now, sync_status: 'success', sync_error: null })
      .eq('platform', 'square');
    if (statusErr) throw new Error('Square data synced, but the integration status could not be updated.');

    const refundNote = refundReviewDates.size
      ? ` ${refundReviewDates.size} date(s) had refunds or returns and were skipped for review (${[...refundReviewDates].sort().join(', ')}).`
      : '';
    return json(200, {
      success: true,
      syncedShows: updates.length,
      matchedShows: Object.keys(showSalesMap).length,
      refundReviewCount: refundReviewDates.size,
      message: `Square sync updated ${updates.length} shows; ${filteredPotItems.length} ticket items were sent to the unassigned sales pot and ${skippedOrders} orders were not assigned automatically. ${unclassifiedItems} other or unrecognized line items were not included; verify ticket item names if sales are missing.${refundNote}`,
    });
  } catch (err: any) {
    return json(500, { error: err.message || 'Unknown server error during Square sync' });
  }
});
