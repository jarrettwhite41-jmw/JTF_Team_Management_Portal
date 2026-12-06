import { NavigationItem, PageType, PortalAccessRole } from '../types';

export type FocusModeId = 'shows' | 'classes' | 'ops' | 'people' | 'all';

export interface FocusModeConfig {
  id: FocusModeId;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
  defaultPage: PageType;
  allowedPages: PageType[] | 'all';
}

export interface NavGroup {
  id: string;
  label: string;
  icon: string;
  defaultPage: PageType;
  children: NavigationItem[];
}

export interface PageMeta {
  title: string;
  groupLabel?: string;
  icon: string;
}

export const FOCUS_MODES: FocusModeConfig[] = [
  {
    id: 'shows',
    label: 'Shows & Production',
    shortLabel: 'Shows',
    icon: '🎭',
    description: 'Regular shows, JTF Presents, Student Shows, cast & crew, bartenders, ticketing, games, and stage analytics.',
    defaultPage: 'show-management',
    allowedPages: [
      'dashboard',
      'business-metrics',
      'scheduling',
      'show-management',
      'shows',
      'corporate-gigs',
      'ticketing',
      'crew',
      'cast',
      'bartenders',
      'games',
      'director-management',
    ],
  },
  {
    id: 'classes',
    label: 'Classes & Conservatory',
    shortLabel: 'Classes',
    icon: '📘',
    description: 'Class offerings, substitutes, teaching & sub logs, student directory, season planner, workshops, and curriculum.',
    defaultPage: 'class-management',
    allowedPages: [
      'dashboard',
      'business-metrics',
      'scheduling',
      'season-planner',
      'class-management',
      'classes',
      'student-directory',
      'student-profile',
      'workshops',
      'skills-management',
      'teacher-management',
      'special-guests',
    ],
  },
  {
    id: 'ops',
    label: 'Ops & Revenue (CRM)',
    shortLabel: 'Ops & CRM',
    icon: '🏢',
    description: 'Theater CRM, inquiries, rentals, refunds, space scheduling, insights, and inventory.',
    defaultPage: 'crm-operations',
    allowedPages: [
      'dashboard',
      'scheduling',
      'crm-operations',
      'business-metrics',
      'ticketing',
      'corporate-gigs',
      'inventory',
    ],
  },
  {
    id: 'people',
    label: 'People & Admin',
    shortLabel: 'People & Admin',
    icon: '👥',
    description: 'Company roster, instructors, directors, guest artists, user logins, imports, and settings.',
    defaultPage: 'personnel-management',
    allowedPages: [
      'dashboard',
      'personnel-management',
      'personnel',
      'teacher-management',
      'director-management',
      'special-guests',
      'portal-access',
      'data-import',
      'settings',
      'account-recovery',
    ],
  },
  {
    id: 'all',
    label: 'All Tools',
    shortLabel: 'All Tools',
    icon: '🧰',
    description: 'Show every section across Shows, Classes, CRM, People, and Admin.',
    defaultPage: 'dashboard',
    allowedPages: 'all',
  },
];

export const getFocusModeConfig = (focusId: FocusModeId): FocusModeConfig =>
  FOCUS_MODES.find((f) => f.id === focusId) ?? FOCUS_MODES[FOCUS_MODES.length - 1];

export const isPageInFocus = (focusId: FocusModeId, page: PageType): boolean => {
  const config = getFocusModeConfig(focusId);
  if (config.allowedPages === 'all') return true;
  return config.allowedPages.includes(page);
};

export const canAccessPage = (role: PortalAccessRole | null | undefined, page: PageType): boolean => {
  if (!role) return false;
  if (role === 'admin' || role === 'manager') return true;
  if (role === 'director') {
    return [
      'dashboard',
      'scheduling',
      'crm-operations',
      'show-management',
      'shows',
      'ticketing',
      'crew',
      'cast',
      'special-guests',
      'director-management',
    ].includes(page);
  }
  if (role === 'teacher') {
    return [
      'dashboard',
      'scheduling',
      'crm-operations',
      'class-management',
      'classes',
      'student-directory',
      'student-profile',
      'teacher-management',
      'workshops',
      'skills-management',
    ].includes(page);
  }
  if (role === 'cast') {
    return ['dashboard', 'scheduling', 'cast', 'shows', 'show-management'].includes(page);
  }
  if (role === 'student') {
    return page === 'dashboard';
  }
  return page === 'dashboard';
};

export const TOP_LEVEL_NAV_ITEMS: NavigationItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '📊' },
  { id: 'business-metrics', label: 'Insights & Metrics', icon: '📈' },
  { id: 'scheduling', label: 'Schedule', icon: '📅' },
  { id: 'crm-operations', label: 'Theater CRM & Ops', icon: '🏢' },
  { id: 'inventory', label: 'Inventory', icon: '📦' },
];

export const MANAGEMENT_NAV_GROUPS: NavGroup[] = [
  {
    id: 'show-management',
    label: 'Shows & Production',
    icon: '🎭',
    defaultPage: 'show-management',
    children: [
      { id: 'show-management', label: 'Shows', icon: '🎬' },
      { id: 'corporate-gigs', label: 'Corporate Gigs', icon: '💼' },
      { id: 'ticketing', label: 'Ticketing & Sales', icon: '🎟️' },
      { id: 'crew', label: 'Crew Assignments', icon: '🛠️' },
      { id: 'cast', label: 'Cast Management', icon: '🎭' },
      { id: 'bartenders', label: 'Bartender Management', icon: '🍺' },
      { id: 'games', label: 'Games', icon: '🎲' },
    ],
  },
  {
    id: 'people-management',
    label: 'People & Staffing',
    icon: '👥',
    defaultPage: 'personnel-management',
    children: [
      { id: 'personnel-management', label: 'Company Roster', icon: '🗂️' },
      { id: 'teacher-management', label: 'Instructors', icon: '🧑‍🏫' },
      { id: 'director-management', label: 'Show Directors', icon: '🎬' },
      { id: 'special-guests', label: 'Guest Artists', icon: '🎤' },
      { id: 'portal-access', label: 'User Roles & Logins', icon: '🔐' },
      { id: 'settings', label: 'Settings', icon: '⚙️' },
      { id: 'account-recovery', label: 'Account Help', icon: '🔧' },
    ],
  },
  {
    id: 'class-management',
    label: 'Classes & Conservatory',
    icon: '📘',
    defaultPage: 'class-management',
    children: [
      { id: 'season-planner', label: 'Season & Curriculum Planner', icon: '🗓️' },
      { id: 'class-management', label: 'Class Offerings', icon: '📘' },
      { id: 'student-directory', label: 'Student Directory', icon: '🎓' },
      { id: 'workshops', label: 'Workshops', icon: '🧠' },
      { id: 'skills-management', label: 'Curriculum & Skills', icon: '⭐' },
    ],
  },
];

export const UTILITY_NAV_ITEMS: NavigationItem[] = [
  { id: 'data-import', label: 'Spreadsheet Import', icon: '📊' },
];

export const getPageMeta = (page: PageType): PageMeta => {
  const normalized: PageType =
    page === 'shows'
      ? 'show-management'
      : page === 'classes'
      ? 'class-management'
      : page === 'personnel'
      ? 'personnel-management'
      : page;

  if (normalized === 'student-profile') {
    return {
      title: 'Student Profile',
      groupLabel: 'Classes & Conservatory',
      icon: '🎓',
    };
  }

  const top = TOP_LEVEL_NAV_ITEMS.find((item) => item.id === normalized);
  if (top) {
    return { title: top.label, groupLabel: 'Overview', icon: top.icon };
  }

  for (const group of MANAGEMENT_NAV_GROUPS) {
    const child = group.children.find((item) => item.id === normalized);
    if (child) {
      return { title: child.label, groupLabel: group.label, icon: child.icon };
    }
  }

  const util = UTILITY_NAV_ITEMS.find((item) => item.id === normalized);
  if (util) {
    return { title: util.label, groupLabel: 'Tools', icon: util.icon };
  }

  return {
    title: page.replace(/-/g, ' '),
    icon: '📄',
  };
};
