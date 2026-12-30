import { Link, useRouterState } from '@tanstack/react-router'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { AssistantPanel } from '~/components/AssistantPanel'
import { useAssistantSession } from '~/components/AssistantSession'
import { BinDrawer } from '~/components/BinDrawer'
import { useBin } from '~/components/BinProvider'
import { CreateMenu } from '~/components/CreateMenu'
import { useDesk } from '~/components/DeskProvider'
import { DolphinMark } from '~/components/DolphinMark'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import { LookPicker, LookToggle } from '~/components/LookPicker'
import {
  IconBin,
  IconBook,
  IconCal,
  IconGear,
  IconHome,
  IconMail,
  IconMore,
  IconOffer,
  IconPeople,
  IconStore,
  IconTasks,
  IconTicket,
} from '~/components/nav-icons'
import { useDismiss } from '~/components/useDismiss'
import { WaterScene } from '~/components/WaterScene'
import { canUseAssistant } from '~/lib/desk'
import { ADMIN_NAV, DESK_NAV, PHONE_BAR, navItemActive, onPage, type NavItem } from '~/lib/nav'

const ICONS: Record<string, (props: { active: boolean }) => ReactNode> = {
  home: IconHome,
  clients: IconPeople,
  tasks: IconTasks,
  schedule: IconCal,
  offerings: IconOffer,
  website: IconStore,
  email: IconMail,
  settings: IconGear,
  book: IconBook,
  bookings: IconTicket,
}

export function AppShell({
  children,
  peopleLabel,
}: {
  children: ReactNode
  /** Plural label for the people entry (patients, students, …). */
  peopleLabel?: string
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const features = useFrontdeskFeatures()
  const desk = useDesk()
  const assistant = useAssistantSession()
  const bin = useBin()
  const [moreOpen, setMoreOpen] = useState(false)
  const phoneRef = useRef<HTMLDivElement>(null)
  const closeMore = useCallback(() => setMoreOpen(false), [])
  useDismiss(moreOpen, closeMore, phoneRef)

  const session = features.status === 'ready' ? features.session : null
  const people = peopleLabel || session?.peopleLabel || 'Clients'
  const brand = session?.brandName || 'NotioX Front Desk'
  const nav = desk.isDesk ? DESK_NAV : ADMIN_NAV
  const canAsk = canUseAssistant(desk.role)
  const phoneBar = desk.isDesk ? PHONE_BAR.desk : PHONE_BAR.admin
  const inBar = nav.filter((item) => phoneBar.includes(item.key))
  const inMore = nav.filter((item) => !phoneBar.includes(item.key))
  const current = nav.find((item) => navItemActive(item, pathname))
  const leaveLabel = desk.shared ? 'Lock' : 'Sign out'

  const locked = (feature: NavItem['pages'][number]['feature']) =>
    (features.status === 'ready' || features.status === 'error') && !features.isEnabled(feature)

  const entry = (item: NavItem, className: string) => {
    const active = item === current
    const Icon = ICONS[item.key]!
    const label = item.people ? people : item.label
    // An entry with two pages opens the first one this account can use.
    const page = item.pages.find((p) => !locked(p.feature)) ?? item.pages[0]
    const off = locked(page.feature)
    return (
      <Link
        key={item.key}
        to={page.to}
        className={`${className}${active ? ' nx-nav-on' : ''}${off ? ' nx-nav-locked' : ''}`}
        aria-current={active ? 'page' : undefined}
        aria-label={off ? `${label} (locked)` : undefined}
        title={off ? 'Locked — contact admin' : label}
        onClick={closeMore}
      >
        <Icon active={active} />
        <span>{label}</span>
      </Link>
    )
  }

  const ask = (className: string) => (
    <button
      type="button"
      className={`${className}${assistant.panelOpen ? ' nx-nav-on' : ''}`}
      data-ask
      aria-expanded={assistant.panelOpen}
      onClick={() => {
        closeMore()
        assistant.setPanelOpen(!assistant.panelOpen)
      }}
    >
      <DolphinMark size={30} />
      <span>Ask</span>
      {assistant.unread ? <i className="nx-ask-dot" role="img" aria-label="New answer" /> : null}
    </button>
  )

  const hasBin = !desk.isDesk && (features.isEnabled('offerings') || features.isEnabled('storefront'))
  const binButton = hasBin ? (
    <button
      type="button"
      className="nx-side-item"
      aria-expanded={bin.open}
      onClick={() => {
        closeMore()
        bin.setOpen(!bin.open)
      }}
    >
      <IconBin active={bin.open} />
      <span>Bin</span>
    </button>
  ) : null

  const modeSwitch =
    desk.role === 'owner' ? (
      <div className="nx-ins-range nx-mode-switch" role="group" aria-label="Mode">
        {(
          [
            ['admin', 'Dashboard'],
            ['desk', 'Front Desk'],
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
    ) : null

  const brandBlock = (
    <div className="nx-brand">
      <strong>{brand}</strong>
      {desk.role === 'staff' ? <span>Front Desk · {desk.staffName}</span> : null}
    </div>
  )

  const shellClass = [
    'nx-shell',
    pathname.startsWith('/storefront') ? 'nx-shell-wide' : '',
    canAsk && assistant.panelOpen ? 'nx-shell-ask' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className={shellClass}>
      <a className="nx-skip" href="#main">
        Skip to the page
      </a>
      <WaterScene />

      <div className="nx-side-wrap">
        <div className="nx-side">
          {brandBlock}
          {modeSwitch}
          {desk.isDesk ? null : <CreateMenu id="create-side" />}
          {canAsk ? ask('nx-side-item nx-side-ask') : null}
          <nav className="nx-side-nav" aria-label="Main menu">
            {nav.map((item) => entry(item, 'nx-side-item'))}
          </nav>
          <div className="nx-side-foot">
            {binButton}
            <LookToggle className="nx-side-item nx-look-toggle" />
            <button type="button" className="nx-side-item" onClick={() => void desk.leave()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M10 4.5H5.5v15H10M14 8l4 4-4 4M18 12H9.5" />
              </svg>
              <span>{leaveLabel}</span>
            </button>
          </div>
        </div>
      </div>

      <header className="nx-topbar">
        {brandBlock}
        {desk.isDesk ? null : <CreateMenu id="create-top" />}
        <button type="button" className="nx-topbar-signout" onClick={() => void desk.leave()}>
          {leaveLabel}
        </button>
      </header>

      <main className="nx-main" id="main" tabIndex={-1}>
        {current && current.pages.length > 1 && current.pages.some((p) => p.to === pathname) ? (
          <nav className="nx-subnav" aria-label={current.people ? people : current.label}>
            {current.pages.map((p) => {
              const active = onPage(pathname, p.to)
              return (
                <Link
                  key={p.to}
                  to={p.to}
                  className={`${active ? 'active' : ''}${locked(p.feature) ? ' nx-nav-locked' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  {p.to === '/clients' ? people : p.label}
                </Link>
              )
            })}
          </nav>
        ) : null}
        {children}
      </main>

      {canAsk ? (
        <AssistantPanel
          screen={current?.key}
          screenLabel={current ? (current.people ? people : current.label) : 'Front Desk'}
        />
      ) : null}

      {bin.open && hasBin ? <BinDrawer /> : null}

      <div ref={phoneRef}>
        <div className="nx-more-sheet" id="nx-more" hidden={!moreOpen}>
          {inMore.length ? (
            <nav aria-label="More screens">{inMore.map((item) => entry(item, 'nx-side-item'))}</nav>
          ) : null}
          {binButton}
          {desk.isDesk && canAsk ? ask('nx-side-item') : null}
          {modeSwitch}
          <LookPicker />
        </div>
        <nav className="nx-tabbar" aria-label="Phone menu">
          {inBar.slice(0, 2).map((item) => entry(item, 'nx-tab'))}
          {!desk.isDesk && canAsk ? ask('nx-tab') : null}
          {inBar.slice(2).map((item) => entry(item, 'nx-tab'))}
          <button
            type="button"
            className={`nx-tab${moreOpen || (current && inMore.includes(current)) ? ' nx-nav-on' : ''}`}
            aria-expanded={moreOpen}
            aria-controls="nx-more"
            onClick={() => setMoreOpen((v) => !v)}
          >
            <IconMore active={moreOpen} />
            <span>More</span>
          </button>
        </nav>
      </div>
    </div>
  )
}
