import React, { useState, useEffect, useMemo } from 'react';
import {
  plannerService,
  PlanningSeason,
  PlanningItem,
  ClassInstructorAvailability,
  ConflictCheckResult,
} from '../services/plannerService';
import { crmService, ClassDemandSummary } from '../services/crmService';
import { supabaseService } from '../services/supabaseService';
import { Personnel, SpecialGuest, ClassLevels, ShowTypes } from '../types';
import { Loader } from '../components/common/Loader';
import { Message } from '../components/common/Message';

const DAYS_OF_WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export const SeasonPlanner: React.FC = () => {
  const [seasons, setSeasons] = useState<PlanningSeason[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<PlanningSeason | null>(null);
  const [items, setItems] = useState<PlanningItem[]>([]);
  const [instructorsAvail, setInstructorsAvail] = useState<ClassInstructorAvailability[]>([]);
  const [personnelList, setPersonnelList] = useState<Personnel[]>([]);
  const [specialGuests, setSpecialGuests] = useState<SpecialGuest[]>([]);
  const [rooms, setRooms] = useState<Array<{ RoomID: number; RoomName: string }>>([]);
  const [classLevels, setClassLevels] = useState<ClassLevels[]>([]);
  const [showTypes, setShowTypes] = useState<ShowTypes[]>([]);
  const [classDemand, setClassDemand] = useState<ClassDemandSummary[]>([]);
  const [showDemandPanel, setShowDemandPanel] = useState<boolean>(true);

  const [isLoading, setIsLoading] = useState(true);
  const [isSavingItem, setIsSavingItem] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Tabs & Views
  const [viewMode, setViewMode] = useState<'grid' | 'table' | 'faculty'>('grid');
  const [filterType, setFilterType] = useState<'all' | 'class' | 'show' | 'workshop'>('all');
  const [selectedMobileDay, setSelectedMobileDay] = useState<string>('Monday');
  const [isNewSeasonModalOpen, setIsNewSeasonModalOpen] = useState(false);
  const [newSeasonForm, setNewSeasonForm] = useState({
    season_name: '',
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    notes: '',
  });

  // Edit / Add Item Modal
  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Partial<PlanningItem> | null>(null);
  const [itemConflictAlerts, setItemConflictAlerts] = useState<ConflictCheckResult | null>(null);

  useEffect(() => {
    loadInitialData();
  }, []);

  const loadInitialData = async () => {
    setIsLoading(true);
    setMessage(null);
    try {
      const [seasonList, teachersRes, guestsRes, availList, levelsRes, showTypesRes, demandList] = await Promise.all([
        plannerService.getSeasons(),
        supabaseService.getAllTeachers(),
        supabaseService.getAllSpecialGuests(),
        plannerService.getInstructorAvailability(),
        supabaseService.getAllClassLevels(),
        supabaseService.getAllShowTypes(),
        crmService.getClassDemandSummary(),
      ]);

      setSeasons(seasonList);
      setClassDemand(demandList);
      if (teachersRes.success && teachersRes.data) {
        setPersonnelList(teachersRes.data as any);
      }
      if (guestsRes.success && guestsRes.data) {
        setSpecialGuests(guestsRes.data);
      }
      setInstructorsAvail(availList);

      if (levelsRes.success && levelsRes.data) {
        setClassLevels(levelsRes.data);
      }
      if (showTypesRes.success && showTypesRes.data) {
        setShowTypes(showTypesRes.data);
      }

      // Default rooms
      setRooms([
        { RoomID: 1, RoomName: 'Main Stage' },
        { RoomID: 2, RoomName: 'Second Stage' },
        { RoomID: 3, RoomName: 'Classroom A' },
        { RoomID: 4, RoomName: 'Green Room' },
      ]);

      // Select active or first season
      if (seasonList.length > 0) {
        const active = seasonList.find(s => s.status === 'draft' || s.status === 'review') || seasonList[0];
        setSelectedSeason(active);
        await loadSeasonItems(active.season_id);
      }
    } catch {
      setMessage({ type: 'error', text: 'Error loading season planner data.' });
    } finally {
      setIsLoading(false);
    }
  };

  const loadSeasonItems = async (seasonId: string) => {
    const list = await plannerService.getItemsBySeason(seasonId);
    setItems(list);
  };

  const handleSelectSeason = async (season: PlanningSeason) => {
    setSelectedSeason(season);
    setIsLoading(true);
    await loadSeasonItems(season.season_id);
    setIsLoading(false);
  };

  const handleCreateSeason = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSeasonForm.season_name.trim()) return;

    setIsLoading(true);
    const created = await plannerService.createSeason({
      season_name: newSeasonForm.season_name.trim(),
      start_date: newSeasonForm.start_date,
      end_date: newSeasonForm.end_date,
      status: 'draft',
      notes: newSeasonForm.notes,
    });

    if (created) {
      setSeasons([created, ...seasons]);
      setSelectedSeason(created);
      setItems([]);
      setIsNewSeasonModalOpen(false);
      setMessage({ type: 'success', text: `Created new planning season "${created.season_name}".` });
    } else {
      setMessage({ type: 'error', text: 'Failed to create planning season.' });
    }
    setIsLoading(false);
  };

  const handleDeleteSeason = async () => {
    if (!selectedSeason) return;
    const confirmPrompt = window.confirm(
      `Are you sure you want to permanently delete the planning season "${selectedSeason.season_name}"?\n\nThis will remove all associated draft items and cannot be undone.`
    );
    if (!confirmPrompt) return;

    setIsLoading(true);
    const success = await plannerService.deleteSeason(selectedSeason.season_id);
    if (success) {
      const remaining = seasons.filter(s => s.season_id !== selectedSeason.season_id);
      setSeasons(remaining);
      if (remaining.length > 0) {
        setSelectedSeason(remaining[0]);
        await loadSeasonItems(remaining[0].season_id);
      } else {
        setSelectedSeason(null);
        setItems([]);
      }
      setMessage({ type: 'success', text: `Planning session "${selectedSeason.season_name}" deleted.` });
    } else {
      setMessage({ type: 'error', text: 'Failed to delete planning session.' });
    }
    setIsLoading(false);
  };

  // Open item modal for Add or Edit
  const handleOpenItemModal = (item?: PlanningItem, presetDay?: string) => {
    if (item) {
      setEditingItem({ ...item });
    } else {
      const defaultLevel = classLevels[0]?.LevelName || 'Level 1 (Fundamentals)';
      const startDate = selectedSeason?.start_date || new Date().toISOString().slice(0, 10);
      setEditingItem({
        season_id: selectedSeason?.season_id,
        item_type: 'class',
        title: defaultLevel,
        subtitle_or_level: defaultLevel,
        start_date: startDate,
        end_date: selectedSeason?.end_date || startDate,
        start_time: '19:30:00',
        end_time: '22:00:00',
        day_of_week: presetDay || 'Tuesday',
        room_id: 1,
        venue_name: 'Main Stage',
        capacity: 16,
        ticket_or_tuition_rate: 225,
        is_public_ticketed: true,
        validation_status: 'clean',
      });
    }
    setItemConflictAlerts(null);
    setIsItemModalOpen(true);
  };

  // Validate item before save
  const handleRunValidation = async () => {
    if (!editingItem) return;
    const result = await plannerService.validateDraftItem(editingItem, items, instructorsAvail);
    setItemConflictAlerts(result);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !selectedSeason) return;

    setIsSavingItem(true);
    // Auto-validate
    const conflictRes = await plannerService.validateDraftItem(editingItem, items, instructorsAvail);

    const payload: Partial<PlanningItem> = {
      ...editingItem,
      season_id: selectedSeason.season_id,
      validation_status: conflictRes.severity,
      conflict_details: conflictRes.messages.length > 0 ? { messages: conflictRes.messages } : null,
    };

    const saved = await plannerService.savePlanningItem(payload);
    if (saved) {
      await loadSeasonItems(selectedSeason.season_id);
      setIsItemModalOpen(false);
      setEditingItem(null);
      setMessage({
        type: 'success',
        text: conflictRes.hasConflict
          ? `Saved with warnings: ${conflictRes.messages.join('; ')}`
          : `Item "${saved.title}" saved cleanly to draft plan.`,
      });
    } else {
      setMessage({ type: 'error', text: 'Error saving planning item.' });
    }
    setIsSavingItem(false);
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!confirm('Are you sure you want to remove this item from the draft plan?')) return;
    const ok = await plannerService.deletePlanningItem(itemId);
    if (ok && selectedSeason) {
      await loadSeasonItems(selectedSeason.season_id);
      setMessage({ type: 'success', text: 'Draft item removed.' });
    }
  };

  // Batch Accept & Publish to Live
  const handlePublishSeason = async () => {
    if (!selectedSeason) return;
    if (!confirm(`Are you ready to accept and publish "${selectedSeason.season_name}"? This will create live Shows, Classes, and Workshops across the system.`)) return;

    setIsPublishing(true);
    setMessage(null);
    const result = await plannerService.publishSeason(selectedSeason.season_id);
    if (result.success) {
      setMessage({
        type: 'success',
        text: `Successfully published ${result.publishedCount} items to live production tables! Shows and Classes are now active across all portals.`,
      });
      await loadInitialData();
    } else {
      setMessage({
        type: 'error',
        text: `Published ${result.publishedCount} items with some errors: ${result.errors.join(', ')}`,
      });
    }
    setIsPublishing(false);
  };

  // Filtered Items
  const filteredItems = useMemo(() => {
    if (filterType === 'all') return items;
    return items.filter(i => i.item_type === filterType);
  }, [items, filterType]);

  const conflictsCount = items.filter(i => i.validation_status === 'conflict').length;
  const warningsCount = items.filter(i => i.validation_status === 'warning').length;

  if (isLoading) {
    return <Loader text="Loading Season & Curriculum Planner..." />;
  }

  return (
    <div className="p-4 sm:p-6 w-full max-w-[1700px] mx-auto space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-2xl">🗓️</span>
            <h1 className="text-2xl font-bold text-gray-900">Season & Curriculum Planner</h1>
            <span className="text-xs bg-indigo-100 text-indigo-800 font-semibold px-2.5 py-0.5 rounded-full">
              Staging Sandbox
            </span>
          </div>
          <p className="mt-1 text-sm text-gray-600">
            Draft, organize, and timeline conservatory classes, shows, and workshops with automated collision detection before committing to live production.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsNewSeasonModalOpen(true)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition-colors shadow-2xs"
          >
            + New Season
          </button>
          <button
            onClick={handlePublishSeason}
            disabled={isPublishing || !selectedSeason || items.length === 0 || conflictsCount > 0}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40 transition-colors shadow-sm flex items-center gap-1.5"
            title={conflictsCount > 0 ? 'Resolve room or personnel conflicts before publishing' : 'Publish all draft items to live tables'}
          >
            <span>🚀</span>
            <span>{isPublishing ? 'Publishing...' : 'Accept & Publish Season'}</span>
          </button>
        </div>
      </div>

      {message && (
        <Message
          type={message.type}
          message={message.text}
          onClose={() => setMessage(null)}
        />
      )}

      {/* Season Selector Bar */}
      <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">
            Active Planning Session:
          </label>
          <select
            value={selectedSeason?.season_id || ''}
            onChange={(e) => {
              const s = seasons.find(x => x.season_id === e.target.value);
              if (s) handleSelectSeason(s);
            }}
            className="text-xs font-semibold bg-gray-50 border border-gray-300 rounded-lg px-3 py-1.5 text-gray-900 focus:outline-none"
          >
            {seasons.map(s => (
              <option key={s.season_id} value={s.season_id}>
                {s.season_name} ({s.status.toUpperCase()})
              </option>
            ))}
          </select>
        </div>

        {selectedSeason && (
          <div className="flex items-center gap-3 text-xs text-gray-500">
            <span>📅 {selectedSeason.start_date} &rarr; {selectedSeason.end_date}</span>
            <span className={`px-2 py-0.5 rounded-full font-bold uppercase text-[10px] ${
              selectedSeason.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
            }`}>
              {selectedSeason.status}
            </span>
            <button
              onClick={handleDeleteSeason}
              title="Delete this entire planning session and its draft items"
              className="text-gray-400 hover:text-red-600 transition-colors px-1.5 py-0.5 rounded hover:bg-red-50 text-[11px] font-semibold border border-transparent hover:border-red-200"
            >
              🗑️ Delete Season
            </button>
          </div>
        )}
      </div>

      {/* Class Demand & Inquiries Intelligence Panel */}
      <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 rounded-xl p-4 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-lg">🎓</span>
            <div>
              <div className="text-xs font-bold text-amber-950 uppercase tracking-wider flex items-center gap-2">
                <span>Student Interest & Course Demand</span>
                <span className="bg-amber-200/70 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full">
                  CRM Live
                </span>
              </div>
              <p className="text-[11px] text-amber-800">
                Inquiries logged in CRM. Use this signal to prioritize which cohort levels to schedule for this cycle.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowDemandPanel(!showDemandPanel)}
            className="text-xs font-semibold text-amber-900 hover:text-amber-950 underline"
          >
            {showDemandPanel ? 'Hide Demand Grid ▲' : 'Show Demand Grid ▼'}
          </button>
        </div>

        {showDemandPanel && (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-2 pt-1 border-t border-amber-200/70">
            {classDemand.map((cd) => (
              <div
                key={cd.class_level_id}
                className={`p-2 rounded-lg border text-center ${
                  cd.active_inquiry_count > 0
                    ? 'bg-white border-amber-300 shadow-2xs'
                    : 'bg-white/40 border-amber-100 text-slate-400'
                }`}
              >
                <div className="text-[11px] font-bold text-slate-800">{cd.level_name}</div>
                <div className="text-sm font-black text-amber-700 mt-0.5">{cd.active_inquiry_count}</div>
                <div className="text-[10px] text-slate-500">
                  {cd.active_inquiry_count === 1 ? '1 student' : `${cd.active_inquiry_count} students`}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Overview Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-2xs">
          <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider block">
            Draft Items Queued
          </span>
          <span className="text-xl font-bold text-gray-900">{items.length}</span>
          <span className="text-[11px] text-gray-400 block mt-0.5">Classes, Shows, Workshops</span>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-2xs">
          <span className="text-[11px] font-semibold text-blue-600 uppercase tracking-wider block">
            Conservatory Classes
          </span>
          <span className="text-xl font-bold text-blue-700">
            {items.filter(i => i.item_type === 'class').length}
          </span>
          <span className="text-[11px] text-blue-400 block mt-0.5">8-week cohorts</span>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-2xs">
          <span className="text-[11px] font-semibold text-purple-600 uppercase tracking-wider block">
            Shows & Workshops
          </span>
          <span className="text-xl font-bold text-purple-700">
            {items.filter(i => i.item_type === 'show' || i.item_type === 'workshop').length}
          </span>
          <span className="text-[11px] text-purple-400 block mt-0.5">Production events</span>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl p-3 shadow-2xs">
          <span className={`text-[11px] font-semibold uppercase tracking-wider block ${
            conflictsCount > 0 ? 'text-red-600' : warningsCount > 0 ? 'text-amber-600' : 'text-emerald-600'
          }`}>
            Sanity & Conflict Check
          </span>
          <span className={`text-xl font-bold ${
            conflictsCount > 0 ? 'text-red-700' : warningsCount > 0 ? 'text-amber-700' : 'text-emerald-700'
          }`}>
            {conflictsCount > 0 ? `${conflictsCount} Conflicts` : warningsCount > 0 ? `${warningsCount} Warnings` : 'All Clean ✓'}
          </span>
          <span className="text-[11px] text-gray-400 block mt-0.5">
            {conflictsCount > 0 ? 'Blocking publication' : 'Ready for live commit'}
          </span>
        </div>
      </div>

      {/* Switchboard: Views & Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-gray-200 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          {/* View mode toggle */}
          <div className="inline-flex rounded-lg border border-gray-200 p-0.5 bg-gray-50 text-xs overflow-x-auto max-w-full">
            <button
              onClick={() => setViewMode('grid')}
              className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap transition-all ${
                viewMode === 'grid'
                  ? 'bg-white text-indigo-600 shadow-2xs font-bold'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              📅 Schedule
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap transition-all ${
                viewMode === 'table'
                  ? 'bg-white text-indigo-600 shadow-2xs font-bold'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              📋 Ledger
            </button>
            <button
              onClick={() => setViewMode('faculty')}
              className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap transition-all ${
                viewMode === 'faculty'
                  ? 'bg-white text-indigo-600 shadow-2xs font-bold'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              👩‍🏫 Faculty ({instructorsAvail.length})
            </button>
          </div>

          {/* Item type filter (for grid & table) */}
          {viewMode !== 'faculty' && (
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:pb-0 sm:pl-3 sm:border-l sm:border-gray-200">
              {(['all', 'class', 'show', 'workshop'] as const).map(type => (
                <button
                  key={type}
                  onClick={() => setFilterType(type)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md capitalize whitespace-nowrap transition-colors ${
                    filterType === type
                      ? 'bg-gray-900 text-white'
                      : 'text-gray-500 hover:bg-gray-100'
                  }`}
                >
                  {type === 'all' ? 'All' : `${type}s`}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={() => handleOpenItemModal()}
          className="px-3.5 py-1.5 text-xs font-bold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors shadow-2xs whitespace-nowrap self-start sm:self-auto"
        >
          + Add Draft Item
        </button>
      </div>

      {/* VIEW 1: WEEKLY ROOM GRID / TIMELINE */}
      {viewMode === 'grid' && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-3 sm:p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-gray-500 border-b pb-2">
            <span className="font-semibold text-gray-700">Master Weekly Stage & Room Timeline</span>
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-blue-500 inline-block"></span> Class</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-purple-500 inline-block"></span> Show</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-emerald-500 inline-block"></span> Workshop</span>
            </div>
          </div>

          {/* Mobile-Friendly Day Carousel / Pill Picker (visible on small screens) */}
          <div className="sm:hidden space-y-3">
            <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none">
              {DAYS_OF_WEEK.map(d => {
                const count = filteredItems.filter(i => {
                  if (i.day_of_week && i.day_of_week.toLowerCase() === d.toLowerCase()) return true;
                  if (i.start_date) {
                    const dt = new Date(i.start_date + 'T12:00:00Z');
                    return dt.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }).toLowerCase() === d.toLowerCase();
                  }
                  return false;
                }).length;
                const isSel = selectedMobileDay === d;

                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedMobileDay(d)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 shrink-0 ${
                      isSel
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    <span>{d.slice(0, 3)}</span>
                    {count > 0 && (
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                        isSel ? 'bg-indigo-700 text-white' : 'bg-gray-200 text-gray-700'
                      }`}>
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Focused Mobile Day Card */}
            {(() => {
              const day = selectedMobileDay;
              const dayItems = filteredItems.filter(i => {
                if (i.day_of_week && i.day_of_week.toLowerCase() === day.toLowerCase()) return true;
                if (i.start_date) {
                  const dt = new Date(i.start_date + 'T12:00:00Z');
                  return dt.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }).toLowerCase() === day.toLowerCase();
                }
                return false;
              });
              const dayTeachers = instructorsAvail.filter(a => a.day_of_week.toLowerCase() === day.toLowerCase());

              return (
                <div className="border border-gray-200 rounded-xl bg-gray-50/70 p-3 space-y-3">
                  <div className="flex items-center justify-between border-b pb-2">
                    <div>
                      <span className="font-bold text-sm text-gray-900">{day} Lineup</span>
                      <span className="block text-[11px] text-gray-500">
                        {dayTeachers.length} Faculty Available
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenItemModal(undefined, day)}
                      className="px-2.5 py-1 text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                    >
                      + Add Item
                    </button>
                  </div>

                  {dayItems.length === 0 ? (
                    <div className="py-6 text-center text-xs text-gray-400 italic">
                      No draft items scheduled for {day}. Tap "+ Add Item" above.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {dayItems
                        .sort((a, b) => a.start_time.localeCompare(b.start_time))
                        .map(item => {
                          const room = rooms.find(r => r.RoomID === item.room_id);
                          const lead = personnelList.find(p => p.PersonnelID === item.primary_personnel_id);
                          const isClass = item.item_type === 'class';
                          const isShow = item.item_type === 'show';

                          return (
                            <div
                              key={item.item_id}
                              onClick={() => handleOpenItemModal(item)}
                              className={`p-3 rounded-lg border text-left cursor-pointer transition-all shadow-2xs space-y-1.5 ${
                                isClass
                                  ? 'bg-blue-50/80 border-blue-200 text-blue-950'
                                  : isShow
                                  ? 'bg-purple-50/80 border-purple-200 text-purple-950'
                                  : 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                              } ${
                                item.validation_status === 'conflict' ? 'ring-2 ring-red-500' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between text-xs font-bold">
                                <span>{item.start_time.slice(0, 5)} – {item.end_time.slice(0, 5)}</span>
                                <span className="px-2 py-0.5 rounded text-[10px] uppercase font-bold bg-white/80 border">
                                  {room?.RoomName || 'Stage'}
                                </span>
                              </div>

                              <div className="font-bold text-sm text-gray-900">{item.title}</div>
                              {item.subtitle_or_level && (
                                <div className="text-xs text-gray-600">{item.subtitle_or_level}</div>
                              )}

                              <div className="flex items-center justify-between text-xs pt-1 border-t border-black/5">
                                <span className="font-medium text-gray-700">
                                  {lead ? `👤 ${lead.FirstName} ${lead.LastName}` : '👤 Unassigned'}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  {item.validation_status === 'conflict' && (
                                    <span className="text-red-700 font-bold">✕ Conflict</span>
                                  )}
                                  {item.validation_status === 'warning' && (
                                    <span className="text-amber-700 font-semibold">⚠️ Notice</span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteItem(item.item_id);
                                    }}
                                    title="Remove draft item"
                                    className="p-1 text-gray-400 hover:text-red-600 rounded hover:bg-red-50"
                                  >
                                    🗑️
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Desktop 7-Column Grid (hidden on mobile, visible on sm and up) */}
          <div className="hidden sm:block overflow-x-auto">
            <div className="grid grid-cols-7 gap-2 min-w-[840px]">
              {DAYS_OF_WEEK.map(day => {
                const dayItems = filteredItems.filter(i => {
                  if (i.day_of_week && i.day_of_week.toLowerCase() === day.toLowerCase()) return true;
                  if (i.start_date) {
                    const d = new Date(i.start_date + 'T12:00:00Z');
                    const dName = d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
                    return dName.toLowerCase() === day.toLowerCase();
                  }
                  return false;
                });

                const dayTeachers = instructorsAvail.filter(a => a.day_of_week.toLowerCase() === day.toLowerCase());

                return (
                  <div key={day} className="border border-gray-200 rounded-lg bg-gray-50/50 flex flex-col h-[520px] overflow-hidden">
                    {/* Day Header */}
                    <div className="p-2 border-b bg-white text-center">
                      <div className="font-bold text-xs text-gray-800">{day}</div>
                      <div className="text-[10px] text-gray-500 mt-0.5">
                        {dayTeachers.length} Faculty Available
                      </div>
                    </div>

                    {/* Day Column Events */}
                    <div className="flex-1 p-1.5 space-y-1.5 overflow-y-auto">
                      {dayItems.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-center p-2">
                          <span className="text-[11px] text-gray-400 italic">No events</span>
                        </div>
                      ) : (
                        dayItems
                          .sort((a, b) => a.start_time.localeCompare(b.start_time))
                          .map(item => {
                            const room = rooms.find(r => r.RoomID === item.room_id);
                            const lead = personnelList.find(p => p.PersonnelID === item.primary_personnel_id);
                            const isClass = item.item_type === 'class';
                            const isShow = item.item_type === 'show';

                            return (
                              <div
                                key={item.item_id}
                                onClick={() => handleOpenItemModal(item)}
                                className={`p-2 rounded-lg border text-left cursor-pointer transition-all hover:scale-[1.02] shadow-2xs ${
                                  isClass
                                    ? 'bg-blue-50/80 border-blue-200 text-blue-950'
                                    : isShow
                                    ? 'bg-purple-50/80 border-purple-200 text-purple-950'
                                    : 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                                } ${
                                  item.validation_status === 'conflict' ? 'ring-2 ring-red-500' : ''
                                }`}
                              >
                                <div className="flex items-center justify-between text-[10px] font-bold">
                                  <span>{item.start_time.slice(0, 5)} - {item.end_time.slice(0, 5)}</span>
                                  <span className={`px-1.5 py-0.2 rounded text-[9px] uppercase ${
                                    item.validation_status === 'conflict' ? 'bg-red-200 text-red-900 font-bold' : ''
                                  }`}>
                                    {room?.RoomName || 'Stage'}
                                  </span>
                                </div>

                                <div className="font-bold text-xs mt-1 truncate" title={item.title}>
                                  {item.title}
                                </div>

                                {item.subtitle_or_level && (
                                  <div className="text-[10px] opacity-80 truncate">
                                    {item.subtitle_or_level}
                                  </div>
                                )}

                                {lead && (
                                  <div className="text-[10px] mt-1 font-medium text-gray-600 truncate">
                                    👤 {lead.FirstName} {lead.LastName}
                                  </div>
                                )}

                                {item.validation_status === 'conflict' && (
                                  <div className="text-[10px] font-bold text-red-700 mt-1">
                                    ✕ Conflict
                                  </div>
                                )}

                                <div className="flex justify-end pt-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteItem(item.item_id);
                                    }}
                                    title="Remove draft item"
                                    className="text-[10px] text-gray-400 hover:text-red-600 px-1 py-0.5 rounded hover:bg-red-50"
                                  >
                                    🗑️ Remove
                                  </button>
                                </div>
                              </div>
                            );
                          })
                      )}
                    </div>

                    {/* Day Footer Add shortcut */}
                    <button
                      onClick={() => handleOpenItemModal(undefined, day)}
                      className="p-1.5 text-center text-[11px] font-semibold text-gray-500 hover:text-indigo-600 hover:bg-gray-100 border-t transition-colors"
                    >
                      + Add to {day}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: ITEMS LEDGER TABLE */}
      {viewMode === 'table' && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-2xs overflow-hidden">
          {filteredItems.length === 0 ? (
            <div className="p-12 text-center text-gray-500 space-y-2">
              <p className="font-semibold text-gray-700">No planning items in this season yet.</p>
              <p className="text-xs">Click "+ Add Draft Item" to start scheduling classes, shows, or workshops.</p>
            </div>
          ) : (
            <>
              {/* Mobile Card List for Ledger (sm:hidden) */}
              <div className="sm:hidden divide-y divide-gray-100 p-2 space-y-2">
                {filteredItems.map(item => {
                  const leadPerson = personnelList.find(p => p.PersonnelID === item.primary_personnel_id);
                  const room = rooms.find(r => r.RoomID === item.room_id);

                  return (
                    <div
                      key={item.item_id}
                      className="p-3 bg-gray-50/70 border border-gray-200 rounded-xl space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className={`inline-flex px-2 py-0.5 rounded-full font-bold uppercase text-[10px] ${
                          item.item_type === 'class'
                            ? 'bg-blue-100 text-blue-800'
                            : item.item_type === 'show'
                            ? 'bg-purple-100 text-purple-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {item.item_type}
                        </span>

                        {item.validation_status === 'clean' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                            ✓ Clean
                          </span>
                        ) : item.validation_status === 'warning' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200" title={item.conflict_details?.messages?.join('; ')}>
                            ⚠️ Notice
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-700 bg-red-50 px-2 py-0.5 rounded-full border border-red-200" title={item.conflict_details?.messages?.join('; ')}>
                            ✕ Conflict
                          </span>
                        )}
                      </div>

                      <div>
                        <div className="font-bold text-sm text-gray-900">{item.title}</div>
                        {item.subtitle_or_level && (
                          <div className="text-xs text-gray-500">{item.subtitle_or_level}</div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs text-gray-600 bg-white p-2 rounded-lg border border-gray-100">
                        <div>
                          <span className="font-semibold text-gray-700 block text-[11px]">When:</span>
                          {item.item_type === 'class' ? (
                            <span>{item.day_of_week}s ({item.start_time.slice(0, 5)}–{item.end_time.slice(0, 5)})</span>
                          ) : (
                            <span>{item.start_date} ({item.start_time.slice(0, 5)}–{item.end_time.slice(0, 5)})</span>
                          )}
                        </div>
                        <div>
                          <span className="font-semibold text-gray-700 block text-[11px]">Where & Who:</span>
                          <span>📍 {room?.RoomName || item.venue_name || 'Stage'}</span>
                          <span className="block truncate text-gray-500">
                            {leadPerson ? `👤 ${leadPerson.FirstName} ${leadPerson.LastName}` : '👤 Unassigned'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleOpenItemModal(item)}
                          className="px-3 py-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteItem(item.item_id)}
                          className="px-3 py-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table (hidden on mobile, visible on sm and up) */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200 font-semibold text-gray-600 uppercase tracking-wider">
                      <th className="py-3 px-3">Type</th>
                      <th className="py-3 px-3">Title & Subtitle</th>
                      <th className="py-3 px-3">Date / Day</th>
                      <th className="py-3 px-3">Time & Room</th>
                      <th className="py-3 px-3">Assigned Lead</th>
                      <th className="py-3 px-3">Status / Sanity</th>
                      <th className="py-3 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredItems.map(item => {
                      const leadPerson = personnelList.find(p => p.PersonnelID === item.primary_personnel_id);
                      const room = rooms.find(r => r.RoomID === item.room_id);

                      return (
                        <tr key={item.item_id} className="hover:bg-gray-50/70 transition-colors">
                          <td className="py-3 px-3">
                            <span className={`inline-flex px-2 py-0.5 rounded-full font-bold uppercase text-[10px] ${
                              item.item_type === 'class'
                                ? 'bg-blue-100 text-blue-800'
                                : item.item_type === 'show'
                                ? 'bg-purple-100 text-purple-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}>
                              {item.item_type}
                            </span>
                          </td>

                          <td className="py-3 px-3">
                            <div className="font-bold text-gray-900">{item.title}</div>
                            {item.subtitle_or_level && (
                              <div className="text-[11px] text-gray-500">{item.subtitle_or_level}</div>
                            )}
                          </td>

                          <td className="py-3 px-3 text-gray-700">
                            {item.item_type === 'class' ? (
                              <div>
                                <span className="font-semibold">{item.day_of_week}s</span>
                                <span className="block text-[11px] text-gray-500">{item.start_date} &rarr; {item.end_date}</span>
                              </div>
                            ) : (
                              <div>{item.start_date}</div>
                            )}
                          </td>

                          <td className="py-3 px-3 text-gray-700">
                            <div>{item.start_time.slice(0, 5)} - {item.end_time.slice(0, 5)}</div>
                            <div className="text-[11px] text-gray-500 font-medium">📍 {room?.RoomName || item.venue_name || 'Main Stage'}</div>
                          </td>

                          <td className="py-3 px-3">
                            {leadPerson ? (
                              <span className="font-medium text-gray-900">
                                {leadPerson.FirstName} {leadPerson.LastName}
                              </span>
                            ) : (
                              <span className="text-gray-400 italic">Unassigned</span>
                            )}
                          </td>

                          <td className="py-3 px-3">
                            {item.validation_status === 'clean' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                                ✓ Clean
                              </span>
                            ) : item.validation_status === 'warning' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200" title={item.conflict_details?.messages?.join('; ')}>
                                ⚠️ Notice
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-700 bg-red-50 px-2 py-0.5 rounded-full border border-red-200" title={item.conflict_details?.messages?.join('; ')}>
                                ✕ Conflict
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => handleOpenItemModal(item)}
                                className="px-2 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 rounded"
                              >
                                Edit
                              </button>
                              <button
                                onClick={() => handleDeleteItem(item.item_id)}
                                className="px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 rounded"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* VIEW 3: FACULTY AVAILABILITY DASHBOARD */}
      {viewMode === 'faculty' && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
          <div>
            <h3 className="font-bold text-gray-900 text-sm">Instructor Portal Availability Submissions</h3>
            <p className="text-xs text-gray-500">
              Live preferences submitted by conservatory faculty via the Instructor Portal. Use this to staff classes without scheduling collisions or blackout surprises.
            </p>
          </div>

          {instructorsAvail.length === 0 ? (
            <div className="p-8 text-center text-gray-400 text-xs">
              No instructor availability recorded yet. Instructors can submit availability in the Instructor Portal.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from(new Set(instructorsAvail.map(a => a.personnel_id))).map(pId => {
                const teacherPerson = personnelList.find(p => p.PersonnelID === pId);
                const teacherAvails = instructorsAvail.filter(a => a.personnel_id === pId);

                return (
                  <div key={pId} className="border border-gray-200 rounded-lg p-3 bg-gray-50/50 space-y-2">
                    <div className="flex items-center justify-between border-b pb-2">
                      <div className="font-bold text-xs text-gray-900">
                        {teacherPerson ? `${teacherPerson.FirstName} ${teacherPerson.LastName}` : `Instructor #${pId}`}
                      </div>
                      <span className="text-[10px] text-gray-500">
                        Max {teacherAvails[0]?.max_classes_per_week || 2} cls/wk
                      </span>
                    </div>

                    {teacherAvails[0]?.preferred_levels && teacherAvails[0].preferred_levels.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {teacherAvails[0].preferred_levels.map((lvl, idx) => (
                          <span key={idx} className="bg-blue-50 text-blue-700 text-[10px] font-semibold px-1.5 py-0.5 rounded border border-blue-200">
                            {lvl}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1 pt-1 text-xs">
                      {teacherAvails.map(avail => (
                        <div key={avail.availability_id} className="flex items-center justify-between py-0.5 text-[11px]">
                          <span className="font-medium text-gray-700">{avail.day_of_week} ({avail.time_preference}):</span>
                          <span className={`px-1.5 py-0.2 rounded font-bold uppercase text-[9px] ${
                            avail.availability_status === 'preferred'
                              ? 'bg-emerald-100 text-emerald-800'
                              : avail.availability_status === 'available'
                              ? 'bg-blue-100 text-blue-800'
                              : avail.availability_status === 'sub_only'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-800'
                          }`}>
                            {avail.availability_status}
                          </span>
                        </div>
                      ))}
                    </div>

                    {teacherAvails.some(a => a.blackout_dates && a.blackout_dates.length > 0) && (
                      <div className="border-t pt-2 text-[10px] text-gray-600">
                        <span className="font-bold text-red-700">🌴 Blackout / Vacation:</span>{' '}
                        {teacherAvails.flatMap(a => a.blackout_dates || []).join(', ')}
                      </div>
                    )}

                    {teacherAvails[0]?.notes && (
                      <div className="text-[10px] italic text-gray-500 bg-white p-1.5 rounded border">
                        "{teacherAvails[0].notes}"
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ITEM ADD/EDIT MODAL */}
      {isItemModalOpen && editingItem && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-lg text-gray-900">
                {editingItem.item_id ? 'Edit Draft Planning Item' : 'Add Draft Item to Plan'}
              </h3>
              <button
                type="button"
                onClick={() => setIsItemModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-xl font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveItem} className="flex-1 overflow-y-auto space-y-4 pr-1">
              {/* Type Selector */}
              <div>
                <label className="text-xs font-bold text-gray-700 block mb-1">Item Type</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['class', 'show', 'workshop'] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        const nextLevel = t === 'class'
                          ? (classLevels[0]?.LevelName || 'Level 1 (Fundamentals)')
                          : t === 'show'
                          ? (showTypes[0]?.ShowTypeName || 'The Main Event')
                          : '';

                        const defaultStartTime = t === 'class' ? '19:30:00' : t === 'show' ? '21:00:00' : (editingItem.start_time || '19:00:00');
                        const defaultEndTime = t === 'class' ? '22:00:00' : t === 'show' ? '23:00:00' : (editingItem.end_time || '21:30:00');

                        setEditingItem({
                          ...editingItem,
                          item_type: t,
                          title: nextLevel || (t === 'workshop' ? (editingItem.title || '') : ''),
                          subtitle_or_level: nextLevel,
                          start_time: defaultStartTime,
                          end_time: defaultEndTime,
                          end_date: t === 'class' ? (editingItem.end_date || selectedSeason?.end_date || editingItem.start_date) : null,
                        });
                      }}
                      className={`py-2 text-xs font-bold rounded-lg capitalize border transition-all ${
                        editingItem.item_type === t
                          ? 'bg-indigo-50 border-indigo-500 text-indigo-700 shadow-2xs'
                          : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              {/* Title & Subtitle / Level */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {editingItem.item_type === 'class' ? (
                  <>
                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Class Level / Course Name
                      </label>
                      <select
                        value={editingItem.subtitle_or_level || editingItem.title || ''}
                        onChange={(e) => {
                          const lvl = e.target.value;
                          setEditingItem({
                            ...editingItem,
                            title: lvl,
                            subtitle_or_level: lvl,
                          });
                        }}
                        className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900 bg-white"
                      >
                        <option value="">-- Select Class Level --</option>
                        {classLevels.map((lvl) => (
                          <option key={lvl.ClassLevelID} value={lvl.LevelName}>
                            {lvl.LevelName} {lvl.Description ? `— ${lvl.Description}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Cohort / Custom Label (Optional)
                      </label>
                      <input
                        type="text"
                        value={editingItem.title && editingItem.title !== editingItem.subtitle_or_level ? editingItem.title : ''}
                        onChange={(e) => setEditingItem({
                          ...editingItem,
                          title: e.target.value.trim() ? e.target.value : (editingItem.subtitle_or_level || 'Class'),
                        })}
                        placeholder={editingItem.subtitle_or_level ? `Default: ${editingItem.subtitle_or_level}` : 'e.g. Cohort B, Spanish Track'}
                        className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                      />
                    </div>
                  </>
                ) : editingItem.item_type === 'show' ? (
                  <>
                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Show Type / Title
                      </label>
                      <select
                        value={editingItem.subtitle_or_level || editingItem.title || ''}
                        onChange={(e) => {
                          const stName = e.target.value;
                          setEditingItem({
                            ...editingItem,
                            title: stName,
                            subtitle_or_level: stName,
                          });
                        }}
                        className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900 bg-white"
                      >
                        <option value="">-- Select Show Type --</option>
                        {showTypes.map((st) => (
                          <option key={st.ShowTypeID} value={st.ShowTypeName}>
                            {st.ShowTypeName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Custom Show Title (Optional)
                      </label>
                      <input
                        type="text"
                        value={editingItem.title && editingItem.title !== editingItem.subtitle_or_level ? editingItem.title : ''}
                        onChange={(e) => setEditingItem({
                          ...editingItem,
                          title: e.target.value.trim() ? e.target.value : (editingItem.subtitle_or_level || 'Show'),
                        })}
                        placeholder={editingItem.subtitle_or_level ? `Default: ${editingItem.subtitle_or_level}` : 'e.g. Halloween Special, The BIG Show'}
                        className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Workshop Title
                      </label>
                      <input
                        type="text"
                        required
                        value={editingItem.title || ''}
                        onChange={(e) => setEditingItem({ ...editingItem, title: e.target.value })}
                        placeholder="e.g. Musical Improv Intensive, Harold Masterclass"
                        className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Subtitle / Focus
                      </label>
                      <input
                        type="text"
                        value={editingItem.subtitle_or_level || ''}
                        onChange={(e) => setEditingItem({ ...editingItem, subtitle_or_level: e.target.value })}
                        placeholder="e.g. Guest Instructor, Intermediate/Advanced"
                        className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Date & Recurrence */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">
                    {editingItem.item_type === 'class' ? 'Start Date' : 'Event Date'}
                  </label>
                  <input
                    type="date"
                    required
                    value={editingItem.start_date || ''}
                    onChange={(e) => {
                      const newStartDate = e.target.value;
                      // Sync Day of Week automatically based on the chosen date
                      let derivedDay = editingItem.day_of_week;
                      if (newStartDate) {
                        const d = new Date(newStartDate + 'T12:00:00Z');
                        derivedDay = d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
                      }
                      setEditingItem({
                        ...editingItem,
                        start_date: newStartDate,
                        day_of_week: derivedDay,
                        end_date: editingItem.item_type === 'class' ? (editingItem.end_date || newStartDate) : null,
                      });
                    }}
                    className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                  />
                </div>
                {editingItem.item_type === 'class' ? (
                  <div>
                    <label className="text-xs font-bold text-gray-700 block mb-1">End Date (Cohort End)</label>
                    <input
                      type="date"
                      value={editingItem.end_date || ''}
                      onChange={(e) => setEditingItem({ ...editingItem, end_date: e.target.value })}
                      className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="text-xs font-bold text-gray-400 block mb-1">End Date</label>
                    <div className="w-full text-xs border border-dashed border-gray-200 rounded-lg p-2 text-gray-400 bg-gray-50 italic">
                      Single-day event
                    </div>
                  </div>
                )}
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Day of Week</label>
                  <select
                    value={editingItem.day_of_week || 'Tuesday'}
                    onChange={(e) => setEditingItem({ ...editingItem, day_of_week: e.target.value })}
                    className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                  >
                    {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Time & Room */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Start Time</label>
                  <input
                    type="time"
                    required
                    value={editingItem.start_time?.slice(0, 5) || (editingItem.item_type === 'class' ? '19:30' : editingItem.item_type === 'show' ? '21:00' : '19:00')}
                    onChange={(e) => setEditingItem({ ...editingItem, start_time: e.target.value + (e.target.value.length === 5 ? ':00' : '') })}
                    className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">End Time</label>
                  <input
                    type="time"
                    required
                    value={editingItem.end_time?.slice(0, 5) || (editingItem.item_type === 'class' ? '22:00' : editingItem.item_type === 'show' ? '23:00' : '21:30')}
                    onChange={(e) => setEditingItem({ ...editingItem, end_time: e.target.value + (e.target.value.length === 5 ? ':00' : '') })}
                    className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Room Assignment</label>
                  <select
                    value={editingItem.room_id || 1}
                    onChange={(e) => setEditingItem({ ...editingItem, room_id: Number(e.target.value) })}
                    className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                  >
                    {rooms.map(r => (
                      <option key={r.RoomID} value={r.RoomID}>{r.RoomName}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Assigned Lead (Teacher / Director) */}
              <div>
                <label className="text-xs font-bold text-gray-700 block mb-1">
                  Assigned Lead (Instructor or Director)
                </label>
                <select
                  value={editingItem.primary_personnel_id || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, primary_personnel_id: Number(e.target.value) || null })}
                  className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                >
                  <option value="">-- Select Instructor / Director --</option>
                  {personnelList.map(p => {
                    const avail = instructorsAvail.find(a => a.personnel_id === p.PersonnelID && a.day_of_week === editingItem.day_of_week);
                    const tag = avail ? ` [${avail.availability_status.toUpperCase()}]` : '';
                    return (
                      <option key={p.PersonnelID} value={p.PersonnelID}>
                        {p.FirstName} {p.LastName}{tag}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Conflict Preview & Checker */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleRunValidation}
                  className="text-xs text-indigo-600 hover:text-indigo-800 font-semibold flex items-center gap-1"
                >
                  🔍 Run Real-Time Conflict & Blackout Check
                </button>

                {itemConflictAlerts && (
                  <div className={`mt-2 p-3 rounded-lg border text-xs ${
                    itemConflictAlerts.severity === 'conflict'
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : itemConflictAlerts.severity === 'warning'
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}>
                    {itemConflictAlerts.messages.length === 0 ? (
                      <div>✓ All timelines, rooms, and instructor preferences are completely clean!</div>
                    ) : (
                      <ul className="list-disc list-inside space-y-0.5">
                        {itemConflictAlerts.messages.map((m, idx) => (
                          <li key={idx}>{m}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="border-t pt-4 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  {editingItem.item_id && (
                    <button
                      type="button"
                      onClick={() => {
                        handleDeleteItem(editingItem.item_id!);
                        setIsItemModalOpen(false);
                      }}
                      className="w-full sm:w-auto px-3 py-2 bg-red-50 hover:bg-red-100 text-red-600 text-xs font-semibold rounded-lg border border-red-200 flex items-center justify-center gap-1"
                    >
                      🗑️ Remove Draft Item
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => setIsItemModalOpen(false)}
                    className="flex-1 sm:flex-initial px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingItem}
                    className="flex-1 sm:flex-initial px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-sm disabled:opacity-50"
                  >
                    {isSavingItem ? 'Saving...' : 'Save Draft Item'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* NEW SEASON MODAL */}
      {isNewSeasonModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="portal-modal-panel bg-white rounded-xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-lg text-gray-900">Create New Planning Season</h3>
              <button
                type="button"
                onClick={() => setIsNewSeasonModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-xl font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateSeason} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-gray-700 block mb-1">Season Name</label>
                <input
                  type="text"
                  required
                  value={newSeasonForm.season_name}
                  onChange={(e) => setNewSeasonForm({ ...newSeasonForm, season_name: e.target.value })}
                  placeholder="e.g. Spring 2027 Mainstage & Conservatory"
                  className="w-full text-xs border border-gray-300 rounded-lg p-2.5 text-gray-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Start Date</label>
                  <input
                    type="date"
                    required
                    value={newSeasonForm.start_date}
                    onChange={(e) => setNewSeasonForm({ ...newSeasonForm, start_date: e.target.value })}
                    className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">End Date</label>
                  <input
                    type="date"
                    required
                    value={newSeasonForm.end_date}
                    onChange={(e) => setNewSeasonForm({ ...newSeasonForm, end_date: e.target.value })}
                    className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-gray-700 block mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={newSeasonForm.notes}
                  onChange={(e) => setNewSeasonForm({ ...newSeasonForm, notes: e.target.value })}
                  placeholder="Goals, target student counts, dark weeks..."
                  className="w-full text-xs border border-gray-300 rounded-lg p-2 text-gray-900"
                />
              </div>

              <div className="border-t pt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewSeasonModalOpen(false)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg"
                >
                  Create Season
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
