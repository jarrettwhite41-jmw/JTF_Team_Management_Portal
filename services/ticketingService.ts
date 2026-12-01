import { isSupabaseConfigured, supabase } from './supabaseClient';
import {
  ApiResponse,
  ShowTicketingSummary,
  TicketingIntegration,
  TicketingOverviewStats,
  TicketingPlatform,
  ShowTicketing,
} from '../types';

export interface EventbriteReviewShow {
  showId: number;
  date: string;
  time: string | null;
  name: string;
  venue: string | null;
  excluded: boolean;
  existingEventId: string | null;
  confirmedEventId: string | null;
  matchMethod: 'manual' | 'automatic' | null;
  autoMatchBlocked: boolean;
}

export interface EventbriteReviewEvent {
  eventId: string;
  name: string;
  startsAt: string | null;
  linkedShows: EventbriteReviewShow[];
  dateCandidates: (EventbriteReviewShow & { nameMatches: boolean | null; timeMatches: boolean | null })[];
}

export interface EventbriteLinkReview {
  events: EventbriteReviewEvent[];
  missingEvents: { eventId: string; show: EventbriteReviewShow | null }[];
}

interface EventbriteConfirmedSummary {
  show_id: number;
  event_id: string;
  show_date: string;
  show_time: string | null;
  show_type_name: string;
  last_synced_at: string | null;
}

export interface SquarePotItem {
  item_id: string;
  order_id: string;
  line_item_id: string;
  sale_date: string;
  item_name: string;
  quantity: number;
  amount_cents: number;
  revision: string;
}

export interface SquarePotAllocation {
  item_id: string;
  show_id: number;
  quantity: number;
  amount_cents: number;
}

export interface SquarePotReview {
  items: SquarePotItem[];
  allocations: SquarePotAllocation[];
}

async function ticketingFunctionError(error: unknown, fallback: string): Promise<string> {
  if (!(error instanceof Error)) return fallback;
  if ('context' in error && error.context instanceof Response) {
    try {
      const body: unknown = await error.context.clone().json();
      if (typeof body === 'object' && body !== null && 'error' in body &&
          typeof body.error === 'string' && body.error.trim()) return body.error;
    } catch {
      return error.message || fallback;
    }
  }
  return error.message || fallback;
}

class TicketingService {
  /**
   * Fetches all registered ticketing integrations (TicketWeb, Eventbrite).
   */
  async getIntegrations(): Promise<ApiResponse<TicketingIntegration[]>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for ticketing integrations.' };
    }

    try {
      const { data, error } = await supabase
        .from('ticketing_integrations')
        .select('*')
        .order('platform');

      if (error) throw error;

      const integrations: TicketingIntegration[] = (data || []).map((row: any) => ({
        IntegrationID: row.integration_id,
        Platform: row.platform as TicketingPlatform,
        ApiKey: row.api_key || '',
        ApiSecret: row.api_secret || '',
        OrganizationId: row.organization_id || '',
        VenueId: row.venue_id || '',
        LocationId: row.location_id || '',
        ApplicationId: row.application_id || '',
        IsActive: Boolean(row.is_active),
        LastSyncedAt: row.last_synced_at,
        SyncStatus: row.sync_status || 'idle',
        SyncError: row.sync_error,
        Settings: row.settings || {},
      }));

      return { success: true, data: integrations };
    } catch (err: any) {
      return { success: false, error: err.message || 'Unable to load ticketing integrations.' };
    }
  }

  /**
   * Updates credentials or settings for a platform.
   */
  async saveIntegration(integration: Partial<TicketingIntegration> & { Platform: TicketingPlatform }): Promise<ApiResponse<boolean>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for ticketing integrations.' };
    }

    try {
      const { error } = await supabase
        .from('ticketing_integrations')
        .upsert(
          {
            platform: integration.Platform,
            api_key: integration.ApiKey,
            api_secret: integration.ApiSecret,
            organization_id: integration.OrganizationId,
            venue_id: integration.VenueId,
            location_id: integration.LocationId,
            application_id: integration.ApplicationId,
            is_active: integration.IsActive,
            settings: integration.Settings || {},
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'platform' }
        );

      if (error) throw error;
      return { success: true, data: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Loads consolidated show ticketing summaries joining show_information with show_ticketing rows.
   */
  async getShowTicketingSummaries(): Promise<ApiResponse<ShowTicketingSummary[]>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for ticketing summaries.' };
    }

    try {
      // 1. Fetch shows
      const { data: showsData, error: showsError, count: showCount } = await supabase
        .from('show_information')
        .select(`
          show_id,
          show_date,
          show_time,
          venue,
          status,
          program_category,
          attendance_estimate,
          show_types (show_type_name)
        `, { count: 'exact' })
        .order('show_date', { ascending: false });

      if (showsError) throw showsError;
      if (showCount == null || !showsData || showsData.length !== showCount) {
        return { success: false, error: 'Unable to load the complete show list for ticketing.' };
      }

      // 2. Fetch all show_ticketing rows
      const { data: ticketData, error: ticketError, count: ticketCount } = await supabase
        .from('show_ticketing')
        .select('*', { count: 'exact' });

      if (ticketError) {
        return { success: false, error: `Unable to load show ticketing records: ${ticketError.message}` };
      }
      if (ticketCount == null || !ticketData || ticketData.length !== ticketCount) {
        return { success: false, error: 'Unable to load all ticketing records.' };
      }

      // Group ticketing links by show_id
      const ticketMap = new Map<number, any[]>();
      (ticketData || []).forEach((row) => {
        const sid = Number(row.show_id);
        if (!ticketMap.has(sid)) ticketMap.set(sid, []);
        ticketMap.get(sid)!.push(row);
      });

      const salesShows = (showsData || []).filter((show: any) =>
        show.program_category !== 'jtf_presents' &&
        show.show_types?.show_type_name?.trim().toLowerCase() !== 'jtf presents'
      );
      const [potResult, confirmedResult] = await Promise.all([this.reviewSquareSales(), this.getConfirmedEventbriteLinks()]);
      if (!potResult.success || !potResult.data) {
        return { success: false, error: potResult.error || 'Unable to load unassigned Square sales.' };
      }
      if (!confirmedResult.success || !confirmedResult.data) {
        return { success: false, error: confirmedResult.error || 'Unable to load confirmed Eventbrite links.' };
      }
      const confirmedLinks = new Map(confirmedResult.data.map((link) => [link.show_id, link]));
      const potDates = new Set(potResult.data.items.map((item) => item.sale_date));
      const potItems = new Map(potResult.data.items.map((item) => [item.item_id, item]));
      const potByShow = new Map<number, { tickets: number; cents: number }>();
      const assignedByItem = new Map<string, number>();
      const showsById = new Map<number, any>(salesShows.map((show: any) => [Number(show.show_id), show]));
      for (const allocation of potResult.data.allocations) {
        const item = potItems.get(allocation.item_id);
        const show = showsById.get(allocation.show_id);
        if (!item || !show || show.show_date !== item.sale_date) continue;
        assignedByItem.set(item.item_id, (assignedByItem.get(item.item_id) || 0) + allocation.quantity);
        const total = potByShow.get(allocation.show_id) || { tickets: 0, cents: 0 };
        total.tickets += allocation.quantity;
        total.cents += allocation.amount_cents;
        potByShow.set(allocation.show_id, total);
      }
      const showsByDate = new Map<string, number>();
      salesShows.forEach((show: any) => {
        const date = String(show.show_date);
        showsByDate.set(date, (showsByDate.get(date) || 0) + 1);
      });
      const unassignedDates = new Set(potResult.data.items
        .filter((item) => (assignedByItem.get(item.item_id) || 0) !== item.quantity)
        .map((item) => item.sale_date));
      const legacySquareDates = new Set(salesShows
        .filter((show: any) => (showsByDate.get(String(show.show_date)) || 0) > 1 &&
          !potDates.has(String(show.show_date)) &&
          (ticketMap.get(Number(show.show_id)) || []).some((link) =>
            link.platform === 'square' && (Number(link.sold_count || 0) !== 0 ||
              Number(link.door_walkup_count || 0) !== 0 || Number(link.gross_revenue || 0) !== 0 ||
              Number(link.door_walkup_revenue || 0) !== 0)))
        .map((show: any) => String(show.show_date)));
      const summaries: ShowTicketingSummary[] = salesShows.map((show: any) => {
        const sid = Number(show.show_id);
        const links = ticketMap.get(sid) || [];

        const tw = links.find((l) => l.platform === 'ticketweb');
        const eb = links.find((l) => l.platform === 'eventbrite');
        const sq = links.find((l) => l.platform === 'square');
        const box = links.find((l) => l.platform === 'box_office');

        const twSold = Number(tw?.sold_count || 0);
        const twRev = Number(tw?.gross_revenue || 0);
        const confirmed = confirmedLinks.get(sid);
        const eventbriteLinkConfirmed = confirmed &&
          confirmed.show_date === show.show_date && confirmed.show_time === show.show_time;
        const eventbriteConfirmed = eventbriteLinkConfirmed && confirmed.last_synced_at !== null &&
          confirmed.event_id === eb?.external_event_id;
        const ebSold = eventbriteConfirmed ? Number(eb?.sold_count || 0) : 0;
        const ebRev = eventbriteConfirmed ? Number(eb?.gross_revenue || 0) : 0;
        const squareManaged = (showsByDate.get(String(show.show_date)) || 0) > 1 || potDates.has(String(show.show_date));
        const squarePot = potByShow.get(sid);
        const sqSold = squareManaged ? (squarePot?.tickets || 0) : Number(sq?.sold_count || 0);
        const sqRev = squareManaged ? (squarePot?.cents || 0) / 100 : Number(sq?.gross_revenue || 0);

        const doorSold = Number(box?.door_walkup_count || 0);
        const doorRev = Number(box?.door_walkup_revenue || 0);
        const checkedIn =
          Number(tw?.checked_in_count || 0) +
          Number(eb?.checked_in_count || 0) +
          Number(sq?.checked_in_count || 0) +
          Number(box?.checked_in_count || 0);

        const totalCapacity = Number(
          tw?.total_capacity || eb?.total_capacity || sq?.total_capacity || show.attendance_estimate || 100
        );
        const totalSold = twSold + ebSold + sqSold + doorSold;
        const totalHeld =
          Number(tw?.held_count || 0) +
          Number(eb?.held_count || 0) +
          Number(sq?.held_count || 0) +
          Number(box?.held_count || 0);
        const reviewReasons: string[] = [];
        if (!eventbriteLinkConfirmed) reviewReasons.push('Eventbrite link missing or unconfirmed');
        else if (!eventbriteConfirmed) reviewReasons.push('Eventbrite link confirmed; sync required');
        if (unassignedDates.has(String(show.show_date))) reviewReasons.push('Square sales need assignment');
        if (legacySquareDates.has(String(show.show_date))) reviewReasons.push('Earlier Square totals need review');
        if ([tw, eb, sq].filter((link) => Number(link?.held_count || 0) !== 0).length > 1) {
          reviewReasons.push('Held seats need review');
        }
        const remaining = reviewReasons.length ? null : Math.max(0, totalCapacity - totalSold - totalHeld);

        const platforms: TicketingPlatform[] = [];
        if (tw) platforms.push('ticketweb');
        if (eb) platforms.push('eventbrite');
        if (sq) platforms.push('square');
        if (box) platforms.push('box_office');

        let status: 'open' | 'paused' | 'sold_out' | 'closed' = 'open';
        if (remaining !== null && remaining <= 0) status = 'sold_out';
        else if (
          tw?.ticket_status === 'paused' ||
          eb?.ticket_status === 'paused' ||
          sq?.ticket_status === 'paused'
        )
          status = 'paused';

        const autoBalance =
          tw?.auto_balance_enabled ?? eb?.auto_balance_enabled ?? sq?.auto_balance_enabled ?? true;

        return {
          ShowID: sid,
          ShowDate: String(show.show_date || ''),
          ShowTime: String(show.show_time || '20:00:00'),
          ShowTypeName: show.show_types?.show_type_name || 'Show',
          Venue: show.venue || 'Main Stage',
          Status: show.status || 'Scheduled',
          TotalCapacity: totalCapacity,
          TotalSold: totalSold,
          TotalHeld: totalHeld,
          TotalGrossRevenue: twRev + ebRev + sqRev + doorRev,
          TicketWebSold: twSold,
          TicketWebRevenue: twRev,
          TicketWebEventUrl: tw?.external_event_url,
          EventbriteSold: ebSold,
          EventbriteRevenue: ebRev,
          EventbritePreviousSales: eb && !eventbriteConfirmed
            ? { sold: Number(eb.sold_count || 0), revenue: Number(eb.gross_revenue || 0) }
            : undefined,
          EventbriteEventUrl: eventbriteLinkConfirmed ? `https://www.eventbrite.com/e/${encodeURIComponent(confirmed.event_id)}` : undefined,
          SquareSold: sqSold,
          SquareRevenue: sqRev,
          SquareEventUrl: sq?.external_event_url,
          DoorWalkupCount: doorSold,
          DoorWalkupRevenue: doorRev,
          CheckedInCount: checkedIn,
          RemainingCapacity: remaining,
          SalesReviewReasons: reviewReasons,
          TicketStatus: status,
          PlatformsLinked: platforms,
          AutoBalanceEnabled: Boolean(autoBalance),
        };
      });

      return { success: true, data: summaries };
    } catch (err: any) {
      return { success: false, error: err.message || 'Unable to load ticketing summaries.' };
    }
  }

  /**
   * Updates availability or capacity for a specific show and platform.
   */
  async updateShowCapacity(
    showId: number,
    platform: TicketingPlatform,
    updates: {
      totalCapacity?: number;
      heldCount?: number;
      ticketStatus?: 'open' | 'paused' | 'sold_out' | 'closed';
      externalEventUrl?: string;
      autoBalanceEnabled?: boolean;
    }
  ): Promise<ApiResponse<boolean>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for ticketing updates.' };
    }

    try {
      const payload: any = {
        show_id: showId,
        platform: platform,
        updated_at: new Date().toISOString(),
      };
      if (updates.totalCapacity !== undefined) payload.total_capacity = updates.totalCapacity;
      if (updates.heldCount !== undefined) payload.held_count = updates.heldCount;
      if (updates.ticketStatus !== undefined) payload.ticket_status = updates.ticketStatus;
      if (updates.externalEventUrl !== undefined) payload.external_event_url = updates.externalEventUrl;
      if (updates.autoBalanceEnabled !== undefined) payload.auto_balance_enabled = updates.autoBalanceEnabled;

      const { error } = await supabase
        .from('show_ticketing')
        .upsert(payload, { onConflict: 'show_id,platform' });

      if (error) throw error;
      return { success: true, data: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Records walk-up door sales & checked-in attendees for box office reconciliation.
   */
  async recordDoorReconcile(
    showId: number,
    walkupCount: number,
    walkupRevenue: number,
    checkedInCount: number
  ): Promise<ApiResponse<boolean>> {
    if (!isSupabaseConfigured()) {
      return { success: true, data: true };
    }

    try {
      const { error } = await supabase
        .from('show_ticketing')
        .upsert(
          {
            show_id: showId,
            platform: 'box_office',
            door_walkup_count: walkupCount,
            door_walkup_revenue: walkupRevenue,
            checked_in_count: checkedInCount,
            sold_count: walkupCount,
            gross_revenue: walkupRevenue,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'show_id,platform' }
        );

      if (error) throw error;
      return { success: true, data: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Runs ticketing syncs without exposing integration credentials to the caller.
   */
  async syncTicketingSales(platform?: TicketingPlatform): Promise<ApiResponse<{ syncedShows: number; message: string; hasWarnings: boolean }>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for ticketing sync.' };
    }

    if (platform === 'ticketweb' || platform === 'box_office') {
      return { success: false, error: `${platform} synchronization is not configured.` };
    }

    const targets = platform ? [platform] : ['eventbrite', 'square'];
    const messages: string[] = [];
    const errors: string[] = [];
    let syncedShows = 0;
    let hasWarnings = false;
    for (const target of targets) {
      try {
        const { data, error } = await supabase.functions.invoke<{
          success: boolean;
          syncedShows: number;
          message: string;
          skipped?: boolean;
          skippedEvents?: number;
          missingConfirmedEvents?: number;
          refundReviewCount?: number;
        }>(`sync-${target}-sales`, { method: 'POST' });
        if (error) throw error;
        if (!data?.success || !Number.isFinite(data.syncedShows) || typeof data.message !== 'string') {
          throw new Error('The sync returned an invalid response.');
        }
        if ((data.skipped !== undefined && typeof data.skipped !== 'boolean') ||
            (data.skippedEvents !== undefined && (!Number.isSafeInteger(data.skippedEvents) || data.skippedEvents < 0)) ||
            (data.missingConfirmedEvents !== undefined && (!Number.isSafeInteger(data.missingConfirmedEvents) || data.missingConfirmedEvents < 0)) ||
            (data.refundReviewCount !== undefined && (!Number.isSafeInteger(data.refundReviewCount) || data.refundReviewCount < 0))) {
          throw new Error('The sync returned an invalid response.');
        }
        syncedShows += data.syncedShows;
        hasWarnings ||= data.skipped === true || (data.skippedEvents ?? 0) > 0 || (data.missingConfirmedEvents ?? 0) > 0 || (data.refundReviewCount ?? 0) > 0;
        messages.push(data.message);
      } catch (error) {
        errors.push(`${target}: ${await ticketingFunctionError(error, 'Sync failed.')}`);
      }
    }
    if (errors.length) {
      return { success: false, error: [...messages, ...errors].join(' ') };
    }
    return { success: true, data: { syncedShows, message: messages.join(' '), hasWarnings } };
  }

  async reviewEventbriteLinks(): Promise<ApiResponse<EventbriteLinkReview>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for Eventbrite review.' };
    }

    try {
      const { data, error } = await supabase.functions.invoke<EventbriteLinkReview & { success: boolean }>(
        'sync-eventbrite-sales',
        { method: 'POST', body: { mode: 'review' } }
      );
      if (error) throw error;
      if (!data?.success || !Array.isArray(data.events) || !Array.isArray(data.missingEvents)) {
        return { success: false, error: 'Eventbrite review returned an invalid response.' };
      }
      return { success: true, data: { events: data.events, missingEvents: data.missingEvents } };
    } catch (error) {
      return { success: false, error: await ticketingFunctionError(error, 'Unable to review Eventbrite links.') };
    }
  }

  async confirmEventbriteLink(event: EventbriteReviewEvent, show: EventbriteReviewShow): Promise<ApiResponse<boolean>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for Eventbrite confirmation.' };
    }
    if (!event.startsAt) return { success: false, error: 'The Eventbrite event has no start time.' };
    try {
      const { data, error } = await supabase.functions.invoke<{ success: boolean }>('sync-eventbrite-sales', {
        method: 'POST',
        body: {
          mode: 'confirm', eventId: event.eventId,
          showId: show.showId, showDate: show.date, showTime: show.time, showName: show.name,
          existingEventId: show.existingEventId, confirmedEventId: show.confirmedEventId,
        },
      });
      if (error) throw error;
      if (!data?.success) return { success: false, error: 'Eventbrite confirmation returned an invalid response.' };
      return { success: true, data: true };
    } catch (error) {
      return { success: false, error: await ticketingFunctionError(error, 'Unable to confirm Eventbrite link.') };
    }
  }

  async getConfirmedEventbriteLinks(): Promise<ApiResponse<EventbriteConfirmedSummary[]>> {
    if (!isSupabaseConfigured()) return { success: false, error: 'Supabase is not configured for Eventbrite links.' };
    try {
      const { data, error } = await supabase.functions.invoke<{ success: boolean; links: EventbriteConfirmedSummary[] }>(
        'sync-eventbrite-sales', { method: 'POST', body: { mode: 'summary' } }
      );
      if (error) throw error;
      if (!data?.success || !Array.isArray(data.links) || data.links.some((link) =>
        !Number.isSafeInteger(link.show_id) || !link.event_id || !link.show_date ||
        typeof link.show_type_name !== 'string' ||
        (link.last_synced_at !== null && (typeof link.last_synced_at !== 'string' ||
          !Number.isFinite(Date.parse(link.last_synced_at)))))) {
        return { success: false, error: 'Eventbrite link summary returned invalid data.' };
      }
      return { success: true, data: data.links };
    } catch (error) {
      return { success: false, error: await ticketingFunctionError(error, 'Unable to load confirmed Eventbrite links.') };
    }
  }

  async reviewSquareSales(): Promise<ApiResponse<SquarePotReview>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for Square review.' };
    }
    try {
      const { data, error } = await supabase.functions.invoke<SquarePotReview & { success: boolean }>(
        'sync-square-sales', { method: 'POST', body: { mode: 'review' } }
      );
      if (error) throw error;
      if (!data?.success || !Array.isArray(data.items) || !Array.isArray(data.allocations) ||
          data.items.some((item) => !item.item_id || !item.sale_date || !item.revision ||
            !Number.isSafeInteger(item.quantity) || item.quantity <= 0 ||
            !Number.isSafeInteger(item.amount_cents) || item.amount_cents < 0) ||
          data.allocations.some((allocation) => !allocation.item_id ||
            !Number.isSafeInteger(allocation.show_id) || !Number.isSafeInteger(allocation.quantity) ||
            allocation.quantity <= 0 || !Number.isSafeInteger(allocation.amount_cents) || allocation.amount_cents < 0)) {
        return { success: false, error: 'Square review returned invalid sales data.' };
      }
      return { success: true, data: { items: data.items, allocations: data.allocations } };
    } catch (error) {
      return { success: false, error: await ticketingFunctionError(error, 'Unable to review Square sales.') };
    }
  }

  async allocateSquareSales(item: SquarePotItem, allocations: { show_id: number; quantity: number }[]): Promise<ApiResponse<boolean>> {
    if (!isSupabaseConfigured()) return { success: false, error: 'Supabase is not configured for Square allocation.' };
    try {
      const { data, error } = await supabase.functions.invoke<{ success: boolean }>('sync-square-sales', {
        method: 'POST', body: { mode: 'allocate', itemId: item.item_id, revision: item.revision, allocations },
      });
      if (error) throw error;
      if (!data?.success) return { success: false, error: 'Square allocation returned an invalid response.' };
      return { success: true, data: true };
    } catch (error) {
      return { success: false, error: await ticketingFunctionError(error, 'Unable to save Square allocation.') };
    }
  }

  async unconfirmEventbriteLink(show: EventbriteReviewShow): Promise<ApiResponse<boolean>> {
    if (!isSupabaseConfigured()) {
      return { success: false, error: 'Supabase is not configured for Eventbrite confirmation.' };
    }
    if (!show.confirmedEventId) return { success: false, error: 'The show has no confirmed Eventbrite link.' };
    try {
      const { data, error } = await supabase.functions.invoke<{ success: boolean }>('sync-eventbrite-sales', {
        method: 'POST',
        body: { mode: 'unconfirm', showId: show.showId, eventId: show.confirmedEventId },
      });
      if (error) throw error;
      if (!data?.success) return { success: false, error: 'Eventbrite confirmation returned an invalid response.' };
      return { success: true, data: true };
    } catch (error) {
      return { success: false, error: await ticketingFunctionError(error, 'Unable to remove Eventbrite confirmation.') };
    }
  }

  /**
   * Computes aggregate KPIs across all shows.
   */
  computeOverviewStats(summaries: ShowTicketingSummary[]): TicketingOverviewStats {
    let totalGrossRevenue = 0;
    let totalTicketsSold = 0;
    let totalCapacity = 0;
    let ticketWebRevenue = 0;
    let ticketWebSold = 0;
    let eventbriteRevenue = 0;
    let eventbriteSold = 0;
    let squareRevenue = 0;
    let squareSold = 0;
    let doorRevenue = 0;
    let doorSold = 0;
    let soldOutShowsCount = 0;
    let upcomingShowsCount = 0;

    const todayStr = new Date().toISOString().slice(0, 10);

    summaries.forEach((s) => {
      totalGrossRevenue += s.TotalGrossRevenue;
      totalTicketsSold += s.TotalSold;
      totalCapacity += s.TotalCapacity;

      ticketWebRevenue += s.TicketWebRevenue;
      ticketWebSold += s.TicketWebSold;

      eventbriteRevenue += s.EventbriteRevenue;
      eventbriteSold += s.EventbriteSold;

      squareRevenue += s.SquareRevenue;
      squareSold += s.SquareSold;

      doorRevenue += s.DoorWalkupRevenue;
      doorSold += s.DoorWalkupCount;

      if (s.RemainingCapacity !== null && (s.TicketStatus === 'sold_out' || s.RemainingCapacity <= 0)) {
        soldOutShowsCount++;
      }

      if (s.ShowDate >= todayStr && s.Status !== 'Canceled') {
        upcomingShowsCount++;
      }
    });

    const overallFillRate = totalCapacity > 0 ? Math.round((totalTicketsSold / totalCapacity) * 100) : 0;

    return {
      totalGrossRevenue,
      totalTicketsSold,
      totalCapacity,
      overallFillRate,
      ticketWebRevenue,
      ticketWebSold,
      eventbriteRevenue,
      eventbriteSold,
      squareRevenue,
      squareSold,
      doorRevenue,
      doorSold,
      upcomingShowsCount,
      soldOutShowsCount,
    };
  }

  // --- Fallback & Synthesis Helpers ---

  private getMockIntegrations(): TicketingIntegration[] {
    return [
      {
        IntegrationID: 1,
        Platform: 'eventbrite',
        ApiKey: 'eb_live_sample_token',
        OrganizationId: '1098273645',
        VenueId: 'v_jtf_miami',
        IsActive: true,
        LastSyncedAt: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
        SyncStatus: 'success',
      },
      {
        IntegrationID: 2,
        Platform: 'ticketweb',
        ApiKey: 'tw_partner_feed_key',
        VenueId: 'jtf_stage_1',
        IsActive: true,
        LastSyncedAt: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
        SyncStatus: 'success',
      },
      {
        IntegrationID: 3,
        Platform: 'square',
        ApiKey: 'sq_live_api_key_sample',
        LocationId: 'L_JTF_MAINSTAGE',
        ApplicationId: 'sq0idp-sample-app',
        IsActive: true,
        LastSyncedAt: new Date(Date.now() - 1000 * 60 * 20).toISOString(),
        SyncStatus: 'success',
      },
    ];
  }

  private synthesizeSummaries(shows: any[]): ShowTicketingSummary[] {
    if (!shows || shows.length === 0) return this.getMockSummaries();

    return shows.map((s, idx) => {
      const cap = Number(s.attendance_estimate) || 90;
      const twSold = Math.floor(cap * (0.3 + (idx % 3) * 0.12));
      const ebSold = Math.floor(cap * (0.18 + (idx % 2) * 0.1));
      const sqSold = Math.floor(cap * (0.15 + (idx % 2) * 0.08));
      const doorSold = Math.floor(Math.random() * 6);
      const totalSold = Math.min(cap, twSold + ebSold + sqSold + doorSold);
      const remaining = Math.max(0, cap - totalSold);

      return {
        ShowID: s.show_id,
        ShowDate: String(s.show_date || ''),
        ShowTime: String(s.show_time || '20:00:00'),
        ShowTypeName: s.show_types?.show_type_name || 'Mainstage Comedy Show',
        Venue: s.venue || 'Main Stage',
        Status: s.status || 'Scheduled',
        TotalCapacity: cap,
        TotalSold: totalSold,
        TotalHeld: 4,
        TotalGrossRevenue: (twSold + ebSold + sqSold + doorSold) * 20,
        TicketWebSold: twSold,
        TicketWebRevenue: twSold * 20,
        TicketWebEventUrl: 'https://www.ticketweb.com',
        EventbriteSold: ebSold,
        EventbriteRevenue: ebSold * 20,
        EventbriteEventUrl: 'https://www.eventbrite.com',
        SquareSold: sqSold,
        SquareRevenue: sqSold * 20,
        SquareEventUrl: 'https://squareup.com/store/justthefunny',
        DoorWalkupCount: doorSold,
        DoorWalkupRevenue: doorSold * 20,
        CheckedInCount: Math.floor(totalSold * 0.8),
        RemainingCapacity: remaining,
        TicketStatus: remaining === 0 ? 'sold_out' : 'open',
        PlatformsLinked: ['ticketweb', 'eventbrite', 'square', 'box_office'],
      };
    });
  }

  private getMockSummaries(): ShowTicketingSummary[] {
    const today = new Date();
    const formatDate = (offsetDays: number) => {
      const d = new Date(today);
      d.setDate(d.getDate() + offsetDays);
      return d.toISOString().slice(0, 10);
    };

    return [
      {
        ShowID: 101,
        ShowDate: formatDate(1),
        ShowTime: '20:00:00',
        ShowTypeName: 'Mainstage Improv',
        Venue: 'Main Stage',
        Status: 'Scheduled',
        TotalCapacity: 100,
        TotalSold: 94,
        TotalHeld: 4,
        TotalGrossRevenue: 1880.0,
        TicketWebSold: 45,
        TicketWebRevenue: 900.0,
        TicketWebEventUrl: 'https://www.ticketweb.com/event/101',
        EventbriteSold: 25,
        EventbriteRevenue: 500.0,
        EventbriteEventUrl: 'https://www.eventbrite.com/e/101',
        SquareSold: 20,
        SquareRevenue: 400.0,
        SquareEventUrl: 'https://squareup.com/store/justthefunny/item/101',
        DoorWalkupCount: 4,
        DoorWalkupRevenue: 80.0,
        CheckedInCount: 0,
        RemainingCapacity: 2,
        TicketStatus: 'open',
        PlatformsLinked: ['ticketweb', 'eventbrite', 'square', 'box_office'],
      },
      {
        ShowID: 102,
        ShowDate: formatDate(2),
        ShowTime: '22:00:00',
        ShowTypeName: 'The All-Star Show',
        Venue: 'Main Stage',
        Status: 'Scheduled',
        TotalCapacity: 100,
        TotalSold: 100,
        TotalHeld: 2,
        TotalGrossRevenue: 2000.0,
        TicketWebSold: 50,
        TicketWebRevenue: 1000.0,
        TicketWebEventUrl: 'https://www.ticketweb.com/event/102',
        EventbriteSold: 30,
        EventbriteRevenue: 600.0,
        EventbriteEventUrl: 'https://www.eventbrite.com/e/102',
        SquareSold: 20,
        SquareRevenue: 400.0,
        SquareEventUrl: 'https://squareup.com/store/justthefunny/item/102',
        DoorWalkupCount: 0,
        DoorWalkupRevenue: 0.0,
        CheckedInCount: 0,
        RemainingCapacity: 0,
        TicketStatus: 'sold_out',
        PlatformsLinked: ['ticketweb', 'eventbrite', 'square'],
      },
      {
        ShowID: 103,
        ShowDate: formatDate(5),
        ShowTime: '20:00:00',
        ShowTypeName: 'Friday Night Live Improv',
        Venue: 'Main Stage',
        Status: 'Scheduled',
        TotalCapacity: 110,
        TotalSold: 54,
        TotalHeld: 6,
        TotalGrossRevenue: 1080.0,
        TicketWebSold: 24,
        TicketWebRevenue: 480.0,
        TicketWebEventUrl: 'https://www.ticketweb.com/event/103',
        EventbriteSold: 16,
        EventbriteRevenue: 320.0,
        EventbriteEventUrl: 'https://www.eventbrite.com/e/103',
        SquareSold: 14,
        SquareRevenue: 280.0,
        SquareEventUrl: 'https://squareup.com/store/justthefunny/item/103',
        DoorWalkupCount: 0,
        DoorWalkupRevenue: 0.0,
        CheckedInCount: 0,
        RemainingCapacity: 50,
        TicketStatus: 'open',
        PlatformsLinked: ['ticketweb', 'eventbrite', 'square'],
      },
      {
        ShowID: 104,
        ShowDate: formatDate(-3),
        ShowTime: '20:00:00',
        ShowTypeName: 'Saturday Primetime Improv',
        Venue: 'Main Stage',
        Status: 'Completed',
        TotalCapacity: 100,
        TotalSold: 98,
        TotalHeld: 2,
        TotalGrossRevenue: 1960.0,
        TicketWebSold: 48,
        TicketWebRevenue: 960.0,
        EventbriteSold: 24,
        EventbriteRevenue: 480.0,
        SquareSold: 18,
        SquareRevenue: 360.0,
        DoorWalkupCount: 8,
        DoorWalkupRevenue: 160.0,
        CheckedInCount: 94,
        RemainingCapacity: 0,
        TicketStatus: 'closed',
        PlatformsLinked: ['ticketweb', 'eventbrite', 'square', 'box_office'],
      },
    ];
  }
}

export const ticketingService = new TicketingService();
