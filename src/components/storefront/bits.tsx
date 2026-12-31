import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

const PATHS = {
  back: 'M14.5 5.5 8 12l6.5 6.5',
  close: 'm6 6 12 12M18 6 6 18',
  copy: 'M9 9h10v10H9zM15 9V5H5v10h4',
  delete: 'M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7M10.5 10.5v5.5M13.5 10.5v5.5',
  desktop: 'M3.5 5h17v11h-17zM9 20h6M12 16v4',
  down: 'm6.5 9.5 5.5 5.5 5.5-5.5',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  hidden: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-3 3.7M6.6 6.6C3.9 8.4 2.5 12 2.5 12S6 19 12 19a9.6 9.6 0 0 0 4.3-1',
  look: 'M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7ZM12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6Z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  open: 'M13.5 5H19v5.5M19 5l-8 8M10 5.5H5.5v13h13V14',
  page: 'M6 3.5h8l4 4v13H6zM14 3.5v4h4',
  phone: 'M7.5 3.5h9v17h-9zM11 17.5h2',
  plus: 'M12 5v14M5 12h14',
  redo: 'm15 5.5 4.5 4.5-4.5 4.5M19 10h-8.5a5 5 0 0 0 0 10H14',
  reload: 'M19 12a7 7 0 1 1-2.2-5.1M19 4.5V8h-3.5',
  right: 'm9.5 6.5 5.5 5.5-5.5 5.5',
  tablet: 'M5.5 3.5h13v17h-13zM11 17.5h2',
  tick: 'm5 12.5 4.5 4.5L19 7.5',
  undo: 'M9 5.5 4.5 10 9 14.5M5 10h8.5a5 5 0 0 1 0 10H10',
  up: 'm6.5 14.5 5.5-5.5 5.5 5.5',
  words: 'M4.5 18.5 6 14 15.5 4.5l3 3L9 17zM13.5 6.5l3 3',
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }) {
  const dots = name === 'grip' || name === 'more'
  return (
    <svg className="nx-sb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={dots ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  )
}

export function IconBtn({ icon, label, ...rest }: { icon: IconName; label: string; disabled?: boolean; pressed?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="nx-sb-icon-btn" aria-label={label} title={label} aria-pressed={rest.pressed} disabled={rest.disabled} onClick={rest.onClick}>
      <Icon name={icon} />
    </button>
  )
}

/** Something in the preview was pressed: the browser does not tell open menus about that. */
export const closePops = () => document.querySelectorAll<HTMLElement>('.nx-sb-pop:popover-open').forEach((pop) => pop.hidePopover())

/** A button that opens a small panel over everything, so no scrolling list can cut it off. */
export function Pop({
  label,
  button,
  className,
  popClass = '',
  align = 'left',
  disabled,
  children,
}: {
  label?: string
  button: ReactNode
  className: string
  popClass?: string
  align?: 'left' | 'right'
  disabled?: boolean
  children: (close: () => void) => ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const close = useCallback(() => pop.current?.hidePopover(), [])

  useLayoutEffect(() => {
    const el = pop.current
    if (!open || !el) return
    const place = () => {
      const at = opener.current!.getBoundingClientRect()
      const [w, h] = [el.offsetWidth, el.offsetHeight]
      const left = align === 'right' ? at.right - w : at.left
      const below = at.bottom + 6
      const top = below + h > window.innerHeight - 8 && at.top - h - 6 >= 8 ? at.top - h - 6 : Math.min(below, window.innerHeight - h - 8)
      el.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`
      el.style.top = `${Math.max(8, top)}px`
      el.dataset.placed = ''
    }
    place()
    const sized = new ResizeObserver(place)
    sized.observe(el)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      delete el.dataset.placed
      sized.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, align])

  return (
    <>
      <button ref={opener} type="button" className={className} aria-label={label} title={label} aria-expanded={open} disabled={disabled} popoverTarget={id}>
        {button}
      </button>
      <div ref={pop} id={id} popover="auto" className={`nx-sb-pop ${popClass}`} onToggle={(e) => setOpen(e.newState === 'open')}>
        {open ? children(close) : null}
      </div>
    </>
  )
}

export type MenuItem = { label: string; danger?: boolean; disabled?: boolean; onPick: () => void }

/** Three dots with everything that can be done to one thing. */
export function MenuPop({ label, items }: { label: string; items: MenuItem[] }) {
  return (
    <Pop label={label} button={<Icon name="more" />} className="nx-sb-icon-btn" popClass="nx-sb-menu" align="right">
      {(close) =>
        items.map((item) => (
          <button
            key={item.label}
            type="button"
            data-danger={item.danger || undefined}
            disabled={item.disabled}
            onClick={() => {
              close()
              item.onPick()
            }}
          >
            {item.label}
          </button>
        ))
      }
    </Pop>
  )
}

/** Folded groups stay the way the owner left them while they go from one section to the next. */
const left = new Map<string, boolean>()

export function Group({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  const [now, setNow] = useState(left.get(title) ?? open)
  return (
    <details
      className="nx-sb-group"
      open={now}
      onToggle={(e) => {
        left.set(title, e.currentTarget.open)
        setNow(e.currentTarget.open)
      }}
    >
      <summary>
        {title}
        <Icon name="down" />
      </summary>
      <div className="nx-sb-fields">{children}</div>
    </details>
  )
}
