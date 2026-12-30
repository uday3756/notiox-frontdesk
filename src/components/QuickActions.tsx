import { Link, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import type { FrontdeskFeatureKey } from '~/lib/frontdesk-features'

export type OfferingQuickAction = 'create-offering' | 'create-plan' | 'plans'

type Action = {
  key: string
  label: string
  hint: string
  tone: 'teal' | 'violet' | 'blue' | 'amber' | 'rose' | 'slate'
  feature: FrontdeskFeatureKey
  icon: ReactNode
} & ({ to: '/offerings'; do: OfferingQuickAction } | { to: string; do?: undefined })

const ACTIONS: Action[] = [
  {
    key: 'create-offering',
    label: 'Create offering',
    hint: 'Images, title, price, plans',
    tone: 'teal',
    feature: 'offerings',
    to: '/offerings',
    do: 'create-offering',
    icon: <path d="M12 5v14M5 12h14" />,
  },
  {
    key: 'create-plan',
    label: 'Create plan',
    hint: 'A price you can attach anywhere',
    tone: 'violet',
    feature: 'offerings',
    to: '/offerings',
    do: 'create-plan',
    icon: <path d="M7 4h10l3 4-8 12L4 8l3-4ZM4 8h16" />,
  },
  {
    key: 'plans',
    label: 'View & attach plans',
    hint: 'See every plan and where it is used',
    tone: 'blue',
    feature: 'offerings',
    to: '/offerings',
    do: 'plans',
    icon: <path d="M5 6h14M5 12h14M5 18h9" />,
  },
  {
    key: 'assign',
    label: 'New assignment',
    hint: 'Give clients work with a due date',
    tone: 'amber',
    feature: 'tasks',
    to: '/tasks',
    icon: <path d="M5 12.5 9.5 17 19 7.5" />,
  },
  {
    key: 'invite',
    label: 'Invite with a code',
    hint: 'Create a join code for clients',
    tone: 'rose',
    feature: 'codes',
    to: '/codes',
    icon: <path d="M8 7 3.5 12 8 17M16 7l4.5 5L16 17" />,
  },
  {
    key: 'email',
    label: 'Write an email',
    hint: 'Attach an offering link',
    tone: 'blue',
    feature: 'email',
    to: '/email',
    icon: <path d="M4 6.5h16v11H4zM4.5 7l7.5 5.5L19.5 7" />,
  },
  {
    key: 'calendar',
    label: 'Open calendar',
    hint: 'Sessions and bookings',
    tone: 'teal',
    feature: 'calendar',
    to: '/calendar',
    icon: <path d="M5 6h14v13H5zM5 10h14M9 4v4M15 4v4" />,
  },
  {
    key: 'storefront',
    label: 'Edit storefront',
    hint: 'Your public website',
    tone: 'slate',
    feature: 'storefront',
    to: '/storefront',
    icon: <path d="M4 9.5 5.6 5h12.8L20 9.5M4 9.5h16v9.5H4zM10 19v-5h4v5" />,
  },
]

export function QuickActions() {
  const features = useFrontdeskFeatures()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [open, setOpen] = useState(false)
  const closeTimer = useRef<number | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const pointerType = useRef('mouse')
  const refocusing = useRef(false)

  const ready = features.status === 'ready' || features.status === 'error'
  const actions = ACTIONS.filter((a) => !ready || features.isEnabled(a.feature))

  function show() {
    if (closeTimer.current) window.clearTimeout(closeTimer.current)
    setOpen(true)
  }
  function hideSoon() {
    if (closeTimer.current) window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setOpen(false), 180)
  }

  useEffect(() => setOpen(false), [pathname])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        // Handled here, so a panel open behind the menu stays open.
        e.preventDefault()
        setOpen(false)
        refocusing.current = true
        rootRef.current?.querySelector<HTMLButtonElement>('.nx-qa-fab')?.focus()
        refocusing.current = false
      }
    }
    function onDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  if (actions.length === 0) return null

  return (
    <div
      ref={rootRef}
      className={`nx-qa${open ? ' nx-qa-open' : ''}`}
      // A tap also fires hover and focus events first. Opening on those would let the
      // tap's own click close the menu again, so only a real mouse or the keyboard counts.
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') show()
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') hideSoon()
      }}
      onFocus={(e) => {
        if (!refocusing.current && e.target.matches(':focus-visible')) show()
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hideSoon()
      }}
    >
      <div className="nx-qa-menu" id="nx-quick-actions" role="menu" aria-label="Quick actions" hidden={!open}>
        <div className="nx-qa-menu-head">Quick actions</div>
        {actions.map((a) => (
          <Link
            key={a.key}
            role="menuitem"
            className="nx-qa-item"
            {...(a.do ? { to: '/offerings' as const, search: { do: a.do } } : { to: a.to })}
            onClick={() => setOpen(false)}
          >
            <span className={`nx-qa-icon nx-qa-tone-${a.tone}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                {a.icon}
              </svg>
            </span>
            <span className="nx-qa-text">
              <strong>{a.label}</strong>
              <small>{a.hint}</small>
            </span>
          </Link>
        ))}
      </div>
      <button
        type="button"
        className="nx-qa-fab"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="nx-quick-actions"
        onPointerDown={(e) => {
          pointerType.current = e.pointerType
        }}
        onClick={() => {
          if (pointerType.current === 'mouse') show()
          else setOpen((v) => !v)
          pointerType.current = 'mouse'
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span>Quick actions</span>
      </button>
    </div>
  )
}
