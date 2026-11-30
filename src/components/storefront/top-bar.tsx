import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '~/components/storefront/icons'
import type { SiteChange } from '~/lib/site-diff'
import { sortedPages, type Page, type SiteConfig } from '~/lib/site-config'

export type Viewport = 'desktop' | 'tablet' | 'mobile'

export const VIEWPORTS: { id: Viewport; label: string; width: string }[] = [
  // Tablet and Mobile are expressed as a real device width capped by a fraction of the
  // canvas column. A bare `820px` clamps to the pane width whenever the window is
  // under ~1490px, which made Tablet look byte-identical to Desktop.
  { id: 'desktop', label: 'Desktop', width: '100%' },
  { id: 'tablet', label: 'Tablet', width: 'min(820px, 86%)' },
  { id: 'mobile', label: 'Mobile', width: 'min(390px, 46%)' },
]

export const ZOOM_STEPS = [50, 57, 67, 75, 85, 100] as const
export type Zoom = (typeof ZOOM_STEPS)[number]

export interface TopBarProps {
  site: SiteConfig
  activePageSlug: string
  viewport: Viewport
  zoom: Zoom
  changes: SiteChange[]
  publishedAt: string | null
  publicUrl: string
  canUndo: boolean
  canRedo: boolean
  busy: null | 'save' | 'publish' | 'sync'
  saved: boolean
  publishBlockedReason: string | null
  onBack: () => void
  onUndo: () => void
  onRedo: () => void
  onSelectPage: (slug: string) => void
  onToggleViewport: (viewport: Viewport) => void
  onZoom: (zoom: Zoom) => void
  onPreview: () => void
  onPublish: () => void
  onOpenSandbox: () => void
  onOpenLive: () => void
  onCopyPageLink: () => void
  onSelectChange: (change: SiteChange) => void
}

/**
 * The Omnify builder's top bar: identify the site, switch page, step through
 * history, size the canvas, and say what will go live — then publish.
 */
export function TopBar(props: TopBarProps) {
  const { site, changes, busy, publishedAt } = props
  const pages = useMemo(() => sortedPages(site), [site])
  const activePage = pages.find((page) => page.slug === props.activePageSlug) ?? pages[0]
  const changeCount = changes.length
  const publishLabel = busy === 'publish' ? 'Publishing…' : 'Publish'

  return (
    <header className="nxb-bar">
      <div className="nxb-bar-left">
        <button
          type="button"
          className="nxb-icon-btn"
          onClick={props.onBack}
          aria-label="Back to Front Desk"
          title="Back to Front Desk"
        >
          <Icon name="arrow-left" size={18} />
        </button>
        <span className="nxb-site-name" title={site.business.name}>
          {site.business.name}
        </span>
        <span className="nxb-bar-sep nxb-bar-sep-site" aria-hidden />
        <PageSwitcher pages={pages} activePage={activePage} onSelect={props.onSelectPage} />
        <span className="nxb-bar-sep" aria-hidden />
        <div className="nxb-history" role="group" aria-label="History">
          <button
            type="button"
            className="nxb-icon-btn"
            onClick={props.onUndo}
            disabled={!props.canUndo || busy !== null}
            aria-label="Undo"
            title="Undo (⌘Z)"
          >
            <Icon name="undo" size={17} />
          </button>
          <button
            type="button"
            className="nxb-icon-btn"
            onClick={props.onRedo}
            disabled={!props.canRedo || busy !== null}
            aria-label="Redo"
            title="Redo (⌘⇧Z)"
          >
            <Icon name="redo" size={17} />
          </button>
        </div>
      </div>

      <div className="nxb-bar-center">
        <div className="nxb-seg" role="group" aria-label="Preview width">
          {VIEWPORTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={props.viewport === item.id ? 'nxb-seg-btn nxb-seg-btn-active' : 'nxb-seg-btn'}
              aria-pressed={props.viewport === item.id}
              onClick={() => props.onToggleViewport(item.id)}
              title={`${item.label} preview`}
            >
              <Icon name={item.id} size={17} />
              <span className="nxb-sr-only">{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="nxb-bar-right">
        <ZoomMenu zoom={props.zoom} onChange={props.onZoom} />

        <ChangesPill
          changes={changes}
          published={publishedAt !== null}
          onSelect={props.onSelectChange}
        />

        <LiveBadge publishedAt={props.publishedAt} publicUrl={props.publicUrl} />

        <button type="button" className="nxb-btn" onClick={props.onPreview}>
          <Icon name="eye" size={16} />
          <span>Preview</span>
        </button>

        <HelpMenu />

        <MoreMenu
          onOpenSandbox={props.onOpenSandbox}
          onOpenLive={props.onOpenLive}
          onCopyPageLink={props.onCopyPageLink}
          publishedAt={props.publishedAt}
        />

        <button
          type="button"
          className="nxb-btn nxb-btn-primary"
          onClick={props.onPublish}
          disabled={busy !== null || props.publishBlockedReason !== null}
          title={props.publishBlockedReason ?? `Publish ${changeCount} change(s)`}
        >
          {publishLabel}
        </button>
      </div>

      <SaveState busy={busy} saved={props.saved} />
    </header>
  )
}

/* ------------------------------------------------------------------ */
/* Page switcher                                                      */
/* ------------------------------------------------------------------ */

function PageSwitcher({
  pages,
  activePage,
  onSelect,
}: {
  pages: Page[]
  activePage: Page | undefined
  onSelect: (slug: string) => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useDismiss(wrapRef, () => setOpen(false), open)

  return (
    <div className="nxb-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="nxb-page-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="nxb-page-btn-label">Page:</span>
        <strong>{activePage?.title ?? 'Home'}</strong>
        <Icon name="chevron-down" size={15} />
      </button>
      {open ? (
        <div className="nxb-menu nxb-menu-page" role="listbox" aria-label="Pages">
          {pages.map((page) => (
            <button
              key={page.slug}
              type="button"
              role="option"
              aria-selected={page.slug === activePage?.slug}
              className={
                page.slug === activePage?.slug ? 'nxb-menu-item nxb-menu-item-active' : 'nxb-menu-item'
              }
              onClick={() => {
                onSelect(page.slug)
                setOpen(false)
              }}
            >
              <span className="nxb-menu-item-main">
                {page.title}
                {page.isHome ? <em className="nxb-tag">Home</em> : null}
                {!page.showInNav ? <em className="nxb-tag">Hidden</em> : null}
              </span>
              <span className="nxb-menu-item-sub">
                {page.isHome ? 'Served at the site root' : `/${page.slug}`} ·{' '}
                {page.sections.length} section{page.sections.length === 1 ? '' : 's'}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Zoom                                                              */
/* ------------------------------------------------------------------ */

function ZoomMenu({
  zoom,
  onChange,
}: {
  zoom: Zoom
  onChange: (zoom: Zoom) => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  useDismiss(wrapRef, () => setOpen(false), open)

  return (
    <div className="nxb-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="nxb-zoom-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title="Scale the preview"
      >
        {zoom}%
        <Icon name="chevron-down" size={14} />
      </button>
      {open ? (
        <div className="nxb-menu nxb-menu-sm nxb-menu-right" role="listbox" aria-label="Scale">
          {ZOOM_STEPS.map((step) => (
            <button
              key={step}
              type="button"
              role="option"
              aria-selected={zoom === step}
              className={zoom === step ? 'nxb-menu-item nxb-menu-item-active' : 'nxb-menu-item'}
              onClick={() => {
                onChange(step)
                setOpen(false)
              }}
            >
              {step}%
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Unpublished changes                                                */
/* ------------------------------------------------------------------ */

function ChangesPill({
  changes,
  published,
  onSelect,
}: {
  changes: SiteChange[]
  /** A site with no live version has no meaningful unpublished count. */
  published: boolean
  onSelect: (change: SiteChange) => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const menuStyle = useAnchoredPosition(wrapRef, open)
  useDismiss(wrapRef, () => setOpen(false), open)

  if (!published) {
    return (
      <span className="nxb-pill nxb-pill-muted" title="Publish to put this storefront live">
        Not published yet
      </span>
    )
  }

  if (!changes.length) {
    return (
      <span className="nxb-pill nxb-pill-clean" title="The live site matches your draft">
        <Icon name="check" size={13} />
        Live site up to date
      </span>
    )
  }

  return (
    <div className="nxb-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="nxb-pill nxb-pill-warn"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={`${changes.length} unpublished change${changes.length === 1 ? '' : 's'}`}
        aria-label={`${changes.length} unpublished change${changes.length === 1 ? '' : 's'}`}
      >
        <span className="nxb-dot" aria-hidden />
        <span className="nxb-pill-long">
          {changes.length} unpublished change{changes.length === 1 ? '' : 's'}
        </span>
        <span className="nxb-pill-short">{changes.length}</span>
      </button>
      {open ? (
        <div
          className="nxb-menu nxb-menu-changes"
          role="dialog"
          aria-label="Unpublished changes"
          /* Clamped against the viewport so the panel can never leave the screen,
             whatever the pill's own position is once the bar wraps. */
          style={menuStyle}
        >
          <p className="nxb-menu-heading">Not on the live site yet</p>
          <ul className="nxb-change-list">
            {changes.map((change) => (
              <li key={change.key}>
                <button
                  type="button"
                  className="nxb-change"
                  onClick={() => {
                    onSelect(change)
                    setOpen(false)
                  }}
                >
                  <span className="nxb-change-kind" data-kind={change.kind}>
                    {change.kind}
                  </span>
                  <span className="nxb-change-main">
                    <strong>{change.label}</strong>
                    <span className="nxb-change-sub">
                      {[change.pageTitle, change.detail].filter(Boolean).join(' · ') ||
                        (change.scope === 'section'
                          ? 'Section'
                          : change.scope === 'page'
                            ? 'Page'
                            : 'Site-wide')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Positions the changes panel under the bar, shifted horizontally to stay inside the
 * window. `position: fixed` needs viewport coordinates, so the offset is measured
 * rather than assumed: the bar wraps to two or three rows on a phone, and anchoring
 * to the pill alone would drop the panel on top of the row beneath it.
 */
function clampToViewport(anchor: HTMLElement | null): React.CSSProperties {
  // Server render: no window, and nothing to measure yet.
  if (typeof window === 'undefined') return { top: 60, left: 12, width: 352 }
  const width = Math.min(352, window.innerWidth - 24)
  if (!anchor) return { top: 60, left: 12, width }
  const rect = anchor.getBoundingClientRect()
  const bar = anchor.closest('.nxb-bar')
  const barBottom = bar ? bar.getBoundingClientRect().bottom : rect.bottom
  const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12))
  return {
    top: Math.round(Math.max(rect.bottom, barBottom) + 8),
    left: Math.round(left),
    width,
  }
}

/** Keeps a fixed-position panel aligned to its anchor across resize and scroll. */
function useAnchoredPosition(
  anchor: React.RefObject<HTMLElement | null>,
  active: boolean,
): React.CSSProperties {
  const [style, setStyle] = useState<React.CSSProperties>(() => clampToViewport(null))

  useEffect(() => {
    if (!active) return
    const update = () => setStyle(clampToViewport(anchor.current))
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor, active])

  return style
}

/* ------------------------------------------------------------------ */
/* Live badge + menus                                                 */
/* ------------------------------------------------------------------ */

function LiveBadge({
  publishedAt,
  publicUrl,
}: {
  publishedAt: string | null
  publicUrl: string
}) {
  if (!publishedAt) {
    return (
      <span className="nxb-pill nxb-pill-muted" title="This storefront has not been published yet">
        Not published
      </span>
    )
  }
  return (
    <a
      className="nxb-pill nxb-pill-live"
      href={publicUrl}
      target="_blank"
      rel="noreferrer"
      title={`Live since ${formatDateTime(publishedAt)}`}
    >
      <span className="nxb-dot nxb-dot-live" aria-hidden />
      Live
    </a>
  )
}

function HelpMenu() {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  useDismiss(wrapRef, () => setOpen(false), open)

  return (
    <div className="nxb-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="nxb-icon-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Help"
        title="Help and shortcuts"
        onClick={() => setOpen(!open)}
      >
        <Icon name="help" size={18} />
      </button>
      {open ? (
        <div className="nxb-menu nxb-menu-help" role="dialog" aria-label="Help">
          <p className="nxb-menu-heading">Editing the storefront</p>
          <ol className="nxb-help-steps">
            <li>Pick a layer on the left, or click anything on the page.</li>
            <li>Change it on the right. Saving is automatic.</li>
            <li>Publish when you are ready for visitors to see it.</li>
          </ol>
          <p className="nxb-menu-heading">Shortcuts</p>
          <ul className="nxb-keys">
            <li>
              <kbd>⌘Z</kbd> undo · <kbd>⌘⇧Z</kbd> redo
            </li>
            <li>
              <kbd>⌘D</kbd> duplicate the selected section
            </li>
            <li>
              <kbd>Esc</kbd> deselect
            </li>
          </ul>
          <p className="nxb-menu-note">
            The preview shows your draft. The live site changes only when you press Publish.
          </p>
        </div>
      ) : null}
    </div>
  )
}

function MoreMenu({
  onOpenSandbox,
  onOpenLive,
  onCopyPageLink,
  publishedAt,
}: {
  onOpenSandbox: () => void
  onOpenLive: () => void
  onCopyPageLink: () => void
  publishedAt: string | null
}) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  useDismiss(wrapRef, () => setOpen(false), open)

  return (
    <div className="nxb-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="nxb-icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
        title="More"
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" size={18} />
      </button>
      {open ? (
        <div className="nxb-menu nxb-menu-right" role="menu" aria-label="More actions">
          <button type="button" role="menuitem" className="nxb-menu-item" onClick={() => { onOpenSandbox(); setOpen(false) }}>
            <Icon name="external" size={15} /> Open preview in a new tab
          </button>
          <button
            type="button"
            role="menuitem"
            className="nxb-menu-item"
            disabled={!publishedAt}
            onClick={() => { onOpenLive(); setOpen(false) }}
          >
            <Icon name="external" size={15} /> Open the live site
          </button>
          <button
            type="button"
            role="menuitem"
            className="nxb-menu-item"
            onClick={() => {
              onCopyPageLink()
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1600)
            }}
          >
            <Icon name="copy" size={15} /> {copied ? 'Link copied' : 'Copy this page’s link'}
          </button>
        </div>
      ) : null}
    </div>
  )
}

function SaveState({ busy, saved }: { busy: null | 'save' | 'publish' | 'sync'; saved: boolean }) {
  const text =
    busy === 'save'
      ? 'Saving…'
      : busy === 'publish'
        ? 'Publishing…'
        : busy === 'sync'
          ? 'Syncing…'
          : saved
            ? 'All changes saved'
            : 'Unsaved changes'
  return (
    <span className="nxb-save" role="status" aria-live="polite" data-busy={busy !== null}>
      {text}
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

function useDismiss(ref: React.RefObject<HTMLElement | null>, close: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return
    function onPointerDown(event: MouseEvent) {
      if (!ref.current) return
      if (ref.current.contains(event.target as Node)) return
      close()
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [ref, close, active])
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}
