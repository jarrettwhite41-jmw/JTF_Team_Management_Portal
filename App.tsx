import React, { useState } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { Dashboard } from './pages/Dashboard';
import { PersonnelDirectory } from './pages/PersonnelDirectory';
import { CastDirectory } from './pages/CastDirectory';
import { CrewDirectory } from './pages/CrewDirectory';
import { BartendersPage } from './pages/BartendersPage';
import { ClassRegistration } from './pages/ClassRegistration';
import { Shows } from './pages/Shows';
import { TicketingManagement } from './pages/TicketingManagement';
import { Games } from './pages/Games';
import { Workshops } from './pages/Workshops';
import { SpecialGuests } from './pages/SpecialGuests';
import { InventoryPage } from './pages/Inventory';
import { Scheduling } from './pages/Scheduling';
import { StudentDirectory } from './pages/StudentDirectory';
import { StudentProfile } from './pages/StudentProfile';
import { TeacherManagement } from './pages/TeacherManagement';
import { DirectorManagement } from './pages/DirectorManagement';
import { PortalAccess } from './pages/PortalAccess';
import { DataImport } from './pages/DataImport';
import { AccountRecovery } from './pages/AccountRecovery';
import { Settings } from './pages/Settings';
import { OperationsCRM, CRMTab } from './pages/OperationsCRM';
import { SeasonPlanner } from './pages/SeasonPlanner';
import { Login } from './pages/Login';
import { SkillsManagement } from './pages/SkillsManagement';
import { CorporateGigs } from './pages/CorporateGigs';
import { BusinessMetrics } from './pages/BusinessMetrics';
import { Loader } from './components/common/Loader';
import { ContextualHelpDrawer } from './components/common/ContextualHelpDrawer';
import { FocusSelector } from './components/common/FocusSelector';
import { MobileAppBanner } from './components/common/MobileAppBanner';
import { TEAM_PORTAL_GUIDE_DATA } from './constants/portalGuides';
import {
  canAccessPage,
  FocusModeId,
  getFocusModeConfig,
  getPageMeta,
  isPageInFocus,
  MANAGEMENT_NAV_GROUPS,
  TOP_LEVEL_NAV_ITEMS,
  UTILITY_NAV_ITEMS,
} from './constants/navigation';
import { authService } from './services/authService';
import { isSupabaseConfigured } from './services/supabaseClient';
import { PageType, PortalAccessRole, PortalNavigationContext } from './types';

const TEAM_PAGE_STORAGE_KEY = 'team:current-page';
const TEAM_STUDENT_STORAGE_KEY = 'team:selected-student';
const TEAM_FOCUS_STORAGE_KEY = 'team:focus-mode';
const HUB_URL = (import.meta.env.VITE_PORTAL_HUB_URL as string | undefined)?.trim() || 'https://jtf-hub.vercel.app';

const TEAM_PAGE_SET = new Set<PageType>([
  'dashboard', 'games', 'personnel-management', 'personnel', 'cast', 'crew', 'bartenders',
  'class-management', 'classes', 'show-management', 'shows', 'corporate-gigs', 'ticketing', 'workshops',
  'special-guests', 'teacher-management', 'director-management', 'portal-access',
  'data-import', 'inventory', 'scheduling', 'student-directory', 'student-profile', 'account-recovery', 'skills-management', 'season-planner', 'crm-operations', 'business-metrics', 'settings',
]);

const getInitialTeamPage = (): PageType => {
  if (typeof window === 'undefined') return 'dashboard';
  const saved = window.sessionStorage.getItem(TEAM_PAGE_STORAGE_KEY) as PageType | null;
  return saved && TEAM_PAGE_SET.has(saved) ? saved : 'dashboard';
};

const getInitialSelectedStudent = (): number | null => {
  if (typeof window === 'undefined') return null;
  const saved = window.sessionStorage.getItem(TEAM_STUDENT_STORAGE_KEY);
  if (!saved) return null;
  const parsed = Number(saved);
  return Number.isFinite(parsed) ? parsed : null;
};

const FOCUS_MODE_SET = new Set<FocusModeId>(['shows', 'classes', 'ops', 'people', 'all']);

const getInitialFocusMode = (): FocusModeId | null => {
  if (typeof window === 'undefined') return null;
  const saved = window.localStorage.getItem(TEAM_FOCUS_STORAGE_KEY) as FocusModeId | null;
  return saved && FOCUS_MODE_SET.has(saved) ? saved : null;
};

const App: React.FC = () => {
  const [currentPage, setCurrentPage] = useState<PageType>(getInitialTeamPage);
  const [crmInitialTab, setCrmInitialTab] = useState<CRMTab>('scheduling');
  const [navContext, setNavContext] = useState<PortalNavigationContext>({});
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(getInitialSelectedStudent);
  const [pageHistory, setPageHistory] = useState<PageType[]>([]);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isMobileSectionsOpen, setIsMobileSectionsOpen] = useState(false);
  const [isMobileActionsOpen, setIsMobileActionsOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [focusMode, setFocusMode] = useState<FocusModeId | null>(getInitialFocusMode);
  const [isFocusPickerOpen, setIsFocusPickerOpen] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<PortalAccessRole | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(() =>
    typeof window !== 'undefined' &&
    (window.location.hash.includes('type=recovery') || window.location.search.includes('type=recovery'))
  );
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryConfirm, setRecoveryConfirm] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoverySaving, setRecoverySaving] = useState(false);

  React.useEffect(() => {
    let mounted = true;

    const initializeAuth = async () => {
      if (!isSupabaseConfigured()) {
        if (!mounted) return;
        setAuthError('Supabase auth is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
        setAuthLoading(false);
        return;
      }

      try {
        const user = await authService.getCurrentUser();
        if (!mounted) return;
        if ((user?.app_metadata as Record<string, unknown> | undefined)?.must_change_password === true) {
          setIsPasswordRecovery(true);
        }
        setSessionUserId(user?.id ?? null);
        setSessionEmail(user?.email ?? null);
      } finally {
        if (mounted) setAuthLoading(false);
      }
    };

    initializeAuth();

    const { data } = authService.onAuthStateChange((event, session) => {
      if (
        event === 'PASSWORD_RECOVERY' ||
        (session?.user?.app_metadata as Record<string, unknown> | undefined)?.must_change_password === true
      ) {
        setIsPasswordRecovery(true);
      }
      setSessionUserId(session?.user?.id ?? null);
      setSessionEmail(session?.user?.email ?? null);
    });

    return () => {
      mounted = false;
      data.subscription.unsubscribe();
    };
  }, []);

  React.useEffect(() => {
    const loadRole = async () => {
      if (!sessionUserId) {
        setUserRole(null);
        setAccessDenied(false);
        return;
      }

      const result = await authService.getTeamPortalRole(sessionUserId, sessionEmail);
      if (!result.success || !result.role) {
        setAccessDenied(true);
        setUserRole(null);
        return;
      }

      setUserRole(result.role);
      setAccessDenied(false);
    };

    loadRole();
  }, [sessionUserId, sessionEmail]);

  React.useEffect(() => {
    if (!userRole) return;
    if (canAccessPage(userRole, currentPage)) return;
    setCurrentPage('dashboard');
  }, [userRole, currentPage]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    window.sessionStorage.setItem(TEAM_PAGE_STORAGE_KEY, currentPage);
    if (selectedStudentId) {
      window.sessionStorage.setItem(TEAM_STUDENT_STORAGE_KEY, String(selectedStudentId));
    } else {
      window.sessionStorage.removeItem(TEAM_STUDENT_STORAGE_KEY);
    }
  }, [currentPage, selectedStudentId]);

  const navigateToPage = (page: PageType, context?: PortalNavigationContext) => {
    if (context?.crmTab) {
      setCrmInitialTab(context.crmTab);
    }
    if (page !== currentPage && typeof window !== 'undefined') {
      window.history.pushState({ jtfTeamPage: page }, '');
    }
    setNavContext(context || {});
    setPageHistory((prev) => (page !== currentPage ? [...prev, currentPage].slice(-20) : prev));
    setCurrentPage(page);
    if (page !== 'student-profile') setSelectedStudentId(null);
  };

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.history.state || !window.history.state.jtfTeamPage) {
      window.history.replaceState({ jtfTeamPage: currentPage }, '');
    }

    const onPopState = (event: PopStateEvent) => {
      if (isHelpOpen) {
        setIsHelpOpen(false);
        return;
      }
      if (isFocusPickerOpen) {
        setIsFocusPickerOpen(false);
        return;
      }
      if (isMobileSectionsOpen) {
        setIsMobileSectionsOpen(false);
        return;
      }
      const prevPage = event.state?.jtfTeamPage as PageType | undefined;
      if (prevPage && TEAM_PAGE_SET.has(prevPage)) {
        setCurrentPage(prevPage);
        setPageHistory((prev) => prev.slice(0, -1));
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isHelpOpen, isFocusPickerOpen, isMobileSectionsOpen]);

  const handleBackPage = () => {
    setPageHistory((prev) => {
      if (prev.length === 0) return prev;
      const next = [...prev];
      const lastPage = next.pop();
      if (lastPage) {
        setCurrentPage(lastPage);
        if (lastPage !== 'student-profile') setSelectedStudentId(null);
      }
      return next;
    });
  };

  const handleSignOut = async () => {
    await authService.signOut();
    setCurrentPage('dashboard');
    setSelectedStudentId(null);
    setPageHistory([]);
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(TEAM_PAGE_STORAGE_KEY);
      window.sessionStorage.removeItem(TEAM_STUDENT_STORAGE_KEY);
    }
  };

  const renderPage = () => {
    if (userRole && !canAccessPage(userRole, currentPage)) {
      return (
        <div className="p-6">
          <div className="max-w-xl bg-white rounded-xl border p-6 shadow-card">
            <h1 className="text-xl font-bold text-gray-900 mb-2">Access Restricted</h1>
            <p className="text-sm text-gray-600">Your Team role does not have access to this section.</p>
          </div>
        </div>
      );
    }

    switch (currentPage) {
      case 'dashboard':
        return (
          <Dashboard 
            onNavigate={(page, extra) => {
              if (page === 'crm-operations' && extra?.crmTab) {
                setCrmInitialTab(extra.crmTab);
              }
              navigateToPage(page);
            }} 
          />
        );
      case 'personnel-management':
      case 'personnel':
        return <PersonnelDirectory />;
      case 'cast':
        return (
          <CastDirectory
            canManageGames={userRole === 'admin' || userRole === 'manager'}
            onNavigate={navigateToPage}
            initialSearch={navContext.castSearch}
            initialPersonnelId={navContext.castPersonnelId}
          />
        );
      case 'crew':
        return (
          <CrewDirectory
            onNavigate={navigateToPage}
            initialSearch={navContext.crewSearch}
            initialShowName={navContext.crewShowName}
          />
        );
      case 'bartenders':
        return <BartendersPage />;
      case 'teacher-management':
        return <TeacherManagement onNavigate={navigateToPage} />;
      case 'director-management':
        return <DirectorManagement onNavigate={navigateToPage} />;
      case 'portal-access':
        return <PortalAccess />;
      case 'class-management':
      case 'classes':
        return <ClassRegistration onNavigate={navigateToPage} />;
      case 'show-management':
      case 'shows':
        return (
          <Shows
            onNavigate={navigateToPage}
            initialDirectorFilter={navContext.directorFilter}
            initialCastMemberFilter={navContext.castMemberFilter}
            initialSearch={navContext.showSearch}
          />
        );
      case 'corporate-gigs':
        return <CorporateGigs />;
      case 'business-metrics':
        return (
          <BusinessMetrics
            onNavigate={navigateToPage}
            initialTab={navContext.metricsTab}
          />
        );
      case 'ticketing':
        return <TicketingManagement />;
      case 'games':
        return (
          <Games
            onNavigate={navigateToPage}
            initialGameId={navContext.gameId}
            initialSearch={navContext.gameSearch}
          />
        );
      case 'workshops':
        return <Workshops />;
      case 'special-guests':
        return <SpecialGuests />;
      case 'inventory':
        return <InventoryPage />;
      case 'data-import':
        return <DataImport />;
      case 'account-recovery':
        return <AccountRecovery />;
      case 'scheduling':
        return <Scheduling />;
      case 'student-directory':
        return <StudentDirectory onNavigateToStudent={(id) => {
          setSelectedStudentId(id);
          navigateToPage('student-profile');
        }} />;
      case 'student-profile':
        return selectedStudentId ? (
          <StudentProfile 
            studentId={selectedStudentId} 
            onBack={() => navigateToPage('student-directory')} 
          />
        ) : <StudentDirectory onNavigateToStudent={(id) => {
          setSelectedStudentId(id);
          navigateToPage('student-profile');
        }} />;
      case 'skills-management':
        return <SkillsManagement />;
      case 'season-planner':
        return <SeasonPlanner />;
      case 'crm-operations':
        return <OperationsCRM initialTab={crmInitialTab} />;
      case 'settings':
        return <Settings />;
      default:
        return (
          <Dashboard
            onNavigate={(page, extra) => {
              if (page === 'crm-operations' && extra?.crmTab) {
                setCrmInitialTab(extra.crmTab);
              }
              navigateToPage(page);
            }}
          />
        );
    }
  };

  if (authLoading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-zinc-50">
        <Loader text="Checking login session..." />
      </div>
    );
  }

  if (authError) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-zinc-50 p-6">
        <div className="max-w-xl bg-white rounded-xl border p-6 shadow-card">
          <h1 className="text-xl font-bold text-gray-900 mb-2">Auth Setup Required</h1>
          <p className="text-sm text-gray-600 mb-2">{authError}</p>
          <p className="text-xs text-gray-500">The Team portal now requires login for all users.</p>
        </div>
      </div>
    );
  }

  if (!sessionUserId) {
    return <Login />;
  }

  if (isPasswordRecovery) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-100 p-6">
        <form
          className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl p-8 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setRecoveryError(null);
            if (recoveryPassword.trim().length < 8) {
              setRecoveryError('Password must be at least 8 characters.');
              return;
            }
            if (recoveryPassword.trim() !== recoveryConfirm.trim()) {
              setRecoveryError('Password confirmation does not match.');
              return;
            }
            setRecoverySaving(true);
            const res = await authService.updatePassword(recoveryPassword);
            setRecoverySaving(false);
            if (!res.success) {
              setRecoveryError(res.error || 'Unable to update password.');
              return;
            }
            setIsPasswordRecovery(false);
            setRecoveryPassword('');
            setRecoveryConfirm('');
            if (typeof window !== 'undefined' && (window.location.hash.includes('type=recovery') || window.location.search.includes('type=recovery'))) {
              window.history.replaceState(window.history.state, '', window.location.pathname);
            }
          }}
        >
          <h1 className="text-xl font-bold text-slate-900">Set New Password</h1>
          <p className="text-sm text-slate-500">Enter a new password (at least 8 characters) for your Team Portal account.</p>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">New Password</label>
            <input
              type="password"
              value={recoveryPassword}
              onChange={(e) => setRecoveryPassword(e.target.value)}
              required
              minLength={8}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Confirm New Password</label>
            <input
              type="password"
              value={recoveryConfirm}
              onChange={(e) => setRecoveryConfirm(e.target.value)}
              required
              minLength={8}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>
          {recoveryError && <p className="text-sm text-red-600">{recoveryError}</p>}
          <button
            type="submit"
            disabled={recoverySaving}
            className="w-full px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {recoverySaving ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      </div>
    );
  }

  if (accessDenied || !userRole) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-zinc-50 p-6">
        <div className="max-w-xl bg-white rounded-xl border p-6 shadow-card">
          <h1 className="text-xl font-bold text-gray-900 mb-2">Access Not Authorized</h1>
          <p className="text-sm text-gray-600 mb-4">
            Your account is signed in, but it is not mapped to an active Team portal role yet.
          </p>
          <button
            onClick={handleSignOut}
            className="px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const effectiveFocusMode: FocusModeId = focusMode ?? 'all';
  const focusConfig = getFocusModeConfig(effectiveFocusMode);
  const currentPageMeta = getPageMeta(currentPage);

  const handleSelectFocus = (nextFocus: FocusModeId) => {
    const wasUnset = focusMode === null;
    setFocusMode(nextFocus);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(TEAM_FOCUS_STORAGE_KEY, nextFocus);
    }
    setIsFocusPickerOpen(false);
    setIsMobileSectionsOpen(false);
    setIsMobileMenuOpen(false);

    const nextConfig = getFocusModeConfig(nextFocus);
    if (wasUnset || (nextFocus !== 'all' && !isPageInFocus(nextFocus, currentPage))) {
      navigateToPage(nextConfig.defaultPage);
    }
  };

  const mobileTopLevelSections = [
    ...TOP_LEVEL_NAV_ITEMS,
    ...UTILITY_NAV_ITEMS,
  ].filter(
    (item) => canAccessPage(userRole, item.id) && isPageInFocus(effectiveFocusMode, item.id)
  );

  const mobileSectionGroups = MANAGEMENT_NAV_GROUPS.map((group) => ({
    label: group.label,
    icon: group.icon,
    pages: group.children.filter(
      (item) => canAccessPage(userRole, item.id) && isPageInFocus(effectiveFocusMode, item.id)
    ),
  })).filter((group) => group.pages.length > 0);

  const handleMobileNavigate = (page: PageType) => {
    if (canAccessPage(userRole, page)) {
      navigateToPage(page);
      setIsMobileSectionsOpen(false);
      setIsMobileActionsOpen(false);
      setIsMobileMenuOpen(false);
    }
  };

  return (
    <div className="flex w-full h-full min-h-0 min-w-0 bg-slate-100 overflow-hidden">
      <Sidebar
        currentPage={currentPage}
        onNavigate={(page) => {
          if (canAccessPage(userRole, page)) navigateToPage(page);
        }}
        roleLabel={userRole}
        currentUserEmail={sessionEmail}
        onSignOut={handleSignOut}
        focusMode={effectiveFocusMode}
        onOpenFocusPicker={() => setIsFocusPickerOpen(true)}
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
      />

      <main className="flex-1 min-h-0 min-w-0 overflow-x-hidden overflow-y-auto pb-20 md:pb-0">
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur px-4 py-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {/* Sidebar toggle button on tablet/landscape */}
            <button
              onClick={() => setIsSidebarCollapsed((prev) => !prev)}
              className="hidden md:inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-100 transition-colors"
              title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                className={`w-4 h-4 transition-transform duration-200 ${isSidebarCollapsed ? 'rotate-180' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
              </svg>
            </button>
            <button
              onClick={handleBackPage}
              disabled={pageHistory.length === 0}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Back
            </button>
            <button
              onClick={() => { window.location.href = HUB_URL; }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Portal Hub
            </button>
            <button
              onClick={() => window.location.reload()}
              className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-700"
            >
              Refresh
            </button>
            <button
              onClick={() => setIsHelpOpen(true)}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 flex items-center gap-1 transition-colors shadow-sm"
              title="Open Portal Help & Explanations"
            >
              <span>💡</span>
              <span className="hidden sm:inline">Help & Guide</span>
            </button>
            <button
              type="button"
              onClick={() => setIsFocusPickerOpen(true)}
              className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 flex items-center gap-1 transition-colors"
              title="Switch Workspace Focus or Show All Tools"
            >
              <span>{focusConfig.icon}</span>
              <span className="hidden sm:inline">Focus: {focusConfig.shortLabel}</span>
            </button>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
            {currentPageMeta.groupLabel && (
              <span className="hidden sm:inline text-slate-400 truncate">
                {currentPageMeta.groupLabel} /
              </span>
            )}
            <span className="font-semibold text-slate-800 truncate flex items-center gap-1">
              <span>{currentPageMeta.icon}</span>
              <span>{currentPageMeta.title}</span>
            </span>
          </div>
        </div>
        <MobileAppBanner portalLabel="JTF Team Portal" />
        {focusMode === null ? (
          <FocusSelector
            currentFocus={null}
            onSelectFocus={handleSelectFocus}
          />
        ) : (
          renderPage()
        )}
      </main>

      {isFocusPickerOpen && (
        <FocusSelector
          currentFocus={focusMode}
          onSelectFocus={handleSelectFocus}
          onClose={() => setIsFocusPickerOpen(false)}
          isModal
        />
      )}

      {/* Contextual Help Drawer */}
      <ContextualHelpDrawer
        guideData={{
          ...TEAM_PORTAL_GUIDE_DATA,
          currentSectionKey: currentPage,
        }}
        isOpen={isHelpOpen}
        onClose={() => setIsHelpOpen(false)}
        onSelectSection={(key) => {
          if (TEAM_PAGE_SET.has(key as PageType)) {
            navigateToPage(key as PageType);
          }
        }}
      />

      {/* Mobile sections sheet for nested navigation */}
      <div
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity md:hidden ${
          (isMobileSectionsOpen || isMobileActionsOpen) ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
        onClick={() => {
          setIsMobileSectionsOpen(false);
          setIsMobileActionsOpen(false);
        }}
        aria-hidden="true"
      />
      <div
        className={`fixed inset-x-0 bottom-16 z-50 max-h-[65vh] overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-4 shadow-2xl transition-transform duration-300 md:hidden ${
          isMobileSectionsOpen ? 'translate-y-0' : 'translate-y-full invisible pointer-events-none'
        }`}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600">Sections</h2>
          <button
            onClick={() => setIsMobileSectionsOpen(false)}
            className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
          >
            Close
          </button>
        </div>

        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base">{focusConfig.icon}</span>
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-blue-600">Current Focus</span>
              <span className="block text-xs font-bold text-slate-900 truncate">{focusConfig.label}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setIsMobileSectionsOpen(false);
              setIsFocusPickerOpen(true);
            }}
            className="rounded-lg bg-white border border-blue-200 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 shrink-0"
          >
            Switch / All
          </button>
        </div>

        {mobileTopLevelSections.length > 0 && (
          <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Quick Access</h3>
            <div className="grid grid-cols-2 gap-2">
              {mobileTopLevelSections.map((item) => (
                <button
                  key={`quick-${item.id}`}
                  onClick={() => handleMobileNavigate(item.id)}
                  className={`rounded-lg px-3 py-2 text-left text-sm ${
                    currentPage === item.id
                      ? 'bg-primary-600 text-white'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span className="mr-2">{item.icon}</span>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3">
          {mobileSectionGroups.map((group) => (
            <section key={group.label} className="rounded-xl border border-slate-200 bg-white p-3">
              <h3 className="mb-2 text-sm font-semibold text-slate-700">
                <span className="mr-2">{group.icon}</span>
                {group.label}
              </h3>
              <div className="grid grid-cols-1 gap-1.5">
                {group.pages.map((item) => (
                  <button
                    key={`group-${group.label}-${item.id}`}
                    onClick={() => handleMobileNavigate(item.id)}
                    className={`rounded-lg px-3 py-2 text-left text-sm ${
                      currentPage === item.id
                        ? 'bg-primary-50 text-primary-700 border border-primary-200'
                        : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                    }`}
                  >
                    <span className="mr-2">{item.icon}</span>
                    {item.label}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      {/* Mobile actions sheet (replaces sidebar usage on phone) */}
      <div
        className={`fixed inset-x-0 bottom-16 z-50 max-h-[55vh] overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-4 shadow-2xl transition-transform duration-300 md:hidden ${
          isMobileActionsOpen ? 'translate-y-0' : 'translate-y-full invisible pointer-events-none'
        }`}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600">Quick Actions</h2>
          <button
            onClick={() => setIsMobileActionsOpen(false)}
            className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
          >
            Close
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">Signed In</p>
          <p className="mt-1 truncate text-sm font-medium text-slate-700">{sessionEmail || 'Team user'}</p>
          <p className="mt-0.5 text-xs uppercase tracking-wide text-slate-500">Role: {userRole}</p>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2">
          <button
            onClick={() => {
              setIsMobileActionsOpen(false);
              setIsHelpOpen(true);
            }}
            className="w-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-left text-sm font-semibold text-amber-900 hover:bg-amber-100"
          >
            <span className="mr-2">💡</span>
            Help & Guide
          </button>
          {canAccessPage(userRole, 'data-import') && (
            <button
              onClick={() => handleMobileNavigate('data-import')}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
            >
              <span className="mr-2">📊</span>
              Spreadsheet Import
            </button>
          )}
          <button
            onClick={handleSignOut}
            className="w-full rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-left text-sm font-medium text-red-700 hover:bg-red-100"
          >
            <span className="mr-2">↩️</span>
            Sign Out
          </button>
        </div>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden">
        <div className="mx-auto grid h-16 max-w-2xl grid-cols-4 px-2">
          <button
            onClick={() => handleMobileNavigate('dashboard')}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium ${
              currentPage === 'dashboard' ? 'text-primary-600' : 'text-slate-500'
            }`}
          >
            <span className="text-base">🏠</span>
            Home
          </button>
          <button
            onClick={() => handleMobileNavigate('scheduling')}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium ${
              currentPage === 'scheduling' ? 'text-primary-600' : 'text-slate-500'
            }`}
          >
            <span className="text-base">📅</span>
            Schedule
          </button>
          <button
            onClick={() => {
              setIsMobileMenuOpen(false);
              setIsMobileSectionsOpen((prev) => !prev);
            }}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium ${
              isMobileSectionsOpen ? 'text-primary-600' : 'text-slate-500'
            }`}
          >
            <span className="text-base">📋</span>
            Sections
          </button>
          <button
            onClick={() => {
              setIsMobileSectionsOpen(false);
              setIsMobileActionsOpen((prev) => !prev);
            }}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium ${
              isMobileActionsOpen ? 'text-primary-600' : 'text-slate-500'
            }`}
            aria-label="Open quick actions"
          >
            <span className="text-base">⚙️</span>
            Actions
          </button>
        </div>
      </nav>
    </div>
  );
};

export default App;

