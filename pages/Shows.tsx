import React, { useState, useEffect } from 'react';
import { ShowCard } from '../components/shows/ShowCard';
import { ShowEditModal } from '../components/shows/ShowEditModal';
import { ShowManagementModal } from '../components/shows/ShowManagementModal';
import { Loader } from '../components/common/Loader';
import { Message } from '../components/common/Message';
import { PageType, PortalNavigationContext, ProgramCategory, JtfPresentsOpenDate, JtfPresentsRequest, ShowWithDetails } from '../types';
import { supabaseService } from '../services/supabaseService';

type FilterType = 'all' | 'next-up' | 'upcoming' | 'completed';
type CategoryFilterType = 'all' | ProgramCategory;

interface ShowsProps {
  onNavigate?: (page: PageType, context?: PortalNavigationContext) => void;
  initialDirectorFilter?: string;
  initialCastMemberFilter?: string;
  initialSearch?: string;
}

export const Shows: React.FC<ShowsProps> = ({
  onNavigate,
  initialDirectorFilter,
  initialCastMemberFilter,
  initialSearch,
}) => {
  const [shows, setShows] = useState<ShowWithDetails[]>([]);
  const [filteredShows, setFilteredShows] = useState<ShowWithDetails[]>([]);
  const [filter, setFilter] = useState<FilterType>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilterType>('standard');
  const [directorFilter, setDirectorFilter] = useState<string>(initialDirectorFilter || 'all');
  const [castMemberFilter, setCastMemberFilter] = useState<string>(initialCastMemberFilter || 'all');
  const [isLoading, setIsLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showEditorOpen, setShowEditorOpen] = useState(false);
  const [showManagementOpen, setShowManagementOpen] = useState(false);
  const [selectedShow, setSelectedShow] = useState<ShowWithDetails | null>(null);
  const [showSearch, setShowSearch] = useState(initialSearch || '');
  const [visibleShowCount, setVisibleShowCount] = useState<number | 'all'>(
    initialDirectorFilter || initialCastMemberFilter || initialSearch ? 'all' : 4
  );
  const [showPastShows, setShowPastShows] = useState(
    Boolean(initialDirectorFilter || initialCastMemberFilter || initialSearch)
  );
  const [jtfRequests, setJtfRequests] = useState<JtfPresentsRequest[]>([]);
  const [jtfOpenDates, setJtfOpenDates] = useState<JtfPresentsOpenDate[]>([]);
  const [jtfWorkflowLoading, setJtfWorkflowLoading] = useState(true);
  const [jtfWorkflowSaving, setJtfWorkflowSaving] = useState(false);
  const [jtfSlotDate, setJtfSlotDate] = useState('');
  const [jtfSlotNote, setJtfSlotNote] = useState('');

  const getComputedStatus = (show: ShowWithDetails): 'Next Up' | 'Upcoming' | 'Completed' => {
    const rawDate = String(show.ShowDate || '').slice(0, 10);
    const showDate = new Date(`${rawDate}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const nextWeek = new Date(today);
    nextWeek.setDate(nextWeek.getDate() + 7);

    if (!Number.isNaN(showDate.getTime())) {
      if (showDate.getTime() < today.getTime()) return 'Completed';
      if (showDate.getTime() <= nextWeek.getTime()) return 'Next Up';
      return 'Upcoming';
    }

    const status = String(show.Status || '').toLowerCase();
    if (status === 'completed') return 'Completed';
    if (status === 'in progress' || status === 'in-progress' || status === 'next up' || status === 'next-up') return 'Next Up';
    return 'Upcoming';
  };

  useEffect(() => {
    loadShows();
    loadJtfWorkflow();
  }, []);

  useEffect(() => {
    if (initialDirectorFilter) {
      setDirectorFilter(initialDirectorFilter);
      setShowPastShows(true);
      setVisibleShowCount('all');
    }
    if (initialCastMemberFilter) {
      setCastMemberFilter(initialCastMemberFilter);
      setShowPastShows(true);
      setVisibleShowCount('all');
    }
    if (initialSearch !== undefined && initialSearch !== '') {
      setShowSearch(initialSearch);
      setShowPastShows(true);
      setVisibleShowCount('all');
    }
  }, [initialDirectorFilter, initialCastMemberFilter, initialSearch]);

  useEffect(() => {
    applyFilters();
  }, [shows, filter, categoryFilter, directorFilter, castMemberFilter, showSearch]);

  const getProgramCategory = (show: ShowWithDetails): ProgramCategory => {
    if (show.ProgramCategory === 'jtf_presents') {
      return 'jtf_presents';
    }
    if (show.ProgramCategory === 'student_show') {
      return 'student_show';
    }

    const typeName = String(show.ShowTypeName || '').trim().toLowerCase();
    if (typeName === 'jtf presents') {
      return 'jtf_presents';
    }
    if (typeName.includes('student') || typeName.includes('showcase')) {
      return 'student_show';
    }

    return 'standard';
  };

  const loadShows = async () => {
    setIsLoading(true);
    try {
      // Try to get enhanced show details first
      let response = await supabaseService.getShowsWithDetails();
      
      // If the enhanced function fails, fall back to basic getAllShows
      if (!response.success || !response.data) {
        console.log('getShowsWithDetails failed, falling back to getAllShows:', response.error);
        response = await supabaseService.getAllShows();
        
        if (response.success && response.data) {
          // Transform basic show data to match ShowWithDetails structure
          const enhancedShows = response.data.map(show => ({
            ...show,
            ShowTypeName: `Type ${show.ShowTypeID}`,
            DirectorName: 'TBD',
            CastMembers: [],
            ProgramCategory: 'standard' as ProgramCategory,
          }));
          setShows(enhancedShows);
        } else {
          setMessage({ type: 'error', text: response.error || 'Failed to load shows' });
        }
      } else {
        setShows(response.data);
        setSelectedShow((prev) => {
          if (!prev) return prev;
          const updated = response.data!.find((s) => s.ShowID === prev.ShowID);
          if (!updated) {
            setShowManagementOpen(false);
            return null;
          }
          return updated;
        });
      }
    } catch (error) {
      console.error('Error loading shows:', error);
      setMessage({ type: 'error', text: 'Error loading shows data' });
    } finally {
      setIsLoading(false);
    }
  };

  const applyFilters = () => {
    let filtered = [...shows];

    const normalizedSearch = showSearch.trim().toLowerCase();
    if (normalizedSearch) {
      filtered = filtered.filter((show) => {
        const castNames = (show.CastMembers || []).map((m) => {
          const first = (m as any).first_name || m.FirstName || '';
          const last = (m as any).last_name || m.LastName || '';
          return `${first} ${last}`.trim() || m.FullName || '';
        });
        const searchableFields = [
          show.ShowTypeName,
          show.Venue,
          show.DirectorName,
          show.Status,
          show.ShowDate,
          show.Notes,
          ...castNames,
        ];
        return searchableFields.some((field) =>
          String(field ?? '').toLowerCase().includes(normalizedSearch),
        );
      });
    }

    // Apply status filter
    if (filter !== 'all') {
      const statusMap: Record<FilterType, string> = {
        'all': '',
        'next-up': 'Next Up',
        'upcoming': 'Upcoming',
        'completed': 'Completed'
      };
      filtered = filtered.filter(s => getComputedStatus(s) === statusMap[filter]);
    }

    if (categoryFilter !== 'all') {
      filtered = filtered.filter(s => getProgramCategory(s) === categoryFilter);
    }

    // Apply director filter
    if (directorFilter !== 'all') {
      if (directorFilter === 'unassigned') {
        filtered = filtered.filter(s => !s.DirectorName || s.DirectorName.trim() === '' || s.DirectorName.toLowerCase() === 'unassigned');
      } else {
        filtered = filtered.filter(s => s.DirectorName === directorFilter);
      }
    }

    // Apply cast member filter (by personnel ID or full name match)
    if (castMemberFilter !== 'all') {
      const targetCastId = Number(castMemberFilter);
      filtered = filtered.filter(s => {
        if (!s.CastMembers || s.CastMembers.length === 0) return false;
        return s.CastMembers.some(member => {
          const mId = (member as any).personnel_id || member.PersonnelID;
          if (Number.isFinite(targetCastId) && targetCastId > 0 && mId === targetCastId) {
            return true;
          }
          const mFirst = (member as any).first_name || member.FirstName || '';
          const mLast = (member as any).last_name || member.LastName || '';
          const mFullName = `${mFirst} ${mLast}`.trim() || member.FullName || '';
          return mFullName.toLowerCase() === castMemberFilter.toLowerCase();
        });
      });
    }

    setFilteredShows(filtered);
  };

  const getFilterCount = (filterType: FilterType): number => {
    if (filterType === 'all') return shows.length;
    const statusMap: Record<FilterType, string> = {
      'all': '',
      'next-up': 'Next Up',
      'upcoming': 'Upcoming',
      'completed': 'Completed'
    };
    return shows.filter(s => getComputedStatus(s) === statusMap[filterType]).length;
  };

  const getCategoryFilterCount = (target: CategoryFilterType): number => {
    if (target === 'all') return shows.length;
    return shows.filter(s => getProgramCategory(s) === target).length;
  };

  const loadJtfWorkflow = async () => {
    setJtfWorkflowLoading(true);
    try {
      const [requestsResponse, openDatesResponse] = await Promise.all([
        supabaseService.getJtfPresentsRequests(),
        supabaseService.getJtfPresentsOpenDates(),
      ]);

      if (requestsResponse.success && requestsResponse.data) {
        setJtfRequests(requestsResponse.data);
      } else {
        setJtfRequests([]);
      }

      if (openDatesResponse.success && openDatesResponse.data) {
        setJtfOpenDates(openDatesResponse.data);
      } else {
        setJtfOpenDates([]);
      }
    } catch (error) {
      console.error('Error loading JTF Presents workflow:', error);
      setMessage({ type: 'error', text: 'Error loading JTF Presents workflow' });
    } finally {
      setJtfWorkflowLoading(false);
    }
  };

  const handleApproveJtfRequest = async (requestId: string) => {
    setJtfWorkflowSaving(true);
    try {
      const response = await supabaseService.approveJtfPresentsRequest(requestId);
      if (!response.success) {
        throw new Error(response.error || 'Unable to approve request');
      }

      setMessage({ type: 'success', text: 'JTF Presents request approved and converted into a show.' });
      await Promise.all([loadShows(), loadJtfWorkflow()]);
    } catch (error) {
      console.error('Error approving JTF Presents request:', error);
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to approve request' });
    } finally {
      setJtfWorkflowSaving(false);
    }
  };

  const handleRejectJtfRequest = async (requestId: string) => {
    const rejectionNote = window.prompt('Optional rejection note');
    setJtfWorkflowSaving(true);
    try {
      const response = await supabaseService.rejectJtfPresentsRequest(requestId, null, rejectionNote || undefined);
      if (!response.success) {
        throw new Error(response.error || 'Unable to reject request');
      }

      setMessage({ type: 'success', text: 'JTF Presents request rejected.' });
      await loadJtfWorkflow();
    } catch (error) {
      console.error('Error rejecting JTF Presents request:', error);
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to reject request' });
    } finally {
      setJtfWorkflowSaving(false);
    }
  };

  const handleSaveJtfSlot = async (slotDate: string, isOpen: boolean, note?: string | null) => {
    setJtfWorkflowSaving(true);
    try {
      const response = await supabaseService.upsertJtfPresentsOpenDate(slotDate, isOpen, note || null, null);
      if (!response.success) {
        throw new Error(response.error || 'Unable to save slot');
      }

      setMessage({ type: 'success', text: `JTF Presents slot ${isOpen ? 'opened' : 'closed'} for ${slotDate}.` });
      setJtfSlotDate('');
      setJtfSlotNote('');
      await loadJtfWorkflow();
    } catch (error) {
      console.error('Error saving JTF Presents slot:', error);
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Unable to save slot' });
    } finally {
      setJtfWorkflowSaving(false);
    }
  };

  // Derive unique directors and cast members across all loaded shows
  const availableDirectors = React.useMemo(() => {
    const directorMap = new Map<string, number>(); // name -> count
    shows.forEach((s) => {
      const name = (s.DirectorName || '').trim();
      if (name && name.toLowerCase() !== 'unassigned') {
        directorMap.set(name, (directorMap.get(name) || 0) + 1);
      }
    });
    return Array.from(directorMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [shows]);

  const availableCastMembers = React.useMemo(() => {
    const castMap = new Map<string, { id: number; name: string; count: number }>();
    shows.forEach((s) => {
      (s.CastMembers || []).forEach((m) => {
        const id = Number((m as any).personnel_id || m.PersonnelID);
        const first = (m as any).first_name || m.FirstName || '';
        const last = (m as any).last_name || m.LastName || '';
        const name = `${first} ${last}`.trim() || m.FullName || '';
        if (!name) return;

        const key = id && id > 0 ? String(id) : name.toLowerCase();
        const existing = castMap.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          castMap.set(key, { id: id || 0, name, count: 1 });
        }
      });
    });
    return Array.from(castMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [shows]);

  const handleFilterDirectorFromCard = (directorName: string) => {
    setDirectorFilter(directorName);
    setShowPastShows(true);
    setVisibleShowCount('all');
  };

  const handleFilterCastMemberFromCard = (personnelId: number, fullName: string) => {
    setCastMemberFilter(personnelId > 0 ? String(personnelId) : fullName);
    setShowPastShows(true);
    setVisibleShowCount('all');
  };

  const handleViewCrewMemberFromCard = (fullName: string) => {
    onNavigate?.('crew', { crewSearch: fullName });
  };

  const handleSelectGameFromCard = (gameId: number, gameName: string) => {
    onNavigate?.('games', { gameId, gameSearch: gameName });
  };

  const activeCastMemberInfo = React.useMemo(() => {
    if (castMemberFilter === 'all') return null;
    return availableCastMembers.find(
      (c) => (c.id > 0 && String(c.id) === castMemberFilter) || c.name.toLowerCase() === castMemberFilter.toLowerCase()
    ) || null;
  }, [availableCastMembers, castMemberFilter]);

  const sortByMostRecent = (items: ShowWithDetails[]) => [...items].sort((a, b) => {
    const aDate = new Date(String(a.ShowDate || '').slice(0, 10)).getTime();
    const bDate = new Date(String(b.ShowDate || '').slice(0, 10)).getTime();
    if (Number.isNaN(aDate) && Number.isNaN(bDate)) return 0;
    if (Number.isNaN(aDate)) return 1;
    if (Number.isNaN(bDate)) return -1;
    return bDate - aDate;
  });

  const visibleLimit = visibleShowCount === 'all' ? Number.MAX_SAFE_INTEGER : visibleShowCount;
  const effectiveLimit = showPastShows ? Number.MAX_SAFE_INTEGER : visibleLimit;
  const filteredJtfShows = sortByMostRecent(filteredShows.filter(show => getProgramCategory(show) === 'jtf_presents')).slice(0, effectiveLimit);
  const filteredStudentShows = sortByMostRecent(filteredShows.filter(show => getProgramCategory(show) === 'student_show')).slice(0, effectiveLimit);
  const filteredStandardShows = sortByMostRecent(filteredShows.filter(show => getProgramCategory(show) === 'standard')).slice(0, effectiveLimit);
  const displayedCategoryShows = sortByMostRecent(filteredShows).slice(0, effectiveLimit);

  const handleManageCast = (show: ShowWithDetails) => {
    setSelectedShow(show);
    setShowManagementOpen(true);
  };

  const handleAddShow = () => {
    setSelectedShow(null);
    setShowEditorOpen(true);
  };

  if (isLoading) {
    return <Loader text="Loading shows..." />;
  }

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap justify-between items-center gap-2 mb-4 sm:mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Shows</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onNavigate?.('cast')}
            className="px-3 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
          >
            Go to Cast Management
          </button>
          <button
            onClick={() => onNavigate?.('crew')}
            className="px-3 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
          >
            View Crew Assignments
          </button>
          <button
            onClick={() => onNavigate?.('bartenders')}
            className="px-3 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
          >
            View Bartenders
          </button>
          <button
            onClick={handleAddShow}
            className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
          >
            Add New Show
          </button>
        </div>
      </div>

      {message && (
        <div className="mb-4">
          <Message
            type={message.type}
            message={message.text}
            onClose={() => setMessage(null)}
          />
        </div>
      )}

      {/* Program Section Switcher */}
      <div className="mb-6 bg-white rounded-xl border border-slate-200 p-1.5 shadow-sm inline-flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setCategoryFilter('standard')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 ${
            categoryFilter === 'standard'
              ? 'bg-primary-600 text-white shadow-sm'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span>🎬</span>
          <span>Regular Shows ({getCategoryFilterCount('standard')})</span>
        </button>
        <button
          type="button"
          onClick={() => setCategoryFilter('jtf_presents')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 ${
            categoryFilter === 'jtf_presents'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span>✨</span>
          <span>JTF Presents ({getCategoryFilterCount('jtf_presents')})</span>
          {jtfRequests.length > 0 && (
            <span className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold ${
              categoryFilter === 'jtf_presents' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
            }`}>
              {jtfRequests.length} pending
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setCategoryFilter('student_show')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 ${
            categoryFilter === 'student_show'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span>🎓</span>
          <span>Student Shows ({getCategoryFilterCount('student_show')})</span>
        </button>
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
            categoryFilter === 'all'
              ? 'bg-slate-800 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          All ({getCategoryFilterCount('all')})
        </button>
      </div>

      {categoryFilter === 'student_show' && (
        <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-emerald-950">🎓 Student Showcases</h2>
            <p className="text-sm text-emerald-800">
              Linked to class offerings so instructors can roster enrolled students and crew (House &amp; Tech) can still staff the show. Company cast signups stay off.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddShow}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors shrink-0"
          >
            + Add Student Show
          </button>
        </div>
      )}

      {categoryFilter === 'jtf_presents' && (
      <section className="mb-6 rounded-xl border border-indigo-200 bg-indigo-50 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-2 mb-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">JTF Presents Workflow</h2>
            <p className="text-sm text-gray-600">Review cast requests and manage the Friday slots they can request from.</p>
          </div>
          <span className="text-sm font-medium text-indigo-700">
            {jtfWorkflowLoading ? 'Loading...' : `${jtfRequests.length} requests / ${jtfOpenDates.length} slots`}
          </span>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="rounded-lg border border-white/70 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="font-semibold text-gray-900">Pending Requests</h3>
              <span className="text-xs font-medium text-gray-500">Cast-submitted proposals</span>
            </div>
            {jtfWorkflowLoading ? (
              <div className="text-sm text-gray-500">Loading requests...</div>
            ) : jtfRequests.length === 0 ? (
              <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-4 text-sm text-gray-500">
                No pending JTF Presents requests.
              </div>
            ) : (
              <div className="space-y-3 max-h-[28rem] overflow-auto pr-1">
                {jtfRequests.map((request) => (
                  <article key={request.RequestID} className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                      <div>
                        <h4 className="font-semibold text-gray-900">{request.RequestedShowName}</h4>
                        <p className="text-xs text-gray-500">Requested for {request.RequestedShowDate}</p>
                      </div>
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
                        {request.RequestStatus}
                      </span>
                    </div>
                    <p className="text-sm text-gray-700 whitespace-pre-wrap">{request.RequestedShowDetails}</p>
                    {request.RequestedPerformers && <p className="mt-2 text-xs text-gray-600">Performers: {request.RequestedPerformers}</p>}
                    {request.RequestedTech && <p className="text-xs text-gray-600">Tech: {request.RequestedTech}</p>}
                    {request.RequestedCrewNotes && <p className="text-xs text-gray-600">Crew: {request.RequestedCrewNotes}</p>}
                    <p className="mt-2 text-xs text-gray-500">Submitted {new Date(request.CreatedAt).toLocaleString()}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleApproveJtfRequest(request.RequestID)}
                        disabled={jtfWorkflowSaving}
                        className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm hover:bg-emerald-700 disabled:opacity-60"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRejectJtfRequest(request.RequestID)}
                        disabled={jtfWorkflowSaving}
                        className="px-3 py-2 rounded-lg bg-white text-sm text-gray-700 border border-gray-300 hover:bg-gray-50 disabled:opacity-60"
                      >
                        Reject
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-white/70 bg-white p-4 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-gray-900">Friday Slots</h3>
              <span className="text-xs font-medium text-gray-500">Open dates available to request</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="sm:col-span-1 text-sm font-medium text-gray-700">
                Date
                <input
                  type="date"
                  value={jtfSlotDate}
                  onChange={(event) => setJtfSlotDate(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </label>
              <label className="sm:col-span-2 text-sm font-medium text-gray-700">
                Note
                <input
                  type="text"
                  value={jtfSlotNote}
                  onChange={(event) => setJtfSlotNote(event.target.value)}
                  placeholder="Optional note about the slot"
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleSaveJtfSlot(jtfSlotDate, true, jtfSlotNote)}
                disabled={jtfWorkflowSaving || !jtfSlotDate}
                className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm hover:bg-indigo-700 disabled:opacity-60"
              >
                Open Slot
              </button>
              <button
                type="button"
                onClick={() => void handleSaveJtfSlot(jtfSlotDate, false, jtfSlotNote)}
                disabled={jtfWorkflowSaving || !jtfSlotDate}
                className="px-3 py-2 rounded-lg bg-white text-sm text-gray-700 border border-gray-300 hover:bg-gray-50 disabled:opacity-60"
              >
                Close Slot
              </button>
            </div>

            <div className="space-y-2 max-h-[22rem] overflow-auto pr-1">
              {jtfWorkflowLoading ? (
                <div className="text-sm text-gray-500">Loading slots...</div>
              ) : jtfOpenDates.length === 0 ? (
                <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-4 text-sm text-gray-500">
                  No Friday slots have been configured yet.
                </div>
              ) : (
                jtfOpenDates.map((slot) => (
                  <div key={slot.SlotDate} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                    <div>
                      <p className="font-medium text-gray-900">{slot.SlotDate}</p>
                      <p className="text-xs text-gray-500">{slot.Note || 'No note added'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${slot.IsOpen ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-200 text-gray-700'}`}>
                        {slot.IsOpen ? 'Open' : 'Closed'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleSaveJtfSlot(slot.SlotDate, !slot.IsOpen, slot.Note)}
                        disabled={jtfWorkflowSaving}
                        className="px-3 py-1.5 rounded-lg border border-gray-300 text-xs text-gray-700 hover:bg-white disabled:opacity-60"
                      >
                        {slot.IsOpen ? 'Close' : 'Reopen'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </section>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-[220px] flex-1">
          <label className="mb-1 block text-sm font-medium text-gray-700">Search shows</label>
          <input
            type="search"
            value={showSearch}
            onChange={(event) => setShowSearch(event.target.value)}
            placeholder="Search by name, venue, date, director, or cast"
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="min-w-[180px]">
          <label className="mb-1 block text-sm font-medium text-gray-700">Filter by Director</label>
          <select
            value={directorFilter}
            onChange={(event) => setDirectorFilter(event.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Directors ({shows.length})</option>
            <option value="unassigned">Unassigned Director</option>
            {availableDirectors.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name} ({d.count} show{d.count === 1 ? '' : 's'})
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[200px]">
          <label className="mb-1 block text-sm font-medium text-gray-700">Filter by Cast Member</label>
          <select
            value={castMemberFilter}
            onChange={(event) => setCastMemberFilter(event.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Cast Members</option>
            {availableCastMembers.map((c) => (
              <option key={c.id || c.name} value={c.id > 0 ? String(c.id) : c.name}>
                {c.name} ({c.count} show{c.count === 1 ? '' : 's'})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Recent view</label>
            <select
              value={String(visibleShowCount)}
              onChange={(event) => setVisibleShowCount(event.target.value === 'all' ? 'all' : Number(event.target.value))}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700"
            >
              <option value="4">4 shows</option>
              <option value="6">6 shows</option>
              <option value="8">8 shows</option>
              <option value="12">12 shows</option>
              <option value="all">All shows</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => setShowPastShows((current) => !current)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 h-[38px] mt-auto"
          >
            {showPastShows ? 'Hide older shows' : 'Show older shows'}
          </button>
          {(directorFilter !== 'all' || castMemberFilter !== 'all' || showSearch !== '') && (
            <button
              type="button"
              onClick={() => {
                setDirectorFilter('all');
                setCastMemberFilter('all');
                setShowSearch('');
              }}
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 hover:bg-red-100 h-[38px] mt-auto"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="mb-4 sm:mb-6 space-y-4">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setFilter('all')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              filter === 'all'
                ? 'bg-primary-600 text-white'
                : 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50'
            }`}
          >
            All Shows ({getFilterCount('all')})
          </button>
          <button
            onClick={() => setFilter('next-up')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              filter === 'next-up'
                ? 'bg-yellow-500 text-white'
                : 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50'
            }`}
          >
            Next Up ({getFilterCount('next-up')})
          </button>
          <button
            onClick={() => setFilter('upcoming')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              filter === 'upcoming'
                ? 'bg-green-600 text-white'
                : 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50'
            }`}
          >
            Upcoming ({getFilterCount('upcoming')})
          </button>
          <button
            onClick={() => setFilter('completed')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              filter === 'completed'
                ? 'bg-gray-600 text-white'
                : 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50'
            }`}
          >
            Completed ({getFilterCount('completed')})
          </button>
        </div>
      </div>

      {/* Active Relationship Context Banner when filtering by Director or Cast Member */}
      {(directorFilter !== 'all' || castMemberFilter !== 'all') && (
        <div className="mb-5 rounded-xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-white to-purple-50 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-700 bg-indigo-100 px-2.5 py-0.5 rounded-full">
                Active Relationship View
              </span>
              {directorFilter !== 'all' && (
                <span className="text-sm font-semibold text-gray-900">
                  🎬 Director: <span className="text-indigo-700">{directorFilter}</span>
                </span>
              )}
              {activeCastMemberInfo && (
                <span className="text-sm font-semibold text-gray-900">
                  🎭 Cast Member: <span className="text-purple-700">{activeCastMemberInfo.name}</span> ({activeCastMemberInfo.count} total shows)
                </span>
              )}
            </div>
            <p className="text-xs text-gray-600">
              Showing <span className="font-semibold text-gray-900">{filteredShows.length}</span> matching show{filteredShows.length === 1 ? '' : 's'}. Click any cast, director, crew, or game pill on a show card to pivot relationships.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeCastMemberInfo && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onNavigate?.('cast', {
                      castPersonnelId: activeCastMemberInfo.id,
                      castSearch: activeCastMemberInfo.name,
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-semibold hover:bg-purple-700 transition-colors"
                >
                  Open in Cast Directory →
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onNavigate?.('crew', {
                      crewSearch: activeCastMemberInfo.name,
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-teal-300 bg-teal-50 text-teal-800 text-xs font-semibold hover:bg-teal-100 transition-colors"
                >
                  View Crew Duties →
                </button>
              </>
            )}
            {directorFilter !== 'all' && directorFilter !== 'unassigned' && (
              <button
                type="button"
                onClick={() => onNavigate?.('director-management')}
                className="px-3 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 text-indigo-800 text-xs font-semibold hover:bg-indigo-100 transition-colors"
              >
                Director Management →
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate?.('business-metrics', { metricsTab: 'stage_analytics' })}
              className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-700 text-xs font-semibold hover:bg-gray-50 transition-colors"
            >
              Stage & Chemistry Analytics →
            </button>
          </div>
        </div>
      )}

      {categoryFilter === 'all' ? (
        <div className="space-y-8">
          <section>
            <div className="mb-3 flex items-end justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">JTF Presents</h2>
                <p className="text-sm text-gray-500">Dedicated shows with attendance estimates and notes-first planning.</p>
              </div>
              <span className="text-sm font-medium text-indigo-700">{filteredJtfShows.length} show{filteredJtfShows.length === 1 ? '' : 's'}</span>
            </div>
            {filteredJtfShows.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
                {filteredJtfShows.map((show) => (
                  <ShowCard
                    key={show.ShowID}
                    show={show}
                    onManageCast={() => handleManageCast(show)}
                    onFilterDirector={handleFilterDirectorFromCard}
                    onFilterCastMember={handleFilterCastMemberFromCard}
                    onViewCrewMember={handleViewCrewMemberFromCard}
                    onSelectGame={handleSelectGameFromCard}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-gray-300 bg-white p-6 text-sm text-gray-500">
                No JTF Presents shows found.
              </div>
            )}
          </section>

          <section>
            <div className="mb-3 flex items-end justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Student Shows</h2>
                <p className="text-sm text-gray-500">Class graduation &amp; showcase performances staffed with House &amp; Tech crew.</p>
              </div>
              <span className="text-sm font-medium text-emerald-700">{filteredStudentShows.length} show{filteredStudentShows.length === 1 ? '' : 's'}</span>
            </div>
            {filteredStudentShows.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
                {filteredStudentShows.map((show) => (
                  <ShowCard
                    key={show.ShowID}
                    show={show}
                    onManageCast={() => handleManageCast(show)}
                    onFilterDirector={handleFilterDirectorFromCard}
                    onFilterCastMember={handleFilterCastMemberFromCard}
                    onViewCrewMember={handleViewCrewMemberFromCard}
                    onSelectGame={handleSelectGameFromCard}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-gray-300 bg-white p-6 text-sm text-gray-500">
                No student shows found.
              </div>
            )}
          </section>

          <section>
            <div className="mb-3 flex items-end justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Regular Shows</h2>
                <p className="text-sm text-gray-500">All remaining production and recurring show entries.</p>
              </div>
              <span className="text-sm font-medium text-gray-700">{filteredStandardShows.length} show{filteredStandardShows.length === 1 ? '' : 's'}</span>
            </div>
            {filteredStandardShows.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
                {filteredStandardShows.map((show) => (
                  <ShowCard
                    key={show.ShowID}
                    show={show}
                    onManageCast={() => handleManageCast(show)}
                    onFilterDirector={handleFilterDirectorFromCard}
                    onFilterCastMember={handleFilterCastMemberFromCard}
                    onViewCrewMember={handleViewCrewMemberFromCard}
                    onSelectGame={handleSelectGameFromCard}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-gray-300 bg-white p-6 text-sm text-gray-500">
                No standard shows found.
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
          {displayedCategoryShows.map((show) => (
            <ShowCard
              key={show.ShowID}
              show={show}
              onManageCast={() => handleManageCast(show)}
              onFilterDirector={handleFilterDirectorFromCard}
              onFilterCastMember={handleFilterCastMemberFromCard}
              onViewCrewMember={handleViewCrewMemberFromCard}
              onSelectGame={handleSelectGameFromCard}
            />
          ))}
        </div>
      )}

      <ShowEditModal
        isOpen={showEditorOpen}
        show={selectedShow}
        defaultCategory={categoryFilter === 'jtf_presents' || categoryFilter === 'student_show' ? categoryFilter : 'standard'}
        onClose={() => setShowEditorOpen(false)}
        onSaved={() => {
          setShowEditorOpen(false);
          loadShows();
        }}
      />

      {selectedShow && (
        <ShowManagementModal
          isOpen={showManagementOpen}
          show={selectedShow}
          onClose={() => setShowManagementOpen(false)}
          onSaved={() => {
            void loadShows();
          }}
        />
      )}
    </div>
  );
};
