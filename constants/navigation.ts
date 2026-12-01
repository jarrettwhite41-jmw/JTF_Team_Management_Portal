import { NavigationItem, PageType, PortalAccessRole } from '../types';

export interface NavGroup {
  id: string;
  label: string;
  icon: string;
  defaultPage: PageType;
  children: NavigationItem[];
}

export interface PageMeta {
  title: string;
  subtitle?: string;
  groupLabel?: string;
  icon: string;
}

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
