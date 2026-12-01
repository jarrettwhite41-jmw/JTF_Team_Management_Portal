import React, { useState, useEffect, useMemo } from 'react';
import { Loader } from '../components/common/Loader';
import { Message } from '../components/common/Message';
import {
  ShowTicketingSummary,
  TicketingIntegration,
  TicketingOverviewStats,
  TicketingPlatform,
} from '../types';
import { ticketingService } from '../services/ticketingService';
import { EventbriteLinkReview } from '../components/ticketing/EventbriteLinkReview';
import { SquareUnassignedSales } from '../components/ticketing/SquareUnassignedSales';

type TabView = 'shows' | 'analytics' | 'boxoffice' | 'settings';
type PlatformFilter = 'all' | 'ticketweb' | 'eventbrite' | 'square';

export const TicketingManagement: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabView>('shows');
  const [summaries, setSummaries] = useState<ShowTicketingSummary[]>([]);
  const [integrations, setIntegrations] = useState<TicketingIntegration[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [showEventbriteReview, setShowEventbriteReview] = useState(false);
  const [showSquareReview, setShowSquareReview] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'sold_out' | 'paused'>('all');
  const [timeFilter, setTimeFilter] = useState<'all' | 'upcoming' | 'past'>('upcoming');
  const [platformView, setPlatformView] = useState<PlatformFilter>('all');

  // Quick edit modal
  const [editingShow, setEditingShow] = useState<ShowTicketingSummary | null>(null);
  const [editCapacity, setEditCapacity] = useState<number>(100);
  const [editHeld, setEditHeld] = useState<number>(0);
  const [editStatus, setEditStatus] = useState<'open' | 'paused' | 'sold_out' | 'closed'>('open');
  const [editTWUrl, setEditTWUrl] = useState('');
  const [editSQUrl, setEditSQUrl] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Door Reconcile State
  const [reconcileShow, setReconcileShow] = useState<ShowTicketingSummary | null>(null);
  const [doorWalkups, setDoorWalkups] = useState<number>(0);
  const [doorWalkupPrice, setDoorWalkupPrice] = useState<number>(20);
  const [checkedInCount, setCheckedInCount] = useState<number>(0);
  const [isSavingReconcile, setIsSavingReconcile] = useState(false);

  // Platform Settings State
  const [ebApiKey, setEbApiKey] = useState('');
  const [ebOrgId, setEbOrgId] = useState('');
  const [twApiKey, setTwApiKey] = useState('');
  const [twVenueId, setTwVenueId] = useState('');
  const [sqApiKey, setSqApiKey] = useState('');
  const [sqLocationId, setSqLocationId] = useState('');
  const [sqAppId, setSqAppId] = useState('');
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  const loadAllData = async () => {
    setIsLoading(true);
    try {
      const [sumRes, intRes] = await Promise.all([
        ticketingService.getShowTicketingSummaries(),
        ticketingService.getIntegrations(),
      ]);

      if (sumRes.success && sumRes.data) {
        setSummaries(sumRes.data);
      } else {
        setMessage({ type: 'error', text: sumRes.error || 'Failed to load show ticketing.' });
      }

      if (intRes.success && intRes.data) {
        setSettingsLoaded(true);
        setIntegrations(intRes.data);
        const eb = intRes.data.find((i) => i.Platform === 'eventbrite');
        const tw = intRes.data.find((i) => i.Platform === 'ticketweb');
        const sq = intRes.data.find((i) => i.Platform === 'square');
        if (eb) {
          setEbApiKey(eb.ApiKey || '');
          setEbOrgId(eb.OrganizationId || '');
        }
        if (tw) {
          setTwApiKey(tw.ApiKey || '');
          setTwVenueId(tw.VenueId || '');
        }
        if (sq) {
          setSqApiKey(sq.ApiKey || '');
          setSqLocationId(sq.LocationId || '');
          setSqAppId(sq.ApplicationId || '');
        }
      } else {
        setSettingsLoaded(false);
        setMessage({ type: 'error', text: intRes.error || 'Failed to load ticketing integration settings.' });
      }
    } catch (err: any) {
      setSettingsLoaded(false);
      setMessage({ type: 'error', text: 'Unexpected error loading ticketing data.' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadAllData();
  }, []);

  const stats: TicketingOverviewStats = useMemo(() => {
    return ticketingService.computeOverviewStats(summaries);
  }, [summaries]);

  const previousEventbriteSales = useMemo(() => {
    const previous = summaries.filter((show) => show.EventbritePreviousSales);
    return {
      count: previous.length,
      sold: previous.reduce((total, show) => total + (show.EventbritePreviousSales?.sold || 0), 0),
      revenue: previous.reduce((total, show) => total + (show.EventbritePreviousSales?.revenue || 0), 0),
    };
  }, [summaries]);

  const hasAmbiguousSquareDates = useMemo(() => {
    const dates = new Set<string>();
    return summaries.some((show) => {
      if (dates.has(show.ShowDate)) return true;
      dates.add(show.ShowDate);
      return false;
    });
  }, [summaries]);

  const handleSyncAll = async (platform?: TicketingPlatform) => {
    setIsSyncing(true);
    setMessage(null);
    try {
      const res = await ticketingService.syncTicketingSales(platform);
      if (res.success && res.data) {
        setMessage({ type: res.data.hasWarnings ? 'warning' : 'success', text: res.data.message });
        await loadAllData();
      } else {
        await loadAllData();
        setMessage({ type: 'error', text: res.error || 'Sync failed.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Error connecting to ticketing platforms.' });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveShowEdit = async () => {
    if (!editingShow) return;
    if (!Number.isSafeInteger(editCapacity) || editCapacity < 0 ||
        !Number.isSafeInteger(editHeld) || editHeld < 0 || editHeld > editCapacity) {
      setMessage({ type: 'error', text: 'Enter whole, nonnegative capacity and held counts; held seats cannot exceed capacity.' });
      return;
    }
    setIsSavingEdit(true);
    try {
      const results = await Promise.all([
        ticketingService.updateShowCapacity(editingShow.ShowID, 'ticketweb', {
          totalCapacity: editCapacity,
          heldCount: editHeld,
          ticketStatus: editStatus,
          externalEventUrl: editTWUrl,
        }),
        ticketingService.updateShowCapacity(editingShow.ShowID, 'eventbrite', {
          totalCapacity: editCapacity,
          heldCount: 0,
          ticketStatus: editStatus,
        }),
        ticketingService.updateShowCapacity(editingShow.ShowID, 'square', {
          totalCapacity: editCapacity,
          heldCount: 0,
          ticketStatus: editStatus,
          externalEventUrl: editSQUrl,
        }),
      ]);
      const failures = results.filter((result) => !result.success);
      if (failures.length) {
        setMessage({ type: 'error', text: `Some changes may have saved, but ticketing updates failed: ${failures.map((result) => result.error || 'Unknown error').join('; ')}` });
        return;
      }
      setMessage({ type: 'success', text: `Portal ticketing settings updated for Show #${editingShow.ShowID}. Provider availability was not changed.` });
      setEditingShow(null);
      await loadAllData();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to update show.' });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleSaveDoorReconcile = async () => {
    if (!reconcileShow) return;
    setIsSavingReconcile(true);
    try {
      const walkupRevenue = doorWalkups * doorWalkupPrice;
      const res = await ticketingService.recordDoorReconcile(
        reconcileShow.ShowID,
        doorWalkups,
        walkupRevenue,
        checkedInCount
      );

      if (res.success) {
        setMessage({
          type: 'success',
          text: `Box office door reconcile recorded: ${doorWalkups} walk-ups ($${walkupRevenue}), ${checkedInCount} checked in.`,
        });
        setReconcileShow(null);
        await loadAllData();
      } else {
        setMessage({ type: 'error', text: res.error || 'Failed to record door reconcile.' });
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Error saving door reconcile.' });
    } finally {
      setIsSavingReconcile(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!settingsLoaded) {
      setMessage({ type: 'error', text: 'Ticketing settings could not be loaded. Refresh before saving.' });
      return;
    }
    setIsSavingSettings(true);
    try {
      const results = await Promise.all([
        ticketingService.saveIntegration({
          Platform: 'eventbrite',
          ApiKey: ebApiKey,
          OrganizationId: ebOrgId,
          IsActive: Boolean(ebApiKey),
          Settings: integrations.find((item) => item.Platform === 'eventbrite')?.Settings,
        }),
        ticketingService.saveIntegration({
          Platform: 'ticketweb',
          ApiKey: twApiKey,
          VenueId: twVenueId,
          IsActive: Boolean(twApiKey),
          Settings: integrations.find((item) => item.Platform === 'ticketweb')?.Settings,
        }),
        ticketingService.saveIntegration({
          Platform: 'square',
          ApiKey: sqApiKey,
          LocationId: sqLocationId,
          ApplicationId: sqAppId,
          IsActive: Boolean(sqApiKey || sqLocationId),
          Settings: integrations.find((item) => item.Platform === 'square')?.Settings,
        }),
      ]);

      const failures = results.filter((result) => !result.success);
      if (failures.length) {
        setMessage({ type: 'error', text: `Some settings may have saved, but updates failed: ${failures.map((result) => result.error || 'Unknown error').join('; ')}` });
        return;
      }
      setMessage({ type: 'success', text: 'Ticketing API settings saved successfully.' });
      await loadAllData();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to save settings.' });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const filteredShows = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return summaries.filter((s) => {
      // Query filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matches =
          s.ShowTypeName.toLowerCase().includes(q) ||
          s.Venue.toLowerCase().includes(q) ||
          s.ShowDate.includes(q);
        if (!matches) return false;
      }

      // Status filter
      if (statusFilter !== 'all' && (s.RemainingCapacity === null || s.TicketStatus !== statusFilter)) {
        return false;
      }

      // Time filter
      if (timeFilter === 'upcoming' && s.ShowDate < today) return false;
      if (timeFilter === 'past' && s.ShowDate >= today) return false;

      // Platform isolation filter (when isolating individual platform)
      if (platformView === 'ticketweb' && s.TicketWebSold === 0 && !s.TicketWebEventUrl) return false;
      if (platformView === 'eventbrite' && s.EventbriteSold === 0 && !s.EventbriteEventUrl &&
          !s.SalesReviewReasons?.some((reason) => reason.startsWith('Eventbrite'))) return false;
      if (platformView === 'square' && s.SquareSold === 0 && !s.SquareEventUrl &&
          !s.SalesReviewReasons?.some((reason) => reason === 'Square sales need assignment' || reason === 'Earlier Square totals need review')) return false;

      return true;
    });
  }, [summaries, searchQuery, statusFilter, timeFilter, platformView]);

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center">
        <Loader text="Loading ticketing and sales data..." />
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 w-full max-w-[1700px] mx-auto space-y-6">
      {/* Header & Global Sync */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-2xl">🎟️</span>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Ticketing & Sales Management</h1>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Real-time multi-platform sales, inventory capacities, and box-office reconciliation across TicketWeb, Eventbrite, and Square.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" onClick={() => setShowSquareReview(true)}
            className="px-4 py-2 border border-amber-300 rounded-lg text-sm font-medium text-amber-800 hover:bg-amber-50">
            Unassigned Square sales
          </button>
          <button type="button" onClick={() => setShowEventbriteReview(true)}
            className="px-4 py-2 border border-orange-300 rounded-lg text-sm font-medium text-orange-800 hover:bg-orange-50">
            Review Eventbrite links
          </button>
          <div className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 text-xs">
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span className="font-semibold text-slate-700">Eventbrite & Square sync</span>
          </div>

          <button
            type="button"
            onClick={() => handleSyncAll('eventbrite')}
            disabled={isSyncing}
            className="inline-flex items-center gap-2 px-4 py-2 border border-orange-300 rounded-lg text-sm font-medium text-orange-800 hover:bg-orange-50 disabled:opacity-50"
          >
            {isSyncing ? 'Syncing...' : 'Sync Eventbrite'}
          </button>
          <button
            type="button"
            onClick={() => handleSyncAll()}
            disabled={isSyncing}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg text-sm shadow-sm transition-colors disabled:opacity-50"
          >
            <span>{isSyncing ? '🔄' : '⚡'}</span>
            <span>{isSyncing ? 'Syncing...' : 'Sync All Sales'}</span>
          </button>
        </div>
      </div>

      {message && <Message type={message.type} message={message.text} onClose={() => setMessage(null)} />}
      {showEventbriteReview && <EventbriteLinkReview onClose={() => { setShowEventbriteReview(false); void loadAllData(); }} />}
      {showSquareReview && <SquareUnassignedSales shows={summaries} onClose={() => setShowSquareReview(false)} onChanged={() => void loadAllData()} />}
      <p className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900">
        Totals include only known sales and may be incomplete. Remaining capacity is unavailable when links or Square sales need review.
        Unique Eventbrite matches on date and time link during sync; other links need review.
        Previously recorded Eventbrite figures are unverified and excluded from totals and capacity; they may belong to a different event.
        Provider availability is not automatically balanced.
      </p>
      {hasAmbiguousSquareDates && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Only manually assigned Square sales are shown for dates with multiple theater shows.
          Earlier sales records are preserved and may still need review after assignments.
        </p>
      )}

      {/* KPI Overview Cards with Individual Platform Selectors */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
        {/* Total Gross */}
        <div
          onClick={() => {
            setActiveTab('shows');
            setPlatformView('all');
          }}
          className={`cursor-pointer transition-all p-4 rounded-xl border shadow-sm col-span-2 md:col-span-1 ${
            platformView === 'all'
              ? 'bg-slate-900 text-white border-slate-900 ring-2 ring-slate-400'
              : 'bg-white border-slate-200 hover:border-slate-400'
          }`}
        >
          <div className="flex items-center justify-between">
            <p className={`text-xs font-semibold uppercase tracking-wider ${platformView === 'all' ? 'text-slate-300' : 'text-slate-500'}`}>
              Known Gross
            </p>
            <span className="text-emerald-400 font-bold">💵</span>
          </div>
          <p className={`text-2xl font-black mt-2 ${platformView === 'all' ? 'text-white' : 'text-slate-900'}`}>
            ${stats.totalGrossRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </p>
          <p className={`text-xs mt-1.5 ${platformView === 'all' ? 'text-slate-300' : 'text-slate-500'}`}>
            {stats.totalTicketsSold.toLocaleString()} known tickets ({stats.overallFillRate}% of capacity)
          </p>
        </div>

        {/* TicketWeb Box */}
        <div
          onClick={() => {
            setActiveTab('shows');
            setPlatformView(platformView === 'ticketweb' ? 'all' : 'ticketweb');
          }}
          className={`cursor-pointer transition-all p-4 rounded-xl border shadow-sm ${
            platformView === 'ticketweb'
              ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-300'
              : 'bg-white border-slate-200 hover:border-blue-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-blue-700 uppercase tracking-wider flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-blue-600 inline-block"></span> TicketWeb
            </p>
            <span className="text-[10px] font-semibold text-blue-600 bg-blue-100/70 px-1.5 py-0.5 rounded">
              {platformView === 'ticketweb' ? 'Viewing' : 'View'}
            </span>
          </div>
          <p className="text-xl font-black text-slate-900 mt-2">${stats.ticketWebRevenue.toLocaleString()}</p>
          <p className="text-xs text-slate-500 mt-1.5">
            <span className="font-semibold text-slate-700">{stats.ticketWebSold}</span> tickets sold
          </p>
        </div>

        {/* Eventbrite Box */}
        <div
          onClick={() => {
            setActiveTab('shows');
            setPlatformView(platformView === 'eventbrite' ? 'all' : 'eventbrite');
          }}
          className={`cursor-pointer transition-all p-4 rounded-xl border shadow-sm ${
            platformView === 'eventbrite'
              ? 'bg-orange-50/90 border-orange-500 ring-2 ring-orange-300'
              : 'bg-white border-slate-200 hover:border-orange-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-orange-700 uppercase tracking-wider flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-orange-500 inline-block"></span> Eventbrite
            </p>
            <span className="text-[10px] font-semibold text-orange-600 bg-orange-100/70 px-1.5 py-0.5 rounded">
              {platformView === 'eventbrite' ? 'Viewing' : 'View'}
            </span>
          </div>
          <p className="text-xl font-black text-slate-900 mt-2">${stats.eventbriteRevenue.toLocaleString()}</p>
          <p className="text-xs text-slate-500 mt-1.5">
            <span className="font-semibold text-slate-700">{stats.eventbriteSold}</span> tickets sold
          </p>
          {previousEventbriteSales.count > 0 && (
            <p className="text-xs text-amber-800 mt-1.5">
              Previously recorded, unverified: {previousEventbriteSales.sold} tickets / ${previousEventbriteSales.revenue.toLocaleString()} (excluded from totals)
            </p>
          )}
        </div>

        {/* Square (Door Sales) Box */}
        <div
          onClick={() => {
            setActiveTab('shows');
            setPlatformView(platformView === 'square' ? 'all' : 'square');
          }}
          className={`cursor-pointer transition-all p-4 rounded-xl border shadow-sm ${
            platformView === 'square'
              ? 'bg-zinc-100 border-zinc-600 ring-2 ring-zinc-300'
              : 'bg-white border-slate-200 hover:border-zinc-400'
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-900 inline-block"></span> Square (Door POS)
            </p>
            <span className="text-[10px] font-semibold text-slate-700 bg-slate-200/80 px-1.5 py-0.5 rounded">
              {platformView === 'square' ? 'Viewing' : 'View'}
            </span>
          </div>
          <p className="text-xl font-black text-slate-900 mt-2">${stats.squareRevenue.toLocaleString()}</p>
          <p className="text-xs text-slate-500 mt-1.5">
            <span className="font-semibold text-slate-700">{stats.squareSold}</span> door POS tickets
          </p>
        </div>

        {/* Box Office / Door */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm col-span-2 md:col-span-1">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Door Walk-ups</p>
            <span className="text-purple-600 font-bold">🚪</span>
          </div>
          <p className="text-xl font-black text-slate-900 mt-2">${stats.doorRevenue.toLocaleString()}</p>
          <p className="text-xs text-slate-500 mt-1.5">
            <span className="font-semibold text-slate-700">{stats.doorSold}</span> walk-up tickets
          </p>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="border-b border-slate-200">
        <nav className="flex space-x-6">
          <button
            type="button"
            onClick={() => setActiveTab('shows')}
            className={`pb-3 text-sm font-semibold border-b-2 flex items-center gap-2 ${
              activeTab === 'shows'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>🎭</span>
            <span>Shows & Inventory</span>
            <span className="ml-1 px-2 py-0.5 rounded-full text-xs bg-slate-100 text-slate-600">
              {summaries.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('analytics')}
            className={`pb-3 text-sm font-semibold border-b-2 flex items-center gap-2 ${
              activeTab === 'analytics'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>📊</span>
            <span>Revenue & Analytics</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('boxoffice')}
            className={`pb-3 text-sm font-semibold border-b-2 flex items-center gap-2 ${
              activeTab === 'boxoffice'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>🚪</span>
            <span>Box Office / Door Reconcile</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`pb-3 text-sm font-semibold border-b-2 flex items-center gap-2 ${
              activeTab === 'settings'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>⚙️</span>
            <span>API & Platform Settings</span>
          </button>
        </nav>
      </div>

      {/* TAB 1: SHOWS & INVENTORY */}
      {activeTab === 'shows' && (
        <div className="space-y-4">
          {/* Controls Bar */}
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between bg-white p-3.5 rounded-xl border border-slate-200">
            <div className="flex items-center gap-2 flex-1 max-w-md">
              <span className="text-slate-400 pl-1">🔍</span>
              <input
                type="text"
                placeholder="Search show title, date, or venue..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full text-sm outline-none bg-transparent placeholder-slate-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {/* Platform view switcher pills */}
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setPlatformView('all')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${platformView === 'all' ? 'bg-white shadow-xs text-slate-900 font-bold' : 'text-slate-600'}`}
                >
                  All Platforms
                </button>
                <button
                  type="button"
                  onClick={() => setPlatformView('ticketweb')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${platformView === 'ticketweb' ? 'bg-blue-600 text-white font-bold shadow-xs' : 'text-slate-600'}`}
                >
                  TicketWeb
                </button>
                <button
                  type="button"
                  onClick={() => setPlatformView('eventbrite')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${platformView === 'eventbrite' ? 'bg-orange-600 text-white font-bold shadow-xs' : 'text-slate-600'}`}
                >
                  Eventbrite
                </button>
                <button
                  type="button"
                  onClick={() => setPlatformView('square')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${platformView === 'square' ? 'bg-slate-900 text-white font-bold shadow-xs' : 'text-slate-600'}`}
                >
                  Square (Door POS)
                </button>
              </div>

              {/* Time filter */}
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setTimeFilter('upcoming')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${timeFilter === 'upcoming' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-600'}`}
                >
                  Upcoming
                </button>
                <button
                  type="button"
                  onClick={() => setTimeFilter('past')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${timeFilter === 'past' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-600'}`}
                >
                  Past
                </button>
                <button
                  type="button"
                  onClick={() => setTimeFilter('all')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${timeFilter === 'all' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-600'}`}
                >
                  All
                </button>
              </div>

              {/* Status filter */}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-slate-700 font-medium"
              >
                <option value="all">All Ticket Statuses</option>
                <option value="open">Open for Sale</option>
                <option value="sold_out">Sold Out</option>
                <option value="paused">Paused</option>
              </select>
            </div>
          </div>

          {/* Show Inventory Table (Desktop) / Cards (Mobile) */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            {/* Desktop / Landscape Table View */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-4">Date & Time</th>
                    <th className="py-3 px-4">Show & Venue</th>
                    <th className="py-3 px-4">Sales Progress</th>
                    {(platformView === 'all' || platformView === 'ticketweb') && (
                      <th className="py-3 px-4 text-center bg-blue-50/40">TicketWeb</th>
                    )}
                    {(platformView === 'all' || platformView === 'eventbrite') && (
                      <th className="py-3 px-4 text-center bg-orange-50/40">Eventbrite</th>
                    )}
                    {(platformView === 'all' || platformView === 'square') && (
                      <th className="py-3 px-4 text-center bg-zinc-50/60">Square (Door POS)</th>
                    )}
                    {platformView === 'all' && (
                      <th className="py-3 px-4 text-center">Door Cash Walk-ups</th>
                    )}
                    <th className="py-3 px-4 text-right">
                      {platformView === 'all' ? 'Gross Rev' : `${platformView.toUpperCase()} Rev`}
                    </th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredShows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-slate-500">
                        No shows match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredShows.map((show) => {
                      const fillPct = show.TotalCapacity > 0 ? Math.round((show.TotalSold / show.TotalCapacity) * 100) : 0;
                      const displayedRev =
                        platformView === 'ticketweb'
                          ? show.TicketWebRevenue
                          : platformView === 'eventbrite'
                          ? show.EventbriteRevenue
                          : platformView === 'square'
                          ? show.SquareRevenue
                          : show.TotalGrossRevenue;

                      return (
                        <tr key={show.ShowID} className="hover:bg-slate-50/60 transition-colors">
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">{show.ShowDate}</div>
                            <div className="text-xs text-slate-500">{show.ShowTime.slice(0, 5)}</div>
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="font-medium text-slate-900">{show.ShowTypeName}</div>
                            <div className="text-xs text-slate-500">{show.Venue}</div>
                          </td>

                          <td className="py-3.5 px-4 min-w-[170px]">
                            <div className="flex items-center justify-between text-xs mb-1">
                              <span className="font-bold text-slate-800">{show.TotalSold} known / {show.TotalCapacity}</span>
                              <span className="text-slate-500">{fillPct}%</span>
                            </div>
                            <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  fillPct >= 95 ? 'bg-red-500' : fillPct >= 75 ? 'bg-amber-500' : 'bg-blue-600'
                                }`}
                                style={{ width: `${Math.min(100, fillPct)}%` }}
                              />
                            </div>
                            <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5">
                              <span>{show.RemainingCapacity === null ? 'Availability needs review' : `${show.RemainingCapacity} remaining (${show.TotalHeld} held)`}</span>
                            </div>
                            {!!show.SalesReviewReasons?.length && <div className="text-[11px] text-amber-800">{show.SalesReviewReasons.join('; ')}</div>}
                          </td>

                          {/* TicketWeb */}
                          {(platformView === 'all' || platformView === 'ticketweb') && (
                            <td className="py-3.5 px-4 text-center whitespace-nowrap bg-blue-50/20">
                              <div className="font-semibold text-blue-900">{show.TicketWebSold} sold</div>
                              <div className="text-xs text-slate-500">${show.TicketWebRevenue}</div>
                              {show.TicketWebEventUrl && (
                                <a
                                  href={show.TicketWebEventUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-block mt-0.5 text-[11px] text-blue-600 hover:underline font-medium"
                                >
                                  View TW ↗
                                </a>
                              )}
                            </td>
                          )}

                          {/* Eventbrite */}
                          {(platformView === 'all' || platformView === 'eventbrite') && (
                            <td className="py-3.5 px-4 text-center whitespace-nowrap bg-orange-50/20">
                              <div className="font-semibold text-orange-950">{show.SalesReviewReasons?.some((reason) => reason.startsWith('Eventbrite')) ? 'Needs review or sync' : `${show.EventbriteSold} sold`}</div>
                              {!show.SalesReviewReasons?.some((reason) => reason.startsWith('Eventbrite')) && <div className="text-xs text-slate-500">${show.EventbriteRevenue}</div>}
                              {show.EventbritePreviousSales && (
                                <div className="text-xs text-amber-800">Previous: {show.EventbritePreviousSales.sold} sold / ${show.EventbritePreviousSales.revenue} (unverified)</div>
                              )}
                              {show.EventbriteEventUrl && (
                                <a
                                  href={show.EventbriteEventUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-block mt-0.5 text-[11px] text-orange-600 hover:underline font-medium"
                                >
                                  View EB ↗
                                </a>
                              )}
                            </td>
                          )}

                          {/* Square (Door POS) */}
                          {(platformView === 'all' || platformView === 'square') && (
                            <td className="py-3.5 px-4 text-center whitespace-nowrap bg-zinc-50/40">
                              <div className="font-semibold text-slate-900">{show.SquareSold} sold</div>
                              <div className="text-xs text-slate-500">${show.SquareRevenue} (POS)</div>
                              {show.SquareEventUrl && (
                                <a
                                  href={show.SquareEventUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-block mt-0.5 text-[11px] text-slate-800 hover:underline font-medium"
                                >
                                  View SQ ↗
                                </a>
                              )}
                            </td>
                          )}

                          {/* Door Walk-up */}
                          {platformView === 'all' && (
                            <td className="py-3.5 px-4 text-center whitespace-nowrap">
                              <div className="font-semibold text-purple-700">{show.DoorWalkupCount} sold</div>
                              <div className="text-xs text-slate-500">${show.DoorWalkupRevenue}</div>
                            </td>
                          )}

                          {/* Revenue */}
                          <td className="py-3.5 px-4 text-right font-bold text-slate-900 whitespace-nowrap">
                            ${displayedRev.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </td>

                          {/* Status Badge */}
                          <td className="py-3.5 px-4 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${
                                show.RemainingCapacity === null
                                  ? 'bg-amber-100 text-amber-800'
                                  : show.TicketStatus === 'sold_out'
                                  ? 'bg-red-100 text-red-800'
                                  : show.TicketStatus === 'paused'
                                  ? 'bg-amber-100 text-amber-800'
                                  : show.TicketStatus === 'closed'
                                  ? 'bg-slate-100 text-slate-600'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {show.RemainingCapacity === null
                                ? 'Needs review'
                                : show.TicketStatus === 'sold_out'
                                ? 'Sold Out'
                                : show.TicketStatus === 'paused'
                                ? 'Paused'
                                : show.TicketStatus === 'closed'
                                ? 'Closed'
                                : 'Open'}
                            </span>
                          </td>

                          {/* Actions */}
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingShow(show);
                                  setEditCapacity(show.TotalCapacity);
                                  setEditHeld(show.TotalHeld);
                                  setEditStatus(show.TicketStatus);
                                  setEditTWUrl(show.TicketWebEventUrl || '');
                                  setEditSQUrl(show.SquareEventUrl || '');
                                }}
                                className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors"
                              >
                                Manage
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReconcileShow(show);
                                  setDoorWalkups(show.DoorWalkupCount);
                                  setCheckedInCount(show.CheckedInCount);
                                }}
                                className="px-2.5 py-1 text-xs font-medium bg-purple-50 hover:bg-purple-100 text-purple-700 rounded-md transition-colors"
                              >
                                Door
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Card View (Optimized for Small Screens) */}
            <div className="block sm:hidden divide-y divide-slate-100">
              {filteredShows.length === 0 ? (
                <div className="py-8 text-center text-slate-500 text-sm">
                  No shows match the selected filters.
                </div>
              ) : (
                filteredShows.map((show) => {
                  const fillPct = show.TotalCapacity > 0 ? Math.round((show.TotalSold / show.TotalCapacity) * 100) : 0;
                  const displayedRev =
                    platformView === 'ticketweb'
                      ? show.TicketWebRevenue
                      : platformView === 'eventbrite'
                      ? show.EventbriteRevenue
                      : platformView === 'square'
                      ? show.SquareRevenue
                      : show.TotalGrossRevenue;

                  return (
                    <div key={show.ShowID} className="p-4 space-y-3 hover:bg-slate-50/50 transition-colors">
                      {/* Header: Title, Date, Status */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="font-bold text-slate-900 text-base leading-snug truncate">{show.ShowTypeName}</h4>
                          <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                            <span className="font-medium text-slate-700">📅 {show.ShowDate}</span>
                            <span>⏰ {show.ShowTime.slice(0, 5)}</span>
                            <span>📍 {show.Venue}</span>
                          </div>
                        </div>
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap flex-shrink-0 ${
                            show.RemainingCapacity === null
                              ? 'bg-amber-100 text-amber-800'
                              : show.TicketStatus === 'sold_out'
                              ? 'bg-red-100 text-red-800'
                              : show.TicketStatus === 'paused'
                              ? 'bg-amber-100 text-amber-800'
                              : show.TicketStatus === 'closed'
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {show.RemainingCapacity === null
                            ? 'Needs review'
                            : show.TicketStatus === 'sold_out'
                            ? 'Sold Out'
                            : show.TicketStatus === 'paused'
                            ? 'Paused'
                            : show.TicketStatus === 'closed'
                            ? 'Closed'
                            : 'Open'}
                        </span>
                      </div>

                      {/* Capacity Progress Bar */}
                      <div>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-bold text-slate-800">
                            {show.TotalSold} / {show.TotalCapacity} known sold ({fillPct}%)
                          </span>
                          <span className="text-slate-500">{show.RemainingCapacity === null ? 'Availability needs review' : `${show.RemainingCapacity} remaining`}</span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              fillPct >= 95 ? 'bg-red-500' : fillPct >= 75 ? 'bg-amber-500' : 'bg-blue-600'
                            }`}
                            style={{ width: `${Math.min(100, fillPct)}%` }}
                          />
                        </div>
                        {!!show.SalesReviewReasons?.length && <div className="mt-1 text-[11px] text-amber-800">{show.SalesReviewReasons.join('; ')}</div>}
                      </div>

                      {/* Multi-Platform Sales Mini Breakdown */}
                      <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-100 text-xs">
                        <div className="bg-white p-2 rounded border border-slate-100">
                          <div className="flex items-center justify-between font-semibold text-orange-950">
                            <span>🎟️ Eventbrite</span>
                            <span>{show.SalesReviewReasons?.some((reason) => reason.startsWith('Eventbrite')) ? 'Needs review or sync' : `${show.EventbriteSold} sold`}</span>
                          </div>
                          {!show.SalesReviewReasons?.some((reason) => reason.startsWith('Eventbrite')) && <div className="text-[11px] text-slate-500 mt-0.5">${show.EventbriteRevenue}</div>}
                          {show.EventbritePreviousSales && (
                            <div className="text-[11px] text-amber-800 mt-0.5">Previous: {show.EventbritePreviousSales.sold} sold / ${show.EventbritePreviousSales.revenue} (unverified)</div>
                          )}
                          {show.EventbriteEventUrl && (
                            <a
                              href={show.EventbriteEventUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[10px] text-orange-600 hover:underline block mt-0.5"
                            >
                              Link ↗
                            </a>
                          )}
                        </div>

                        <div className="bg-white p-2 rounded border border-slate-100">
                          <div className="flex items-center justify-between font-semibold text-slate-900">
                            <span>💳 Square POS</span>
                            <span>{show.SquareSold} sold</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">${show.SquareRevenue}</div>
                        </div>

                        <div className="bg-white p-2 rounded border border-slate-100">
                          <div className="flex items-center justify-between font-semibold text-blue-900">
                            <span>🎫 TicketWeb</span>
                            <span>{show.TicketWebSold} sold</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">${show.TicketWebRevenue}</div>
                        </div>

                        <div className="bg-white p-2 rounded border border-slate-100">
                          <div className="flex items-center justify-between font-semibold text-purple-700">
                            <span>🚪 Door Cash</span>
                            <span>{show.DoorWalkupCount} sold</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">${show.DoorWalkupRevenue}</div>
                        </div>
                      </div>

                      {/* Footer: Revenue & Action Buttons */}
                      <div className="flex items-center justify-between pt-1">
                        <div>
                          <span className="text-[11px] text-slate-500 block">Total Revenue</span>
                          <span className="font-bold text-base text-slate-900">
                            ${displayedRev.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingShow(show);
                              setEditCapacity(show.TotalCapacity);
                              setEditHeld(show.TotalHeld);
                              setEditStatus(show.TicketStatus);
                              setEditTWUrl(show.TicketWebEventUrl || '');
                              setEditSQUrl(show.SquareEventUrl || '');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
                          >
                            Manage
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setReconcileShow(show);
                              setDoorWalkups(show.DoorWalkupCount);
                              setCheckedInCount(show.CheckedInCount);
                            }}
                            className="px-3 py-1.5 text-xs font-semibold bg-purple-50 hover:bg-purple-100 text-purple-700 rounded-lg transition-colors"
                          >
                            Door
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: REVENUE & ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Platform Comparison */}
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
              <h3 className="text-base font-bold text-slate-900">Platform Revenue Breakdown</h3>
              <p className="text-xs text-slate-500">Distribution of gross sales between TicketWeb, Eventbrite, and Door sales.</p>

              <div className="space-y-4 pt-2">
                {/* TicketWeb */}
                <div>
                  <div className="flex justify-between text-xs font-semibold mb-1">
                    <span className="flex items-center gap-1.5 text-blue-700">
                      <span className="h-2.5 w-2.5 rounded-full bg-blue-600 inline-block"></span> TicketWeb
                    </span>
                    <span className="text-slate-800">
                      ${stats.ticketWebRevenue.toLocaleString()} ({stats.ticketWebSold} tickets)
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 rounded-full"
                      style={{
                        width: `${stats.totalGrossRevenue > 0 ? (stats.ticketWebRevenue / stats.totalGrossRevenue) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Eventbrite */}
                <div>
                  <div className="flex justify-between text-xs font-semibold mb-1">
                    <span className="flex items-center gap-1.5 text-orange-700">
                      <span className="h-2.5 w-2.5 rounded-full bg-orange-500 inline-block"></span> Eventbrite
                    </span>
                    <span className="text-slate-800">
                      ${stats.eventbriteRevenue.toLocaleString()} ({stats.eventbriteSold} tickets)
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                    <div
                      className="h-full bg-orange-500 rounded-full"
                      style={{
                        width: `${stats.totalGrossRevenue > 0 ? (stats.eventbriteRevenue / stats.totalGrossRevenue) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Square (Door Sales) */}
                <div>
                  <div className="flex justify-between text-xs font-semibold mb-1">
                    <span className="flex items-center gap-1.5 text-slate-800">
                      <span className="h-2.5 w-2.5 rounded-full bg-slate-900 inline-block"></span> Square (Door POS)
                    </span>
                    <span className="text-slate-800">
                      ${stats.squareRevenue.toLocaleString()} ({stats.squareSold} tickets)
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                    <div
                      className="h-full bg-slate-900 rounded-full"
                      style={{
                        width: `${stats.totalGrossRevenue > 0 ? (stats.squareRevenue / stats.totalGrossRevenue) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Door Cash / Manual Walk-up */}
                <div>
                  <div className="flex justify-between text-xs font-semibold mb-1">
                    <span className="flex items-center gap-1.5 text-purple-700">
                      <span className="h-2.5 w-2.5 rounded-full bg-purple-600 inline-block"></span> Door Cash Walk-ups
                    </span>
                    <span className="text-slate-800">
                      ${stats.doorRevenue.toLocaleString()} ({stats.doorSold} tickets)
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                    <div
                      className="h-full bg-purple-600 rounded-full"
                      style={{
                        width: `${stats.totalGrossRevenue > 0 ? (stats.doorRevenue / stats.totalGrossRevenue) * 100 : 0}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Performance Indicators */}
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
              <h3 className="text-base font-bold text-slate-900">Key Sales Metrics</h3>
              <div className="grid grid-cols-2 gap-4 pt-2">
                <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
                  <div className="text-xs font-medium text-slate-500">Average Ticket Price</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">
                    ${stats.totalTicketsSold > 0 ? (stats.totalGrossRevenue / stats.totalTicketsSold).toFixed(2) : '0.00'}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">Across all tiers</div>
                </div>

                <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
                  <div className="text-xs font-medium text-slate-500">Sold-Out Shows</div>
                  <div className="text-xl font-bold text-emerald-600 mt-1">{stats.soldOutShowsCount}</div>
                  <div className="text-[11px] text-slate-400 mt-1">At 100% capacity</div>
                </div>

                <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
                  <div className="text-xs font-medium text-slate-500">Upcoming Shows Scheduled</div>
                  <div className="text-xl font-bold text-blue-600 mt-1">{stats.upcomingShowsCount}</div>
                  <div className="text-[11px] text-slate-400 mt-1">Currently open for sales</div>
                </div>

                <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
                  <div className="text-xs font-medium text-slate-500">Door Walk-up Ratio</div>
                  <div className="text-xl font-bold text-purple-600 mt-1">
                    {stats.totalTicketsSold > 0 ? Math.round((stats.doorSold / stats.totalTicketsSold) * 100) : 0}%
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">Of total audience</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BOX OFFICE / DOOR RECONCILE */}
      {activeTab === 'boxoffice' && (
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-6">
          <div>
            <h3 className="text-base font-bold text-slate-900">Box Office & Door Reconcile</h3>
            <p className="text-xs text-slate-500 mt-1">
              Select any upcoming or tonight's show to record walk-up ticket sales, track door check-in counts, and balance tickets against capacity.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {summaries.slice(0, 6).map((show) => (
              <div
                key={show.ShowID}
                className="border border-slate-200 rounded-xl p-4 hover:border-blue-400 transition-colors bg-slate-50/50 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
                    <span>{show.ShowDate}</span>
                    <span>{show.ShowTime.slice(0, 5)}</span>
                  </div>
                  <h4 className="font-bold text-slate-900">{show.ShowTypeName}</h4>
                  <p className="text-xs text-slate-600 mb-3">{show.Venue}</p>

                  <div className="space-y-1 text-xs text-slate-600 bg-white p-2.5 rounded-lg border border-slate-100">
                    <div className="flex justify-between">
                      <span>Online Presold:</span>
                      <span className="font-semibold">{show.TicketWebSold + show.EventbriteSold + show.SquareSold}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Walk-ups at Door:</span>
                      <span className="font-semibold text-purple-700">{show.DoorWalkupCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Checked-in:</span>
                      <span className="font-semibold text-emerald-700">{show.CheckedInCount}</span>
                    </div>
                    <div className="flex justify-between border-t border-slate-100 pt-1 font-bold text-slate-900">
                      <span>Seats Left:</span>
                      <span className={show.RemainingCapacity !== null && show.RemainingCapacity <= 5 ? 'text-red-600' : 'text-slate-800'}>
                        {show.RemainingCapacity === null ? 'Needs review' : show.RemainingCapacity}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setReconcileShow(show);
                    setDoorWalkups(show.DoorWalkupCount);
                    setCheckedInCount(show.CheckedInCount);
                  }}
                  className="mt-4 w-full py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors"
                >
                  Reconcile Door Sales
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: API & PLATFORM SETTINGS */}
      {activeTab === 'settings' && (
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-6 max-w-3xl">
          <div>
            <h3 className="text-base font-bold text-slate-900">Ticketing API Credentials</h3>
            <p className="text-xs text-slate-500 mt-1">
              Configure private API tokens and organizer identifiers for automatic event synchronization.
            </p>
          </div>

          <div className="space-y-6 divide-y divide-slate-100">
            {/* Eventbrite Credentials */}
            <div className="pt-2 space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-lg">🎟️</span>
                <h4 className="font-bold text-slate-900 text-sm">Eventbrite API (v3)</h4>
              </div>
              <p className="text-xs text-slate-500">
                Connected to <strong>Just The Funny</strong> on Eventbrite. Uses the <strong>Private token</strong> for API data synchronization.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Private Token <span className="text-slate-400 font-normal">(OAuth Bearer)</span>
                  </label>
                  <input
                    type="password"
                    value={ebApiKey}
                    onChange={(e) => setEbApiKey(e.target.value)}
                    placeholder="e.g. 4HOMUKNEB..."
                    className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:ring-1 focus:ring-blue-500 font-mono"
                  />
                  <span className="text-[10px] text-slate-400">From the "Private token" field in your Eventbrite App</span>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Organization ID <span className="text-slate-400 font-normal">(Auto-detected: 3005193862152)</span>
                  </label>
                  <input
                    type="text"
                    value={ebOrgId}
                    onChange={(e) => setEbOrgId(e.target.value)}
                    placeholder="3005193862152"
                    className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:ring-1 focus:ring-blue-500 font-mono"
                  />
                  <span className="text-[10px] text-slate-400">Numeric Organization ID for Just The Funny</span>
                </div>
              </div>
            </div>

            {/* TicketWeb Credentials */}
            <div className="pt-5 space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-lg">🎫</span>
                <h4 className="font-bold text-slate-900 text-sm">TicketWeb / Ticketmaster Partner Feed</h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">API Key / Client ID</label>
                  <input
                    type="password"
                    value={twApiKey}
                    onChange={(e) => setTwApiKey(e.target.value)}
                    placeholder="e.g. tw_partner_api_key..."
                    className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Venue / Client ID</label>
                  <input
                    type="text"
                    value={twVenueId}
                    onChange={(e) => setTwVenueId(e.target.value)}
                    placeholder="e.g. jtf_stage_1"
                    className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>

            {/* Square Credentials */}
            <div className="pt-5 space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-lg">🟩</span>
                <h4 className="font-bold text-slate-900 text-sm">Square Payments & Orders API</h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Square Access Token</label>
                  <input
                    type="password"
                    value={sqApiKey}
                    onChange={(e) => setSqApiKey(e.target.value)}
                    placeholder="e.g. sq0atp-sample-token..."
                    className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Location ID</label>
                  <input
                    type="text"
                    value={sqLocationId}
                    onChange={(e) => setSqLocationId(e.target.value)}
                    placeholder="e.g. L_JTF_MAINSTAGE"
                    className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Application ID</label>
                  <input
                    type="text"
                    value={sqAppId}
                    onChange={(e) => setSqAppId(e.target.value)}
                    placeholder="e.g. sq0idp-..."
                    className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 flex justify-end">
            <button
              type="button"
              onClick={handleSaveSettings}
              disabled={isSavingSettings}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors"
            >
              {isSavingSettings ? 'Saving...' : 'Save API Settings'}
            </button>
          </div>
        </div>
      )}

      {/* MODAL: MANAGE CAPACITY & AVAILABILITY */}
      {editingShow && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="portal-modal-panel bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-lg">Manage Ticket Availability</h3>
                <p className="text-xs text-slate-500">
                  {editingShow.ShowTypeName} • {editingShow.ShowDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingShow(null)}
                className="text-slate-400 hover:text-slate-600 text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Total Venue Capacity (Pooled Ticket Limit)</label>
                <input
                  type="number"
                  value={editCapacity}
                  onChange={(e) => setEditCapacity(Number(e.target.value))}
                  className="w-full p-2 border border-slate-200 rounded-lg text-sm font-semibold"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Shared capacity ceiling (e.g. 50 seats).
                </p>
              </div>

              <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3">
                These settings update portal records only. They do not change provider availability automatically.
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Reserved / Comp Holdbacks</label>
                <input
                  type="number"
                  value={editHeld}
                  onChange={(e) => setEditHeld(Number(e.target.value))}
                  className="w-full p-2 border border-slate-200 rounded-lg text-sm"
                />
                <p className="text-[11px] text-slate-400 mt-1">Seats reserved for VIPs, guest list, or crew.</p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Sale Availability Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as any)}
                  className="w-full p-2 border border-slate-200 rounded-lg text-sm font-medium"
                >
                  <option value="open">Open for Public Sales</option>
                  <option value="paused">Paused (Temporarily Hold Sales)</option>
                  <option value="sold_out">Mark Sold Out</option>
                  <option value="closed">Closed</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">TicketWeb Link</label>
                  <input
                    type="url"
                    value={editTWUrl}
                    onChange={(e) => setEditTWUrl(e.target.value)}
                    placeholder="https://www.ticketweb.com/..."
                    className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Eventbrite Link</label>
                  <p className="text-slate-600">Use Review Eventbrite links to confirm or change the event.</p>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Square Link</label>
                  <input
                    type="url"
                    value={editSQUrl}
                    onChange={(e) => setEditSQUrl(e.target.value)}
                    placeholder="https://justthefunny.com/..."
                    className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingShow(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveShowEdit}
                disabled={isSavingEdit}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs disabled:opacity-50"
              >
                {isSavingEdit ? 'Saving...' : 'Save Availability Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DOOR & WALK-UP RECONCILIATION */}
      {reconcileShow && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="portal-modal-panel bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-lg">Box Office Door Reconcile</h3>
                <p className="text-xs text-slate-500">
                  {reconcileShow.ShowTypeName} • {reconcileShow.ShowDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReconcileShow(null)}
                className="text-slate-400 hover:text-slate-600 text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-1">
                <div className="flex justify-between items-center text-slate-600">
                  <span>Online Presale (TicketWeb + Eventbrite):</span>
                  <span className="font-bold text-slate-900">
                    {reconcileShow.TicketWebSold + reconcileShow.EventbriteSold} tickets
                  </span>
                </div>
                <div className="flex justify-between items-center text-slate-600">
                  <span>Square Door POS Presale / Walk-up:</span>
                  <span className="font-bold text-slate-900">
                    {reconcileShow.SquareSold} tickets (${reconcileShow.SquareRevenue})
                  </span>
                </div>
                <div className="flex justify-between items-center text-slate-800 font-semibold border-t border-slate-200 pt-1">
                  <span>Combined Tickets Sold:</span>
                  <span className="font-black text-blue-700">
                    {reconcileShow.TotalSold} tickets
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Door Cash Walk-up Admissions</label>
                <input
                  type="number"
                  min="0"
                  value={doorWalkups}
                  onChange={(e) => setDoorWalkups(Number(e.target.value))}
                  className="w-full p-2 border border-slate-200 rounded-lg text-sm font-semibold"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Walk-up Price per Ticket ($)</label>
                <input
                  type="number"
                  min="0"
                  value={doorWalkupPrice}
                  onChange={(e) => setDoorWalkupPrice(Number(e.target.value))}
                  className="w-full p-2 border border-slate-200 rounded-lg text-sm"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Estimated Walk-up Intake: <span className="font-bold text-slate-700">${doorWalkups * doorWalkupPrice}</span>
                </p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Actual Checked-In Attendance</label>
                <input
                  type="number"
                  min="0"
                  value={checkedInCount}
                  onChange={(e) => setCheckedInCount(Number(e.target.value))}
                  className="w-full p-2 border border-slate-200 rounded-lg text-sm font-semibold"
                />
                <p className="text-[11px] text-slate-400 mt-1">Headcount of patrons scanned or checked off at the door.</p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setReconcileShow(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveDoorReconcile}
                disabled={isSavingReconcile}
                className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-semibold shadow-xs disabled:opacity-50"
              >
                {isSavingReconcile ? 'Saving...' : 'Record Door Reconcile'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
