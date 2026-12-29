import { Link, useRouterState } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useAssistantSession } from '~/components/AssistantSession'
import { useDesk } from '~/components/DeskProvider'
import { FloatingAssistant } from '~/components/FloatingAssistant'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import { QuickActions } from '~/components/QuickActions'
import { canUseAssistant } from '~/lib/desk'
import type { FrontdeskFeatureKey } from '~/lib/frontdesk-features'

const BASE_TABS = [
  { to: '/dashboard', label: 'Home', icon: IconHome, feature: 'dashboard' as const },
  {
    to: '/clients',
    labelKey: 'people' as const,
    label: 'Clients',
    icon: IconPeople,
    feature: 'clients' as const,
  },
  { to: '/tasks', label: 'Assignments', icon: IconTasks, feature: 'tasks' as const },
  { to: '/offerings', label: 'Offerings', icon: IconOffer, feature: 'offerings' as const },
  { to: '/bookings', label: 'Bookings', icon: IconTicket, feature: 'offerings' as const },
  {
    to: '/storefront',
    label: 'Storefront',
    icon: IconStore,
    feature: 'storefront' as const,
  },
  { to: '/calendar', label: 'Calendar', icon: IconCal, feature: 'calendar' as const },
  { to: '/codes', label: 'Codes', icon: IconCode, feature: 'codes' as const },
  { to: '/email', label: 'Email', icon: IconMail, feature: 'email' as const },
  { to: '/settings', label: 'Settings', icon: IconGear, feature: 'settings' as const },
] as const satisfies ReadonlyArray<{
  to: string
  label: string
  icon: (props: { active: boolean }) => ReactNode
  feature: FrontdeskFeatureKey
  labelKey?: 'people'
}>

/** Front Desk: CRM, assignments and bookings; nothing that creates catalog or site content. */
const DESK_TABS = [
  { to: '/book', label: 'Book', icon: IconBook, feature: 'offerings' as const },
  { to: '/bookings', label: 'Bookings', icon: IconTicket, feature: 'offerings' as const },
  {
    to: '/clients',
    labelKey: 'people' as const,
    label: 'Clients',
    icon: IconPeople,
    feature: 'clients' as const,
  },
  { to: '/tasks', label: 'Assignments', icon: IconTasks, feature: 'tasks' as const },
] as const

function tabActive(pathname: string, to: string) {
  if (to === '/dashboard') return pathname === '/dashboard' || pathname === '/'
  return pathname === to || pathname.startsWith(`${to}/`)
}

export function AppShell({
  children,
  brand = 'NotioX Front Desk',
  subtitle,
  peopleLabel,
}: {
  children: ReactNode
  brand?: string
  subtitle?: string
  /** Plural label for the people tab (patients, students, …). */
  peopleLabel?: string
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const features = useFrontdeskFeatures()
  const desk = useDesk()
  const assistant = useAssistantSession()
  const people =
    peopleLabel || (features.status === 'ready' ? features.session.peopleLabel : 'Clients')
  const tabs = desk.isDesk ? DESK_TABS : BASE_TABS

  return (
    <div className={assistant.taskLabel ? 'nx-shell nx-shell-task' : 'nx-shell'}>
      {assistant.taskLabel ? (
        <div className="nx-task-glass" role="status">
          <span>{assistant.taskLabel}</span>
        </div>
      ) : null}
      <header className="nx-topbar">
        <div className="nx-topbar-lead">
          <div>
            <div className="nx-topbar-brand">{brand}</div>
            {subtitle ? <div className="nx-topbar-sub">{subtitle}</div> : null}
          </div>
          {desk.role === 'owner' ? (
            <div className="nx-ins-range nx-mode-switch" role="group" aria-label="Mode">
              {(
                [
                  ['desk', 'Front Desk'],
                  ['admin', 'Dashboard'],
                ] as const
              ).map(([id, label]) => {
                const active = (id === 'desk') === desk.isDesk
                return (
                  <button
                    key={id}
                    type="button"
                    className={active ? 'nx-ins-range-active' : undefined}
                    aria-pressed={active}
                    onClick={() => desk.setMode(id)}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
        <div className="nx-topbar-actions">
          {desk.role === 'staff' ? (
            <span className="nx-badge nx-badge-active">Front Desk · {desk.staffName}</span>
          ) : null}
          <button type="button" className="nx-topbar-signout" onClick={() => void desk.leave()}>
            {desk.shared ? 'Lock' : 'Sign out'}
          </button>
        </div>
      </header>

      <main className="nx-main">{children}</main>

      {desk.isDesk ? null : <QuickActions />}

      {canUseAssistant(desk.role) ? <FloatingAssistant /> : null}

      <nav className="nx-tabbar" aria-label="Primary">
        {tabs.map((tab) => {
          const active = tabActive(pathname, tab.to)
          const Icon = tab.icon
          const label = 'labelKey' in tab && tab.labelKey === 'people' ? people : tab.label
          const locked =
            (features.status === 'ready' || features.status === 'error') &&
            !features.isEnabled(tab.feature)
          const className = [
            'nx-tab',
            active ? 'nx-tab-active' : '',
            locked ? 'nx-tab-locked' : '',
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <Link
              key={tab.to}
              to={tab.to}
              className={className}
              aria-current={active ? 'page' : undefined}
              aria-label={locked ? `${label} (locked)` : label}
              title={locked ? 'Locked — contact admin' : undefined}
            >
              <Icon active={active} />
              <span>{label}</span>
            </Link>
          )
        })}
      </nav>
    </div>
  )
}

function IconHome({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5Z"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconPeople({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="9" cy="8" r="3.2" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} />
      <path
        d="M3.5 19c.6-3 2.8-4.5 5.5-4.5S14 16 14.5 19"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinecap="round"
      />
      <circle cx="17" cy="9" r="2.4" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} />
      <path
        d="M16 14.5c2 .2 3.6 1.4 4.2 4.5"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinecap="round"
      />
    </svg>
  )
}

function IconTasks({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect
        x="4"
        y="4"
        width="16"
        height="16"
        rx="3"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
      />
      <path
        d="m8 12 2.5 2.5L16 9"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconCode({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M8 7 3.5 12 8 17M16 7l4.5 5L16 17M13 5l-2 14"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconMail({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect
        x="3.5"
        y="5.5"
        width="17"
        height="13"
        rx="2.5"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
      />
      <path
        d="m5 8 7 5 7-5"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconGear({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} />
      <path
        d="M12 3.5v2.2M12 18.3v2.2M4.8 7.2l1.9 1.1M17.3 15.7l1.9 1.1M4.8 16.8l1.9-1.1M17.3 8.3l1.9-1.1"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinecap="round"
      />
    </svg>
  )
}

function IconOffer({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 7h16v12H4zM8 7V5h8v2"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconStore({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 9.5 5.6 4.5h12.8L20 9.5M4 9.5h16M4 9.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9.5"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M9.5 20v-5.5h5V20"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconCal({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="4" y="5" width="16" height="15" rx="2" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} />
      <path d="M8 3v4M16 3v4M4 10h16" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} strokeLinecap="round" />
    </svg>
  )
}

function IconBook({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} />
      <path d="M12 8v8M8 12h8" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} strokeLinecap="round" />
    </svg>
  )
}

function IconTicket({ active }: { active: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4V7ZM14 7v10"
        stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.7}
        strokeLinejoin="round"
      />
    </svg>
  )
}
