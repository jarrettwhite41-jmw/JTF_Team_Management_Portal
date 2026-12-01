import React, { useState, useEffect } from 'react';
import { CastCard } from '../components/cast/CastCard';
import { Loader } from '../components/common/Loader';
import { Message } from '../components/common/Message';
import { CastMemberWithDetails, MasterGame, MasterGameInput, PageType, Personnel, PortalNavigationContext } from '../types';
import { supabaseService as gasService } from '../services/supabaseService';

interface CastDirectoryProps {
  canManageGames?: boolean;
  onNavigate?: (page: PageType, context?: PortalNavigationContext) => void;
  initialSearch?: string;
  initialPersonnelId?: number;
}

const createEmptyGameForm = (): MasterGameInput => ({
  GameName: '',
  Description: '',
  HowToPlay: '',
  SetupNotes: '',
  PlayerCount: '',
  Format: '',
  Category: '',
  DifficultyLevel: null,
});

export const CastDirectory: React.FC<CastDirectoryProps> = ({
  canManageGames = false,
  onNavigate,
  initialSearch,
  initialPersonnelId,
}) => {
  const [castMembers, setCastMembers] = useState<CastMemberWithDetails[]>([]);
  const [filteredCastMembers, setFilteredCastMembers] = useState<CastMemberWithDetails[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState(initialSearch || '');
  const [nameSortOrder, setNameSortOrder] = useState<'asc' | 'desc' | 'shows' | 'crew'>('asc');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [selectedCastMember, setSelectedCastMember] = useState<CastMemberWithDetails | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isGamesModalOpen, setIsGamesModalOpen] = useState(false);
  const [masterGames, setMasterGames] = useState<MasterGame[]>([]);
  const [gamesSearchTerm, setGamesSearchTerm] = useState('');
  const [selectedGameId, setSelectedGameId] = useState<number | null>(null);
  const [isGamesLoading, setIsGamesLoading] = useState(false);
  const [isCreatingGame, setIsCreatingGame] = useState(false);
  const [isSavingGame, setIsSavingGame] = useState(false);
  const [isDeletingGame, setIsDeletingGame] = useState(false);
  const [gameForm, setGameForm] = useState<MasterGameInput>(createEmptyGameForm());
  const [statusFlags, setStatusFlags] = useState<{ outOfTown: boolean; limitedInactive: boolean }>({
    outOfTown: false,
    limitedInactive: false,
  });
  const [isSavingStatus, setIsSavingStatus] = useState(false);

  // Add Cast Member modal state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [allPersonnel, setAllPersonnel] = useState<Personnel[]>([]);
  const [personnelSearch, setPersonnelSearch] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [selectedPersonnelIds, setSelectedPersonnelIds] = useState<number[]>([]);

  // Remove confirmation state
  const [removeTarget, setRemoveTarget] = useState<CastMemberWithDetails | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  useEffect(() => {
    loadCastMembers();
  }, []);

  useEffect(() => {
    if (initialSearch !== undefined) {
      setSearchTerm(initialSearch);
    }
  }, [initialSearch]);

  useEffect(() => {
    if (initialPersonnelId && castMembers.length > 0) {
      const match = castMembers.find((m) => Number(m.PersonnelID) === Number(initialPersonnelId));
      if (match) {
        handleCastMemberClick(match);
      }
    }
  }, [initialPersonnelId, castMembers]);

  useEffect(() => {
    const normalizedQuery = searchTerm.toLowerCase();
    const displayName = (member: CastMemberWithDetails) =>
      `${member.FirstName || ''} ${member.LastName || (member as any).Lastname || ''}`.trim();

    const filtered = castMembers
      .filter((member) =>
        displayName(member).toLowerCase().includes(normalizedQuery) ||
        (member.PrimaryEmail || '').toLowerCase().includes(normalizedQuery) ||
        (member.PrimaryPhone || '').toLowerCase().includes(normalizedQuery) ||
        (member.MilestoneBadge || '').toLowerCase().includes(normalizedQuery) ||
        (member.EligibilityStatus || '').toLowerCase().includes(normalizedQuery)
      )
      .sort((a, b) => {
        if (nameSortOrder === 'shows') {
          const diff = (b.ShowCount || 0) - (a.ShowCount || 0);
          if (diff !== 0) return diff;
        } else if (nameSortOrder === 'crew') {
          const diff = (b.CrewDutyCount || 0) - (a.CrewDutyCount || 0);
          if (diff !== 0) return diff;
        }
        const left = displayName(a).toLowerCase();
        const right = displayName(b).toLowerCase();
        const baseCompare = left.localeCompare(right, undefined, { sensitivity: 'base' });
        return nameSortOrder === 'desc' ? -baseCompare : baseCompare;
      });

    setFilteredCastMembers(filtered);
  }, [castMembers, searchTerm, nameSortOrder]);

  const loadCastMembers = async () => {
    setIsLoading(true);
    try {
      const response = await gasService.getAllCastMembers();
      if (response.success && response.data && Array.isArray((response.data as any).data)) {
        setCastMembers((response.data as any).data);
        setMessage(null);
      } else {
        setMessage({ type: 'error', text: (response.data && (response.data as any).error) || (response as any).error || 'Failed to load cast members' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Error loading cast member data' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenAddModal = async () => {
    setPersonnelSearch('');
    setSelectedPersonnelIds([]);
    setIsAddModalOpen(true);
    if (allPersonnel.length === 0) {
      try {
        const response = await gasService.getAllPersonnel();
        if (response.success && Array.isArray(response.data)) {
          setAllPersonnel(response.data as Personnel[]);
        }
      } catch {
        // silently fail - user will see empty list
      }
    }
  };

  // Personnel not already in cast (by PersonnelID)
  const castPersonnelIds = new Set(castMembers.map(c => c.PersonnelID).filter(Boolean));
  const availablePersonnel = allPersonnel.filter(p => {
    const notInCast = !castPersonnelIds.has(p.PersonnelID);
    const matchesSearch = personnelSearch === '' ||
      `${p.FirstName} ${p.LastName}`.toLowerCase().includes(personnelSearch.toLowerCase()) ||
      (p.PrimaryEmail || '').toLowerCase().includes(personnelSearch.toLowerCase());
    return notInCast && matchesSearch;
  });

  const togglePersonnelSelect = (personnelId: number) => {
    setSelectedPersonnelIds(prev =>
      prev.includes(personnelId)
        ? prev.filter(id => id !== personnelId)
        : [...prev, personnelId]
    );
  };

  const toggleSelectAll = () => {
    if (availablePersonnel.every(p => selectedPersonnelIds.includes(p.PersonnelID))) {
      setSelectedPersonnelIds([]);
    } else {
      setSelectedPersonnelIds(availablePersonnel.map(p => p.PersonnelID));
    }
  };

  const handleAddSelectedCastMembers = async () => {
    if (selectedPersonnelIds.length === 0) return;
    setIsAdding(true);
    let successCount = 0;
    let failCount = 0;

    for (const personnelId of selectedPersonnelIds) {
      try {
        const response = await gasService.addPersonAsCastMember(personnelId);
        if (response.success) successCount++;
        else failCount++;
      } catch {
        failCount++;
      }
    }

    setIsAdding(false);
    setIsAddModalOpen(false);
    setSelectedPersonnelIds([]);
    await loadCastMembers();

    if (successCount > 0) {
      setMessage({
        type: 'success',
        text: `${successCount} cast member${successCount !== 1 ? 's' : ''} added successfully.`,
      });
    }
    if (failCount > 0) {
      setMessage({
        type: 'error',
        text: `${failCount} person${failCount !== 1 ? 's' : ''} could not be added.`,
      });
    }
  };

  const handleAddCastMember = async (personnel: Personnel) => {
    setIsAdding(true);
    try {
      const response = await gasService.addPersonAsCastMember(personnel.PersonnelID);
      if (response.success) {
        setMessage({ type: 'success', text: `${personnel.FirstName} ${personnel.LastName} added to cast.` });
        setIsAddModalOpen(false);
        await loadCastMembers();
      } else {
        setMessage({ type: 'error', text: (response as any).error || 'Failed to add cast member.' });
        setIsAddModalOpen(false);
      }
    } catch {
      setMessage({ type: 'error', text: 'Error adding cast member.' });
      setIsAddModalOpen(false);
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemoveClick = (castMemberId: number) => {
    const target = castMembers.find(c => c.CastMemberID === castMemberId);
    if (target) setRemoveTarget(target);
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setIsRemoving(true);
    try {
      const response = await gasService.removeCastMember(removeTarget.CastMemberID);
      if (response.success) {
        setMessage({ type: 'success', text: `${removeTarget.FirstName} ${removeTarget.LastName} removed from cast.` });
        setRemoveTarget(null);
        await loadCastMembers();
      } else {
        setMessage({ type: 'error', text: (response as any).error || 'Failed to remove cast member.' });
        setRemoveTarget(null);
      }
    } catch {
      setMessage({ type: 'error', text: 'Error removing cast member.' });
      setRemoveTarget(null);
    } finally {
      setIsRemoving(false);
    }
  };

  const handleCastMemberClick = (castMember: CastMemberWithDetails) => {
    setSelectedCastMember(castMember);
    setStatusFlags({
      outOfTown: Boolean((castMember as any).OutOfTown),
      limitedInactive: Boolean((castMember as any).LimitedInactive),
    });
    setIsModalOpen(true);
  };

  const getStatusFromFlags = (flags: { outOfTown: boolean; limitedInactive: boolean }) => {
    if (flags.outOfTown) return 'Out of Town';
    if (flags.limitedInactive) return 'Limited/Inactive';
    return 'Active';
  };

  const handleSaveStatus = async () => {
    if (!selectedCastMember) return;

    setIsSavingStatus(true);
    try {
      const response = await gasService.updateCastMemberFlags(selectedCastMember.CastMemberID, statusFlags);
      if (!response.success) {
        throw new Error(response.error || 'Failed to update cast status.');
      }

      const updatedStatus = getStatusFromFlags(statusFlags);
      setSelectedCastMember((prev) =>
        prev
          ? {
              ...prev,
              OutOfTown: statusFlags.outOfTown ? 1 : 0,
              LimitedInactive: statusFlags.limitedInactive ? 1 : 0,
              Status: updatedStatus,
            }
          : prev,
      );

      setCastMembers((prev) =>
        prev.map((member) =>
          member.CastMemberID === selectedCastMember.CastMemberID
            ? {
                ...member,
                OutOfTown: statusFlags.outOfTown ? 1 : 0,
                LimitedInactive: statusFlags.limitedInactive ? 1 : 0,
                Status: updatedStatus,
              }
            : member,
        ),
      );

      setMessage({ type: 'success', text: 'Cast member status updated.' });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Error updating cast status.' });
    } finally {
      setIsSavingStatus(false);
    }
  };

  const loadMasterGames = async (preferredGameId?: number | null) => {
    setIsGamesLoading(true);
    try {
      const response = await gasService.getAllGames();
      if (response.success && Array.isArray(response.data)) {
        const games = [...response.data].sort((a, b) =>
          (a.GameName || '').localeCompare(b.GameName || '', undefined, { sensitivity: 'base' })
        );
        setMasterGames(games);
        setSelectedGameId((current) => {
          const nextId = preferredGameId ?? current;
          if (nextId && games.some((game) => game.GameID === nextId)) {
            return nextId;
          }
          return games[0]?.GameID ?? null;
        });
      } else {
        setMessage({ type: 'error', text: response.error || 'Failed to load game library.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Error loading game library.' });
    } finally {
      setIsGamesLoading(false);
    }
  };

  const handleOpenGamesModal = async () => {
    setIsGamesModalOpen(true);
    setIsCreatingGame(false);
    setGameForm(createEmptyGameForm());
    if (masterGames.length > 0) return;
    await loadMasterGames();
  };

  const filteredGames = masterGames.filter((game) => {
    const search = gamesSearchTerm.trim().toLowerCase();
    if (!search) return true;
    const haystack = [
      game.GameName,
      game.Category,
      game.Description,
      game.HowToPlay,
      game.SetupNotes,
      game.Format,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(search);
  });

  const selectedGame = filteredGames.find((game) => game.GameID === selectedGameId) || filteredGames[0] || null;

  const getHowToPlay = (game: MasterGame) => {
    return game.HowToPlay || game.SetupNotes || game.Description || 'No instructions have been added yet.';
  };

  useEffect(() => {
    if (isCreatingGame) return;
    if (!selectedGame) {
      setGameForm(createEmptyGameForm());
      return;
    }

    setGameForm({
      GameName: selectedGame.GameName || '',
      Description: selectedGame.Description || '',
      HowToPlay: selectedGame.HowToPlay || '',
      SetupNotes: selectedGame.SetupNotes || '',
      PlayerCount: selectedGame.PlayerCount ?? '',
      Format: selectedGame.Format || '',
      Category: selectedGame.Category || '',
      DifficultyLevel: selectedGame.DifficultyLevel ?? null,
    });
  }, [isCreatingGame, selectedGame]);

  const handleSelectGame = (gameId: number) => {
    setIsCreatingGame(false);
    setSelectedGameId(gameId);
  };

  const handleCreateGame = () => {
    setIsCreatingGame(true);
    setSelectedGameId(null);
    setGameForm(createEmptyGameForm());
  };

  const handleSaveGame = async () => {
    const trimmedName = gameForm.GameName.trim();
    if (!trimmedName) {
      setMessage({ type: 'error', text: 'Game name is required.' });
      return;
    }

    const payload: MasterGameInput = {
      ...gameForm,
      GameName: trimmedName,
    };

    setIsSavingGame(true);
    try {
      const response = isCreatingGame || !selectedGameId
        ? await gasService.createMasterGame(payload)
        : await gasService.updateMasterGame(selectedGameId, payload);

      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to save game details.');
      }

      setMessage({ type: 'success', text: isCreatingGame ? 'Game added to master list.' : 'Game updated successfully.' });
      setIsCreatingGame(false);
      await loadMasterGames(response.data.GameID);
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Error saving game.' });
    } finally {
      setIsSavingGame(false);
    }
  };

  const handleDeleteGame = async () => {
    if (!selectedGameId || !selectedGame) return;

    const confirmed = window.confirm(`Delete ${selectedGame.GameName}? This cannot be undone.`);
    if (!confirmed) return;

    setIsDeletingGame(true);
    try {
      const response = await gasService.deleteMasterGame(selectedGameId);
      if (!response.success) {
        throw new Error(response.error || 'Failed to delete game.');
      }

      setMessage({ type: 'success', text: 'Game deleted from master list.' });
      await loadMasterGames();
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Error deleting game.' });
    } finally {
      setIsDeletingGame(false);
    }
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setSelectedCastMember(null);
  };

  const formatDate = (dateString: string) => {
    if (!dateString) return 'TBD';
    try {
      return new Date(dateString).toLocaleDateString();
    } catch {
      return dateString;
    }
  };

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-wrap justify-between items-center gap-2 mb-4 sm:mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Cast Directory</h1>
        <div className="flex items-center gap-3">
          <p className="text-sm text-gray-600">{filteredCastMembers.length} cast assignments</p>
          <button
            onClick={handleOpenGamesModal}
            className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors"
          >
            Game Library
          </button>
          <button
            onClick={handleOpenAddModal}
            className="px-4 py-2 bg-purple-600 text-white text-sm font-medium rounded-lg hover:bg-purple-700 transition-colors"
          >
            + Add Cast Member
          </button>
        </div>
      </div>

      {isGamesModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-5xl bg-white rounded-xl shadow-xl border max-h-[90vh] overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-gray-900">Master Game Library</h2>
                <p className="text-sm text-gray-500">Browse games and how to play them.</p>
              </div>
              <div className="flex items-center gap-2">
                {canManageGames && (
                  <button
                    type="button"
                    onClick={handleCreateGame}
                    className="px-3 py-1.5 bg-emerald-600 text-white text-sm rounded-lg hover:bg-emerald-700"
                  >
                    + New Game
                  </button>
                )}
                <button
                  onClick={() => setIsGamesModalOpen(false)}
                  className="text-gray-500 hover:text-gray-700 text-xl leading-none"
                  aria-label="Close game library"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="px-5 py-3 border-b">
              <input
                type="text"
                placeholder="Search games, categories, or instructions..."
                value={gamesSearchTerm}
                onChange={(e) => setGamesSearchTerm(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-400 outline-none"
              />
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-3">
              <div className="border-r overflow-y-auto min-h-0">
                {isGamesLoading ? (
                  <div className="p-4 text-sm text-gray-500">Loading games...</div>
                ) : filteredGames.length === 0 ? (
                  <div className="p-4 text-sm text-gray-500">No games found.</div>
                ) : (
                  <ul className="divide-y divide-gray-100">
                    {filteredGames.map((game) => (
                      <li key={game.GameID}>
                        <button
                          onClick={() => handleSelectGame(game.GameID)}
                          className={`w-full text-left px-4 py-3 transition-colors ${
                            !isCreatingGame && selectedGame?.GameID === game.GameID ? 'bg-blue-50' : 'hover:bg-gray-50'
                          }`}
                        >
                          <p className="text-sm font-semibold text-gray-900">{game.GameName}</p>
                          <p className="text-xs text-gray-500 mt-0.5">{game.Category || 'Uncategorized'}</p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="md:col-span-2 overflow-y-auto min-h-0 p-5">
                {isCreatingGame ? (
                  <div className="space-y-4">
                    <h3 className="text-xl font-bold text-gray-900">New Master Game</h3>

                    <div>
                      <h4 className="text-sm font-semibold text-gray-800 mb-1">Game Name</h4>
                      <input
                        type="text"
                        value={gameForm.GameName}
                        onChange={(e) => setGameForm((prev) => ({ ...prev, GameName: e.target.value }))}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <h4 className="text-sm font-semibold text-gray-800 mb-1">Overview</h4>
                      <textarea
                        value={gameForm.Description || ''}
                        onChange={(e) => setGameForm((prev) => ({ ...prev, Description: e.target.value }))}
                        rows={3}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <h4 className="text-sm font-semibold text-gray-800 mb-1">How To Play</h4>
                      <textarea
                        value={gameForm.HowToPlay || ''}
                        onChange={(e) => setGameForm((prev) => ({ ...prev, HowToPlay: e.target.value }))}
                        rows={5}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <h4 className="text-sm font-semibold text-gray-800 mb-1">Setup Notes</h4>
                      <textarea
                        value={gameForm.SetupNotes || ''}
                        onChange={(e) => setGameForm((prev) => ({ ...prev, SetupNotes: e.target.value }))}
                        rows={3}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <h4 className="text-sm font-semibold text-gray-800 mb-1">Category</h4>
                        <input
                          type="text"
                          value={gameForm.Category || ''}
                          onChange={(e) => setGameForm((prev) => ({ ...prev, Category: e.target.value }))}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-gray-800 mb-1">Format</h4>
                        <input
                          type="text"
                          value={gameForm.Format || ''}
                          onChange={(e) => setGameForm((prev) => ({ ...prev, Format: e.target.value }))}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-gray-800 mb-1">Player Count</h4>
                        <input
                          type="text"
                          value={gameForm.PlayerCount == null ? '' : String(gameForm.PlayerCount)}
                          onChange={(e) => setGameForm((prev) => ({ ...prev, PlayerCount: e.target.value }))}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-gray-800 mb-1">Difficulty (optional)</h4>
                        <input
                          type="number"
                          min={1}
                          value={gameForm.DifficultyLevel ?? ''}
                          onChange={(e) => setGameForm((prev) => ({
                            ...prev,
                            DifficultyLevel: e.target.value ? Number(e.target.value) : null,
                          }))}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    <div className="pt-2 flex justify-end gap-2 border-t">
                      <button
                        type="button"
                        onClick={() => setIsCreatingGame(false)}
                        className="px-4 py-2 bg-gray-100 text-gray-700 text-sm rounded-lg hover:bg-gray-200"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveGame}
                        disabled={isSavingGame}
                        className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-60"
                      >
                        {isSavingGame ? 'Saving...' : 'Save New Game'}
                      </button>
                    </div>
                  </div>
                ) : selectedGame ? (
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-xl font-bold text-gray-900">{selectedGame.GameName}</h3>
                      <div className="mt-2 flex flex-wrap gap-2 text-xs">
                        {selectedGame.Category && (
                          <span className="px-2 py-1 rounded-full bg-blue-100 text-blue-700">{selectedGame.Category}</span>
                        )}
                        {selectedGame.Format && (
                          <span className="px-2 py-1 rounded-full bg-purple-100 text-purple-700">{selectedGame.Format}</span>
                        )}
                        {selectedGame.PlayerCount !== undefined && selectedGame.PlayerCount !== null && selectedGame.PlayerCount !== '' && (
                          <span className="px-2 py-1 rounded-full bg-emerald-100 text-emerald-700">
                            Players: {selectedGame.PlayerCount}
                          </span>
                        )}
                      </div>
                    </div>

                    {selectedGame.Description && (
                      <div>
                        <h4 className="text-sm font-semibold text-gray-800 mb-1">Overview</h4>
                        <p className="text-sm text-gray-700 whitespace-pre-wrap">{selectedGame.Description}</p>
                      </div>
                    )}

                    <div>
                      <h4 className="text-sm font-semibold text-gray-800 mb-1">How To Play</h4>
                      <p className="text-sm text-gray-700 whitespace-pre-wrap">{getHowToPlay(selectedGame)}</p>
                    </div>

                    {canManageGames && (
                      <>
                        <div className="pt-3 border-t grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="sm:col-span-2">
                            <h4 className="text-sm font-semibold text-gray-800 mb-1">Game Name</h4>
                            <input
                              type="text"
                              value={gameForm.GameName}
                              onChange={(e) => setGameForm((prev) => ({ ...prev, GameName: e.target.value }))}
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <h4 className="text-sm font-semibold text-gray-800 mb-1">Overview</h4>
                            <textarea
                              value={gameForm.Description || ''}
                              onChange={(e) => setGameForm((prev) => ({ ...prev, Description: e.target.value }))}
                              rows={3}
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <h4 className="text-sm font-semibold text-gray-800 mb-1">How To Play</h4>
                            <textarea
                              value={gameForm.HowToPlay || ''}
                              onChange={(e) => setGameForm((prev) => ({ ...prev, HowToPlay: e.target.value }))}
                              rows={5}
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <h4 className="text-sm font-semibold text-gray-800 mb-1">Setup Notes</h4>
                            <textarea
                              value={gameForm.SetupNotes || ''}
                              onChange={(e) => setGameForm((prev) => ({ ...prev, SetupNotes: e.target.value }))}
                              rows={3}
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <h4 className="text-sm font-semibold text-gray-800 mb-1">Category</h4>
                            <input
                              type="text"
                              value={gameForm.Category || ''}
                              onChange={(e) => setGameForm((prev) => ({ ...prev, Category: e.target.value }))}
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <h4 className="text-sm font-semibold text-gray-800 mb-1">Format</h4>
                            <input
                              type="text"
                              value={gameForm.Format || ''}
                              onChange={(e) => setGameForm((prev) => ({ ...prev, Format: e.target.value }))}
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <h4 className="text-sm font-semibold text-gray-800 mb-1">Player Count</h4>
                            <input
                              type="text"
                              value={gameForm.PlayerCount == null ? '' : String(gameForm.PlayerCount)}
                              onChange={(e) => setGameForm((prev) => ({ ...prev, PlayerCount: e.target.value }))}
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                            />
                          </div>
                          <div>
                            <h4 className="text-sm font-semibold text-gray-800 mb-1">Difficulty</h4>
                            <input
                              type="number"
                              min={1}
                              value={gameForm.DifficultyLevel ?? ''}
                              onChange={(e) => setGameForm((prev) => ({
                                ...prev,
                                DifficultyLevel: e.target.value ? Number(e.target.value) : null,
                              }))}
                              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                            />
                          </div>
                        </div>

                        <div className="pt-2 flex justify-end gap-2 border-t">
                          <button
                            type="button"
                            onClick={handleDeleteGame}
                            disabled={isDeletingGame || isSavingGame}
                            className="px-4 py-2 bg-red-100 text-red-700 text-sm rounded-lg hover:bg-red-200 disabled:opacity-60"
                          >
                            {isDeletingGame ? 'Deleting...' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveGame}
                            disabled={isSavingGame || isDeletingGame}
                            className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-60"
                          >
                            {isSavingGame ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500">Select a game to view details.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {message && (
        <div className="mb-4">
          <Message
            type={message.type}
            message={message.text}
            onClose={() => setMessage(null)}
          />
        </div>
      )}

      <div className="mb-6 flex flex-col sm:flex-row gap-3 sm:items-center">
        <input
          type="text"
          placeholder="Search by name, email, phone, or standing..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full sm:max-w-md px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
        />
        <select
          value={nameSortOrder}
          onChange={(e) => setNameSortOrder(e.target.value as 'asc' | 'desc' | 'shows' | 'crew')}
          className="w-full sm:w-auto px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
          aria-label="Sort cast names"
          title="Sort cast names"
        >
          <option value="asc">Name: A to Z</option>
          <option value="desc">Name: Z to A</option>
          <option value="shows">Most Shows Performed</option>
          <option value="crew">Most Crew Duties</option>
        </select>

        {/* View Mode Toggle: Spreadsheet Table vs Cards */}
        <div className="inline-flex rounded-lg border border-gray-300 bg-gray-100 p-0.5 sm:ml-auto">
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              viewMode === 'table' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            ☵ Table
          </button>
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              viewMode === 'cards' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            ☷ Cards
          </button>
        </div>
      </div>

      {isLoading ? (
        <Loader text="Loading cast members..." />
      ) : message && message.type === 'error' ? (
        <div className="mb-4">
          <Message
            type="error"
            message={message.text}
            onClose={() => setMessage(null)}
          />
          <button
            onClick={loadCastMembers}
            className="mt-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
          >
            Retry
          </button>
        </div>
      ) : filteredCastMembers.length === 0 ? (
        <div className="text-center text-gray-500 mt-8">
          <p>No cast members found.</p>
          <button
            onClick={loadCastMembers}
            className="mt-2 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
          >
            Reload
          </button>
        </div>
      ) : viewMode === 'table' ? (
        /* Dense Spreadsheet-style Table View */
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  <th className="py-3 px-4">Cast Member</th>
                  <th className="py-3 px-4">Stage & Crew</th>
                  <th className="py-3 px-4">60-Day / Apprentice Standing</th>
                  <th className="py-3 px-4">Last Show</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-center">Flags</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredCastMembers.map((castMember) => {
                  const displayName = `${castMember.FirstName || ''} ${castMember.LastName || (castMember as any).Lastname || ''}`.trim() || 'Unnamed';
                  const isOutOfTown = Boolean(castMember.OutOfTown);
                  const isLimited = Boolean(castMember.LimitedInactive);
                  const showCount = castMember.ShowCount ?? 0;
                  const crewCount = castMember.CrewDutyCount ?? 0;

                  return (
                    <tr
                      key={`${castMember.PerformanceID}-${castMember.CastMemberID}`}
                      className="hover:bg-purple-50/40 transition-colors cursor-pointer"
                      onClick={() => handleCastMemberClick(castMember)}
                    >
                      <td className="py-3 px-4 font-semibold text-gray-900 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-purple-100 text-purple-700 font-bold text-xs flex items-center justify-center flex-shrink-0">
                            {castMember.FirstName?.charAt(0) || 'C'}
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span>{displayName}</span>
                              {castMember.MilestoneBadge && (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800 border border-amber-200">
                                  {castMember.MilestoneBadge}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-normal text-gray-500">{castMember.PrimaryEmail || '—'}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-800 font-semibold border border-purple-200">
                            🎭 {showCount} show{showCount === 1 ? '' : 's'}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-semibold border border-teal-200">
                            🛠️ {crewCount} crew
                          </span>
                          {(castMember.DirectedCount || 0) > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 font-semibold border border-indigo-200">
                              🎬 {castMember.DirectedCount} dir
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs">
                        {castMember.EligibilityStatus ? (
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              castMember.EligibilityStatus.includes('60d') || castMember.EligibilityStatus.includes('Fri Eligible')
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : castMember.EligibilityStatus.includes('>60d')
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-gray-50 text-gray-700 border-gray-200'
                            }`}
                          >
                            {castMember.EligibilityStatus}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-gray-600 whitespace-nowrap text-xs">
                        {castMember.LastShowDate ? formatDate(castMember.LastShowDate) : '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                            castMember.Status === 'Active'
                              ? 'bg-emerald-100 text-emerald-800'
                              : castMember.Status === 'Out of Town'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {castMember.Status || 'Active'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap text-xs">
                        {isOutOfTown && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-700 mr-1 border border-amber-200">
                            ✈️ Out of Town
                          </span>
                        )}
                        {isLimited && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                            ⏸ Limited
                          </span>
                        )}
                        {!isOutOfTown && !isLimited && (
                          <span className="text-gray-400 text-xs">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {onNavigate && showCount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onNavigate('shows', {
                                  castMemberFilter: castMember.PersonnelID ? String(castMember.PersonnelID) : displayName,
                                });
                              }}
                              className="px-2.5 py-1 text-xs font-medium bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded transition-colors"
                              title={`View ${displayName}'s shows`}
                            >
                              🎬 Shows
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCastMemberClick(castMember);
                            }}
                            className="px-2.5 py-1 text-xs font-medium bg-purple-50 hover:bg-purple-100 text-purple-700 rounded transition-colors"
                          >
                            Profile & Status
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveClick(castMember.CastMemberID);
                            }}
                            className="px-2 py-1 text-xs text-red-600 hover:text-red-800 hover:bg-red-50 rounded transition-colors"
                            title="Remove from cast"
                          >
                            ✕
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredCastMembers.map((castMember) => {
            const displayName = `${castMember.FirstName || ''} ${castMember.LastName || (castMember as any).Lastname || ''}`.trim() || 'Unnamed';
            return (
              <CastCard
                key={`${castMember.PerformanceID}-${castMember.CastMemberID}`}
                castMember={castMember}
                onClick={() => handleCastMemberClick(castMember)}
                onRemove={handleRemoveClick}
                onViewShows={
                  onNavigate
                    ? () =>
                        onNavigate('shows', {
                          castMemberFilter: castMember.PersonnelID ? String(castMember.PersonnelID) : displayName,
                        })
                    : undefined
                }
              />
            );
          })}
        </div>
      )}

      {/* Add Cast Member Modal */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          onClick={() => setIsAddModalOpen(false)}
        >
          <div
            className="bg-white rounded-lg p-6 max-w-lg w-full mx-4 max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-semibold text-gray-900">Add Cast Members from Personnel</h2>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-xl"
              >
                ×
              </button>
            </div>

            <input
              type="text"
              placeholder="Search personnel..."
              value={personnelSearch}
              onChange={(e) => setPersonnelSearch(e.target.value)}
              className="mb-2 w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent"
            />

            {availablePersonnel.length > 0 && (
              <div className="flex items-center justify-between mb-2 px-1">
                <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={availablePersonnel.length > 0 && availablePersonnel.every(p => selectedPersonnelIds.includes(p.PersonnelID))}
                    onChange={toggleSelectAll}
                    className="w-4 h-4 accent-purple-600"
                  />
                  Select all
                </label>
                {selectedPersonnelIds.length > 0 && (
                  <span className="text-sm text-purple-700 font-medium">{selectedPersonnelIds.length} selected</span>
                )}
              </div>
            )}

            <div className="overflow-y-auto flex-1">
              {availablePersonnel.length === 0 ? (
                <p className="text-center text-gray-500 py-6">No available personnel found.</p>
              ) : (
                availablePersonnel.map((person) => {
                  const isChecked = selectedPersonnelIds.includes(person.PersonnelID);
                  return (
                    <label
                      key={person.PersonnelID}
                      className={`flex items-center gap-3 p-3 mb-1 border rounded-lg cursor-pointer select-none transition-colors ${
                        isChecked ? 'border-purple-400 bg-purple-50' : 'border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => togglePersonnelSelect(person.PersonnelID)}
                        className="w-4 h-4 accent-purple-600 flex-shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-gray-900">{`${person.FirstName} ${person.LastName}`.trim()}</p>
                        <p className="text-sm text-gray-500 truncate">{person.PrimaryEmail || 'No email'}</p>
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="mt-4 flex justify-between items-center">
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleAddSelectedCastMembers}
                disabled={isAdding || selectedPersonnelIds.length === 0}
                className="px-4 py-2 text-white bg-purple-600 rounded-lg hover:bg-purple-700 disabled:opacity-50 transition-colors font-medium"
              >
                {isAdding ? 'Adding...' : `Add ${selectedPersonnelIds.length > 0 ? selectedPersonnelIds.length + ' ' : ''}Selected`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove Confirmation Modal */}
      {removeTarget && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          onClick={() => setRemoveTarget(null)}
        >
          <div
            className="portal-modal-panel bg-white rounded-lg p-6 max-w-md w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold text-gray-900 mb-2">Remove Cast Member</h2>
            <p className="text-gray-600 mb-6">
              Are you sure you want to remove{' '}
              <span className="font-medium text-gray-900">
                {removeTarget.FirstName} {removeTarget.LastName}
              </span>{' '}
              from the cast directory? This will delete their entry from the CastMemberInfo table.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setRemoveTarget(null)}
                disabled={isRemoving}
                className="px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmRemove}
                disabled={isRemoving}
                className="px-4 py-2 text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors"
              >
                {isRemoving ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cast Member Detail Modal */}
      {selectedCastMember && isModalOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
          onClick={handleCloseModal}
        >
          <div
            className="bg-white rounded-lg p-6 max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-start mb-5">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-xl font-bold text-gray-900">
                    {`${selectedCastMember.FirstName || ''} ${selectedCastMember.LastName || (selectedCastMember as any).Lastname || ''}`.trim() || 'Unknown'}
                  </h2>
                  {selectedCastMember.MilestoneBadge && (
                    <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                      {selectedCastMember.MilestoneBadge}
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  Cast Profile & Stage Relationships
                </p>
              </div>
              <button
                onClick={handleCloseModal}
                className="text-gray-400 hover:text-gray-600 text-xl"
              >
                ×
              </button>
            </div>

            {/* Stage & Crew Summary KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
              <div className="rounded-lg border border-purple-200 bg-purple-50/70 p-3">
                <p className="text-[11px] font-semibold uppercase text-purple-700">Shows Performed</p>
                <p className="text-xl font-bold text-purple-900 mt-0.5">{selectedCastMember.ShowCount ?? 0}</p>
                <p className="text-[11px] text-purple-700 mt-0.5">
                  Last: {selectedCastMember.LastShowDate ? formatDate(selectedCastMember.LastShowDate) : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3">
                <p className="text-[11px] font-semibold uppercase text-teal-700">Crew Duties</p>
                <p className="text-xl font-bold text-teal-900 mt-0.5">{selectedCastMember.CrewDutyCount ?? 0}</p>
                <p className="text-[11px] text-teal-700 mt-0.5">
                  Last: {selectedCastMember.LastCrewDate ? formatDate(selectedCastMember.LastCrewDate) : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3">
                <p className="text-[11px] font-semibold uppercase text-indigo-700">Shows Directed</p>
                <p className="text-xl font-bold text-indigo-900 mt-0.5">{selectedCastMember.DirectedCount ?? 0}</p>
                <p className="text-[11px] text-indigo-700 mt-0.5">
                  Last: {selectedCastMember.LastDirectedDate ? formatDate(selectedCastMember.LastDirectedDate) : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                <p className="text-[11px] font-semibold uppercase text-emerald-700">Standing</p>
                <p className="text-xs font-bold text-emerald-900 mt-1 leading-snug">
                  {selectedCastMember.EligibilityStatus || 'Active Cast'}
                </p>
              </div>
            </div>

            {/* Quick Cross-Navigation Bar */}
            {onNavigate && (
              <div className="mb-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const fullName = `${selectedCastMember.FirstName || ''} ${selectedCastMember.LastName || (selectedCastMember as any).Lastname || ''}`.trim();
                    handleCloseModal();
                    onNavigate('shows', {
                      castMemberFilter: selectedCastMember.PersonnelID ? String(selectedCastMember.PersonnelID) : fullName,
                    });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors"
                >
                  🎬 View All {selectedCastMember.ShowCount ?? 0} Shows →
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const fullName = `${selectedCastMember.FirstName || ''} ${selectedCastMember.LastName || (selectedCastMember as any).Lastname || ''}`.trim();
                    handleCloseModal();
                    onNavigate('crew', { crewSearch: fullName });
                  }}
                  className="px-3 py-1.5 rounded-lg border border-teal-300 bg-teal-50 text-teal-800 text-xs font-semibold hover:bg-teal-100 transition-colors"
                >
                  🛠️ View {selectedCastMember.CrewDutyCount ?? 0} Crew Duties →
                </button>
                {(selectedCastMember.DirectedCount || 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const fullName = `${selectedCastMember.FirstName || ''} ${selectedCastMember.LastName || (selectedCastMember as any).Lastname || ''}`.trim();
                      handleCloseModal();
                      onNavigate('shows', { directorFilter: fullName });
                    }}
                    className="px-3 py-1.5 rounded-lg border border-purple-300 bg-purple-50 text-purple-800 text-xs font-semibold hover:bg-purple-100 transition-colors"
                  >
                    🎬 View {selectedCastMember.DirectedCount} Directed Shows →
                  </button>
                )}
              </div>
            )}

            {/* Stage Chemistry: Top Co-Stars & Top Directors */}
            {((selectedCastMember.TopCoStars && selectedCastMember.TopCoStars.length > 0) ||
              (selectedCastMember.TopDirectors && selectedCastMember.TopDirectors.length > 0)) && (
              <div className="mb-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {selectedCastMember.TopCoStars && selectedCastMember.TopCoStars.length > 0 && (
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-600 mb-2">
                      🤝 Top Stage Co-Stars
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCastMember.TopCoStars.map((coStar) => (
                        <button
                          key={coStar.personnelId}
                          type="button"
                          onClick={() => {
                            const target = castMembers.find((m) => Number(m.PersonnelID) === Number(coStar.personnelId));
                            if (target) {
                              handleCastMemberClick(target);
                            } else if (onNavigate) {
                              handleCloseModal();
                              onNavigate('shows', { castMemberFilter: String(coStar.personnelId) });
                            }
                          }}
                          className="px-2.5 py-1 rounded-full bg-white hover:bg-purple-50 border border-gray-200 hover:border-purple-300 text-xs text-gray-800 font-medium transition-colors"
                          title={`Switch to ${coStar.name}`}
                        >
                          {coStar.name} <strong className="text-purple-700">({coStar.count})</strong>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedCastMember.TopDirectors && selectedCastMember.TopDirectors.length > 0 && (
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-600 mb-2">
                      🎬 Most Frequent Directors
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCastMember.TopDirectors.map((dir) => (
                        <button
                          key={dir.name}
                          type="button"
                          onClick={() => {
                            if (!onNavigate) return;
                            const pid = selectedCastMember.PersonnelID;
                            handleCloseModal();
                            onNavigate('shows', {
                              directorFilter: dir.name,
                              castMemberFilter: pid ? String(pid) : undefined,
                            });
                          }}
                          className="px-2.5 py-1 rounded-full bg-white hover:bg-indigo-50 border border-gray-200 hover:border-indigo-300 text-xs text-gray-800 font-medium transition-colors"
                          title={`View shows directed by ${dir.name} with ${selectedCastMember.FirstName}`}
                        >
                          {dir.name} <strong className="text-indigo-700">({dir.count})</strong>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Birthday</label>
                <p className="text-gray-900">{formatDate((selectedCastMember as any).Birthday)}</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <span className={`inline-block px-2 py-1 text-xs rounded-full ${
                  selectedCastMember.Status === 'Active' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                }`}>
                  {selectedCastMember.Status || 'Unknown'}
                </span>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
                <p className="text-gray-900">{selectedCastMember.PrimaryEmail || 'Not available'}</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Phone</label>
                <p className="text-gray-900">{selectedCastMember.PrimaryPhone || 'Not available'}</p>
              </div>
            </div>

            <div className="mb-6 rounded-lg border border-gray-200 p-4">
              <h3 className="text-sm font-semibold text-gray-800 mb-3">Edit Status Flags</h3>
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={statusFlags.limitedInactive}
                    onChange={(e) =>
                      setStatusFlags((prev) => ({
                        ...prev,
                        limitedInactive: e.target.checked,
                      }))
                    }
                  />
                  Limited / Inactive
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={statusFlags.outOfTown}
                    onChange={(e) =>
                      setStatusFlags((prev) => ({
                        ...prev,
                        outOfTown: e.target.checked,
                      }))
                    }
                  />
                  Out Of Town
                </label>
              </div>
              <p className="mt-3 text-xs text-gray-500">
                Preview status: <span className="font-medium text-gray-700">{getStatusFromFlags(statusFlags)}</span>
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={handleSaveStatus}
                disabled={isSavingStatus}
                className="px-4 py-2 text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {isSavingStatus ? 'Saving...' : 'Save Status'}
              </button>
              <button
                onClick={handleCloseModal}
                className="px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
