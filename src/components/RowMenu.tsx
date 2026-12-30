import { useCallback, useId, useRef, useState } from 'react'
import { useDismiss } from '~/components/useDismiss'

export type RowMenuItem = { label: string; danger?: boolean; disabled?: boolean; onPick: () => void }

/** Three dots that open what can be done with one thing. Always visible, so touch screens have it too. */
export function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, close, root)
  return (
    <div ref={root} className="nx-row-menu">
      <button type="button" className="nx-row-menu-btn" aria-label={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="19" cy="12" r="1.9" />
        </svg>
      </button>
      <div id={id} className="nx-row-menu-list" hidden={!open}>
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            className={item.danger ? 'nx-row-menu-danger' : undefined}
            disabled={item.disabled}
            onClick={() => {
              close()
              item.onPick()
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  )
}
