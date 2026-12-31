import type { FrontdeskFeatureKey } from '~/lib/frontdesk-features'

export type NavPage = { to: string; label: string; feature: FrontdeskFeatureKey }

/** One menu entry. Two pages that answer the same question share an entry and get tabs. */
export type NavItem = {
  key: string
  label: string
  /** Label follows the practice: clients, patients, students… */
  people?: boolean
  pages: [NavPage, ...NavPage[]]
  /** Other paths that belong to this entry. */
  also?: string[]
}

const clients: NavPage = { to: '/clients', label: 'Clients', feature: 'clients' }
const bookings: NavPage = { to: '/bookings', label: 'Bookings', feature: 'offerings' }
const tasks: NavItem = {
  key: 'tasks',
  label: 'Assignments',
  pages: [{ to: '/tasks', label: 'Assignments', feature: 'tasks' }],
}

export const ADMIN_NAV: NavItem[] = [
  {
    key: 'home',
    label: 'Today',
    pages: [
      { to: '/dashboard', label: 'Today', feature: 'dashboard' },
      { to: '/insights', label: 'Details', feature: 'dashboard' },
    ],
  },
  {
    key: 'clients',
    label: 'Clients',
    people: true,
    pages: [clients, { to: '/codes', label: 'Invite codes', feature: 'codes' }],
  },
  tasks,
  {
    key: 'schedule',
    label: 'Schedule',
    pages: [{ to: '/calendar', label: 'Calendar', feature: 'calendar' }, bookings],
    also: ['/book'],
  },
  {
    key: 'offerings',
    label: 'Offerings',
    pages: [{ to: '/offerings', label: 'Offerings', feature: 'offerings' }],
  },
  {
    key: 'website',
    label: 'Website',
    pages: [{ to: '/storefront', label: 'Website', feature: 'storefront' }],
  },
  { key: 'email', label: 'Email', pages: [{ to: '/email', label: 'Email', feature: 'email' }] },
  { key: 'settings', label: 'Settings', pages: [{ to: '/settings', label: 'Settings', feature: 'settings' }] },
]

/** Front Desk: CRM, assignments and bookings; nothing that creates catalog or site content. */
export const DESK_NAV: NavItem[] = [
  { key: 'book', label: 'Book', pages: [{ to: '/book', label: 'Book', feature: 'offerings' }] },
  { key: 'bookings', label: 'Bookings', pages: [bookings] },
  { key: 'clients', label: 'Clients', people: true, pages: [clients] },
  tasks,
]

/** Entries that fit on the phone bar. Everything else is one tap further, under More. */
export const PHONE_BAR = { admin: ['home', 'clients', 'schedule'], desk: ['book', 'bookings', 'clients', 'tasks'] }

export function onPage(pathname: string, to: string) {
  if (to === '/dashboard') return pathname === '/dashboard' || pathname === '/'
  return pathname === to || pathname.startsWith(`${to}/`)
}

export function navItemActive(item: NavItem, pathname: string) {
  return item.pages.some((p) => onPage(pathname, p.to)) || (item.also ?? []).some((to) => onPage(pathname, to))
}
