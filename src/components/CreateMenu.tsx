import { Link } from '@tanstack/react-router'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import { useDismiss } from '~/components/useDismiss'
import type { FrontdeskFeatureKey } from '~/lib/frontdesk-features'

export type OfferingQuickAction = 'create-offering' | 'create-plan' | 'plans'

type Action = {
  label: string
  hint: string
  tone: 'teal' | 'violet' | 'blue' | 'amber' | 'rose' | 'slate'
  feature: FrontdeskFeatureKey
  icon: ReactNode
} & ({ to: '/offerings'; do: OfferingQuickAction } | { to: string; do?: undefined })

const ACTIONS: Action[] = [
  {
    label: 'New offering',
    hint: 'Images, title, price, plans',
    tone: 'teal',
    feature: 'offerings',
    to: '/offerings',
    do: 'create-offering',
    icon: <path d="M4 7h16v12H4zM8 7V5h8v2" />,
  },
  {
    label: 'New plan',
    hint: 'A price you can attach anywhere',
    tone: 'violet',
    feature: 'offerings',
    to: '/offerings',
    do: 'create-plan',
    icon: <path d="M7 4h10l3 4-8 12L4 8l3-4ZM4 8h16" />,
  },
  {
    label: 'New booking',
    hint: 'Book a session for someone',
    tone: 'blue',
    feature: 'offerings',
    to: '/book',
    icon: <path d="M5 6h14v13H5zM5 10h14M9 4v4M15 4v4" />,
  },
  {
    label: 'New assignment',
    hint: 'Give work with a due date',
    tone: 'amber',
    feature: 'tasks',
    to: '/tasks',
    icon: <path d="M5 12.5 9.5 17 19 7.5" />,
  },
  {
    label: 'Invite with a code',
    hint: 'Create a join code',
    tone: 'rose',
    feature: 'codes',
    to: '/codes',
    icon: <path d="M8 7 3.5 12 8 17M16 7l4.5 5L16 17" />,
  },
  {
    label: 'Write an email',
    hint: 'Attach an offering link',
    tone: 'slate',
    feature: 'email',
    to: '/email',
    icon: <path d="M4 6.5h16v11H4zM4.5 7l7.5 5.5L19.5 7" />,
  },
]

/** The one place to start something new. `id` keeps the sidebar and phone copies apart. */
export function CreateMenu({ id }: { id: string }) {
  const features = useFrontdeskFeatures()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, close, root)

  const ready = features.status === 'ready' || features.status === 'error'
  const actions = ACTIONS.filter((a) => !ready || features.isEnabled(a.feature))
  if (actions.length === 0) return null

  return (
    <div ref={root} className="nx-create">
      <button
        type="button"
        className="nx-create-btn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span>Create</span>
      </button>
      <div id={id} className="nx-create-menu" hidden={!open}>
        {actions.map((a) => (
          <Link
            key={a.label}
            className="nx-create-item"
            {...(a.do ? { to: '/offerings' as const, search: { do: a.do } } : { to: a.to })}
            onClick={close}
          >
            <span className={`nx-create-icon nx-tone-${a.tone}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                {a.icon}
              </svg>
            </span>
            <span className="nx-create-text">
              <strong>{a.label}</strong>
              <small>{a.hint}</small>
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}
