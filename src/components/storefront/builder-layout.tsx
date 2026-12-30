import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBin } from '~/components/BinProvider'
import { Inspector } from '~/components/storefront/inspector'
import { LayerTree, type Selection } from '~/components/storefront/layer-tree'
import { SiteSettings, type SettingsTab } from '~/components/storefront/site-settings'
import {
  defaultSection,
  homePage,
  moveItem,
  newId,
  reindexPages,
  sortedPages,
  uniquePageSlug,
  type Page,
  type Section,
  type SectionType,
  type SiteConfig,
  type ThemeSummary,
} from '~/lib/site-config'
import { binTitle, putPartBack, type SitePart } from '~/lib/bin'
import { uploadMedia } from '~/lib/media-upload'
import type { StorefrontDomains } from '~/lib/types'

export interface PageUrls {
  slug: string
  title: string
  isHome: boolean
  sandboxUrl: string
  publicUrl: string
}

type Viewport = 'desktop' | 'tablet' | 'mobile'

/**
 * The sandbox renders at the device's real width and is scaled down to fit the
 * canvas, so breakpoints (e.g. the offerings grid's desktop columns) match what a
 * visitor on that device sees.
 */
const VIEWPORTS: { id: Viewport; label: string; px: number }[] = [
  { id: 'desktop', label: 'Desktop', px: 1280 },
  { id: 'tablet', label: 'Tablet', px: 820 },
  { id: 'mobile', label: 'Mobile', px: 390 },
]

/** Asks Notio Teams for the site alone, without its own editor panel. */
function embedUrl(url: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}embed=1`
}

export interface BuilderProps {
  site: SiteConfig
  setSite: (mutate: (site: SiteConfig) => SiteConfig) => void
  themes: ThemeSummary[]
  pageUrls: PageUrls[]
  busy: null | 'save' | 'publish' | 'sync'
  dirty: boolean
  onSave: () => Promise<void>
  onPublish: () => Promise<void>
  onSync: () => Promise<void>
  publishedAt: string | null
  sandboxUrl: string
  publicUrl: string
  frontdeskOfferingCount: number
  domains: StorefrontDomains
  onSaveDomains: (patch: { virtualSubdomain?: string; customDomain?: string }) => Promise<void>
  domainsBusy: boolean
  domainsMsg: { kind: 'ok' | 'err'; text: string } | null
  msg: { kind: 'ok' | 'err'; text: string } | null
  setMsg: (msg: { kind: 'ok' | 'err'; text: string } | null) => void
}

/**
 * Omnify-style three-pane builder: a left rail with the page/layer tree, the
 * sandbox in the middle with a viewport toggle, and a right inspector that
 * follows the selected layer (or Site Settings).
 */
export function StorefrontBuilder(props: BuilderProps) {
  const { site, setSite, pageUrls, busy, dirty, onSave, onPublish, publishedAt } = props
  const ordered = sortedPages(site)

  const [activePageSlug, setActivePageSlug] = useState(() => homePage(site).slug)
  const [selection, setSelection] = useState<Selection>({
    kind: 'page',
    pageSlug: homePage(site).slug,
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('brand')
  const [viewport, setViewport] = useState<Viewport>('desktop')
  const [previewKey, setPreviewKey] = useState(0)
  const [domains, setDomains] = useState<StorefrontDomains>(props.domains)
  const [domainDraft, setDomainDraft] = useState({
    virtualSubdomain: props.domains.virtualSubdomain,
    customDomain: props.domains.customDomain || '',
  })
  const lastPagesKey = useRef('')
  const canvasRef = useRef<HTMLElement>(null)
  const [canvasWidth, setCanvasWidth] = useState(0)

  useEffect(() => {
    const el = canvasRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setCanvasWidth(entry!.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Follow external changes to the page list (add / delete / refetch).
  const pagesKey = ordered.map((p) => p.slug).join('|')
  useEffect(() => {
    if (pagesKey === lastPagesKey.current) return
    lastPagesKey.current = pagesKey
    if (!ordered.some((p) => p.slug === activePageSlug)) {
      setActivePageSlug(ordered[0]!.slug)
      setSelection({ kind: 'page', pageSlug: ordered[0]!.slug })
    }
  }, [pagesKey, ordered, activePageSlug])

  useEffect(() => {
    setDomains(props.domains)
    setDomainDraft({
      virtualSubdomain: props.domains.virtualSubdomain,
      customDomain: props.domains.customDomain || '',
    })
  }, [props.domains])

  const activePage = ordered.find((p) => p.slug === activePageSlug) ?? ordered[0]!

  const patchPages = useCallback(
    (next: Page[]) => setSite((current) => ({ ...current, pages: reindexPages(next) })),
    [setSite],
  )

  const patchSections = useCallback(
    (pageSlug: string, sections: Section[]) =>
      patchPages(ordered.map((p) => (p.slug === pageSlug ? { ...p, sections } : p))),
    [ordered, patchPages],
  )

  /* ---------------- delete and undo ---------------- */

  const bin = useBin()
  const takeDownUndo = useRef<(() => void) | null>(null)
  // Leaving drops the unsaved draft, delete included, so there is nothing left to undo.
  useEffect(() => () => takeDownUndo.current?.(), [])

  function offerPartUndo(part: SitePart, also = '') {
    const title = binTitle(part)
    takeDownUndo.current = bin.offerUndo([`“${title}” is deleted from your draft.`, also].filter(Boolean).join(' '), () => {
      setSite((current) => putPartBack(current, part, true)?.site ?? current)
      const pageSlug = part.kind === 'site-page' ? part.page.slug : part.pageSlug
      setActivePageSlug(pageSlug)
      setSettingsOpen(false)
      setSelection(part.kind === 'site-page' ? { kind: 'page', pageSlug } : { kind: 'section', pageSlug, sectionId: part.section.id })
      return `“${title}” is back.`
    })
  }

  /* ---------------- pages ---------------- */

  function addPage() {
    const title = window.prompt('New page name', 'Services')
    if (title === null) return
    const page: Page = {
      slug: uniquePageSlug(title || 'page', ordered),
      title: title.trim() || 'New page',
      order: ordered.length,
      isHome: false,
      showInNav: true,
      sections: [],
    }
    patchPages([...ordered, page])
    setActivePageSlug(page.slug)
    setSettingsOpen(false)
    setSelection({ kind: 'page', pageSlug: page.slug })
    props.setMsg({
      kind: 'ok',
      text: `Added “${page.title}”. Add sections from the Sections tab.`,
    })
  }

  function renamePage(slug: string) {
    const page = ordered.find((p) => p.slug === slug)
    if (!page) return
    const title = window.prompt('Page name', page.title)
    if (title === null) return
    const nextTitle = title.trim() || page.title
    const nextSlug = uniquePageSlug(nextTitle, ordered, slug)
    // Only warn when this exact page is live: a draft-only page has no links to
    // break, and a site that has never published has no public URLs at all.
    const liveUrl = isPageLive(page, pageUrls, publishedAt)
    if (
      nextSlug !== slug &&
      liveUrl &&
      !window.confirm(
        `This page is live at ${liveUrl}. Renaming it to /${nextSlug} changes the URL — there are no redirects, so existing links will 404.\n\nContinue?`,
      )
    ) {
      return
    }
    patchPages(ordered.map((p) => (p.slug === slug ? { ...p, title: nextTitle, slug: nextSlug } : p)))
    if (activePageSlug === slug) {
      setActivePageSlug(nextSlug)
      setSelection({ kind: 'page', pageSlug: nextSlug })
    }
  }

  function deletePage(slug: string) {
    if (ordered.length <= 1) return
    const page = ordered.find((p) => p.slug === slug)
    if (!page) return
    const remaining = ordered.filter((p) => p.slug !== slug)
    patchPages(page.isHome ? reindexPages(remaining, remaining[0]!.slug) : remaining)
    if (activePageSlug === slug) {
      setActivePageSlug(remaining[0]!.slug)
      setSelection({ kind: 'page', pageSlug: remaining[0]!.slug })
    }
    offerPartUndo(
      { kind: 'site-page', page, index: ordered.indexOf(page) },
      page.isHome ? `“${remaining[0]!.title}” is the home page now.` : '',
    )
  }

  function movePage(slug: string, direction: -1 | 1) {
    const index = ordered.findIndex((p) => p.slug === slug)
    if (index < 0) return
    patchPages(moveItem(ordered, index, index + direction))
  }

  function makeHome(slug: string) {
    patchPages(ordered.map((p) => ({ ...p, isHome: p.slug === slug })))
    props.setMsg({
      kind: 'ok',
      text: `“${ordered.find((p) => p.slug === slug)?.title}” is now the home page.`,
    })
  }

  function toggleNav(slug: string, showInNav: boolean) {
    patchPages(ordered.map((p) => (p.slug === slug ? { ...p, showInNav } : p)))
  }

  /* ---------------- sections ---------------- */

  const switchPage = (slug: string) => {
    setActivePageSlug(slug)
    setSettingsOpen(false)
    setSelection((current) =>
      current.kind === 'footer' || current.kind === 'popup'
        ? current
        : { kind: 'page', pageSlug: slug },
    )
  }

  function addSection(type: SectionType) {
    const section = defaultSection(type)
    patchSections(activePage.slug, [...activePage.sections, section])
    setSelection({ kind: 'section', pageSlug: activePage.slug, sectionId: section.id })
  }

  function moveSection(id: string, direction: -1 | 1) {
    const index = activePage.sections.findIndex((s) => s.id === id)
    if (index < 0) return
    patchSections(activePage.slug, moveItem(activePage.sections, index, index + direction))
  }

  function removeSection(id: string) {
    const section = activePage.sections.find((s) => s.id === id)
    if (!section) return
    patchSections(
      activePage.slug,
      activePage.sections.filter((s) => s.id !== id),
    )
    setSelection({ kind: 'page', pageSlug: activePage.slug })
    offerPartUndo({
      kind: 'site-section',
      section,
      pageSlug: activePage.slug,
      pageTitle: activePage.title,
      index: activePage.sections.indexOf(section),
    })
  }

  function duplicateSection(id: string) {
    const index = activePage.sections.findIndex((s) => s.id === id)
    if (index < 0) return
    const copy = structuredClone(activePage.sections[index]!) as Section
    copy.id = newId(copy.type)
    if (copy.type === 'timeline') copy.items = copy.items.map((i) => ({ ...i, id: newId('item') }))
    if (copy.type === 'columns') copy.columns = copy.columns.map((c) => ({ ...c, id: newId('col') }))
    const next = [...activePage.sections]
    next.splice(index + 1, 0, copy)
    patchSections(activePage.slug, next)
    setSelection({ kind: 'section', pageSlug: activePage.slug, sectionId: copy.id })
  }

  function toggleHidden(id: string) {
    patchSections(
      activePage.slug,
      activePage.sections.map((s) => (s.id === id ? { ...s, hidden: !s.hidden } : s)),
    )
  }

  const saveDomains = useCallback(
    async (patch: { virtualSubdomain?: string; customDomain?: string }) => {
      await props.onSaveDomains(patch)
    },
    [props],
  )

  const previewUrl =
    pageUrls.find((p) => p.slug === activePage.slug)?.sandboxUrl ?? props.sandboxUrl
  const activeViewport = VIEWPORTS.find((v) => v.id === viewport)!
  const frameWidth = canvasWidth ? Math.min(canvasWidth, activeViewport.px) : activeViewport.px
  const scale = frameWidth / activeViewport.px
  const sectionCount = useMemo(
    () => ordered.reduce((total, page) => total + page.sections.length, 0),
    [ordered],
  )

  return (
    <div className="nx-builder">
      <div className="nx-builder-bar">
        <div className="nx-builder-bar-left">
          <button
            type="button"
            className={settingsOpen ? 'nx-builder-btn nx-builder-btn-active' : 'nx-builder-btn'}
            aria-pressed={settingsOpen}
            onClick={() => setSettingsOpen(true)}
          >
            Site settings
          </button>
          <button type="button" className="nx-builder-btn" aria-expanded={bin.open} onClick={() => bin.setOpen(!bin.open)}>
            Bin
          </button>
          <span className="nx-builder-divider" />
          <span className="nx-builder-meta">
            {ordered.length} {ordered.length === 1 ? 'page' : 'pages'} · {sectionCount} sections ·{' '}
            {site.offerings.length} offerings
            {props.frontdeskOfferingCount !== site.offerings.length
              ? ` (${props.frontdeskOfferingCount} in Front Desk)`
              : ''}
          </span>
        </div>

        <div className="nx-builder-bar-center" role="group" aria-label="Preview width">
          {VIEWPORTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={viewport === item.id ? 'nx-builder-btn nx-builder-btn-active' : 'nx-builder-btn'}
              aria-pressed={viewport === item.id}
              onClick={() => setViewport(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="nx-builder-bar-right">
          {dirty ? <span className="nx-builder-dirty">Unsaved</span> : null}
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            onClick={() => void onSave()}
            disabled={busy !== null || !dirty}
          >
            {busy === 'save' ? 'Saving…' : 'Save draft'}
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-primary"
            onClick={() => void onPublish()}
            disabled={busy !== null}
          >
            {busy === 'publish' ? 'Publishing…' : 'Publish'}
          </button>
        </div>
      </div>

      {props.msg ? (
        <p
          className={props.msg.kind === 'ok' ? 'nx-builder-msg' : 'nx-builder-msg nx-builder-msg-err'}
          role="status"
        >
          {props.msg.text}
        </p>
      ) : null}

      <div className="nx-builder-panes">
        <aside className="nx-builder-left" aria-label="Pages and layers">
          <LayerTree
            site={site}
            pages={ordered}
            activePageSlug={activePage.slug}
            selection={selection}
            onSelect={(next) => {
              setSettingsOpen(false)
              setSelection(next)
              if ('pageSlug' in next && next.pageSlug !== activePage.slug) {
                setActivePageSlug(next.pageSlug)
              }
            }}
            onSwitchPage={switchPage}
            onAddSection={addSection}
            onAddPage={addPage}
            onRenamePage={renamePage}
            onDeletePage={deletePage}
            onMovePage={movePage}
            onMakeHome={makeHome}
            onToggleNav={toggleNav}
            onMoveSection={moveSection}
            onRemoveSection={removeSection}
            onDuplicateSection={duplicateSection}
            onToggleHidden={toggleHidden}
          />
        </aside>

        <section className="nx-builder-canvas" aria-label="Sandbox preview" ref={canvasRef}>
          <div
            className="nx-canvas-frame"
            style={{ maxWidth: canvasWidth ? `${frameWidth}px` : '100%' }}
          >
            <div className="nx-canvas-chrome">
              <span className="nx-store-dot" />
              <span className="nx-store-dot" />
              <span className="nx-store-dot" />
              <span className="nx-canvas-url">
                {activePage.isHome
                  ? props.sandboxUrl.replace(/^https?:\/\//, '')
                  : `${props.sandboxUrl.replace(/^https?:\/\//, '')}/${activePage.slug}`}
              </span>
              <button
                type="button"
                className="nx-store-icon-btn"
                aria-label="Reload preview"
                title="Reload preview"
                onClick={() => setPreviewKey((k) => k + 1)}
              >
                ↻
              </button>
              <a
                className="nx-store-icon-btn"
                href={previewUrl}
                target="_blank"
                rel="noreferrer"
                title="Open the sandbox in a new tab"
                aria-label="Open the sandbox in a new tab"
              >
                ↗
              </a>
            </div>
            <div className="nx-canvas-viewport">
              <iframe
                key={`${previewKey}-${activePage.slug}-${viewport}`}
                className="nx-canvas-frame-inner"
                title="Website preview"
                src={embedUrl(previewUrl)}
                loading="lazy"
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
                style={{
                  width: `${activeViewport.px}px`,
                  height: `${100 / scale}%`,
                  transform: scale < 1 ? `scale(${scale})` : undefined,
                }}
                data-viewport={viewport}
              />
            </div>
          </div>
          <p className="nx-canvas-hint">
            Sandbox · {activeViewport.label} ({activeViewport.px}px
            {scale < 1 ? `, shown at ${Math.round(scale * 100)}%` : ''}) ·{' '}
            <a href={props.publicUrl} target="_blank" rel="noreferrer">
              open live site
            </a>
            {publishedAt ? '' : ' · not published yet'}
          </p>
        </section>

        <aside className="nx-builder-right" aria-label="Inspector">
          {settingsOpen ? (
            <SiteSettings
              site={site}
              setSite={setSite}
              themes={props.themes}
              pages={ordered}
              domains={domains}
              domainDraft={domainDraft}
              setDomainDraft={setDomainDraft}
              onSaveDomains={saveDomains}
              domainsBusy={props.domainsBusy}
              domainsMsg={props.domainsMsg}
              onUpload={uploadMedia}
              onSelect={(next) => {
                setSettingsOpen(false)
                setSelection(next)
              }}
              onSyncOfferings={props.onSync}
              frontdeskOfferingCount={props.frontdeskOfferingCount}
              tab={settingsTab}
              setTab={setSettingsTab}
            />
          ) : (
            <Inspector
              site={site}
              pages={ordered}
              selection={selection}
              setSite={setSite}
              onUpload={uploadMedia}
              onSelectionChange={setSelection}
            />
          )}
        </aside>
      </div>
    </div>
  )
}

/**
 * The public URL a page answers on, or null when it is not live. A page is only
 * publicly reachable if the site has been published at least once *and* the page
 * itself existed in that published snapshot — so a freshly added page must not
 * trigger the "renaming breaks links" warning.
 */
function isPageLive(page: Page, pageUrls: PageUrls[], publishedAt: string | null): string | null {
  if (!publishedAt) return null
  const match = pageUrls.find((entry) => entry.slug === page.slug)
  if (!match) return null
  return match.publicUrl.replace(/^https?:\/\//, '')
}
