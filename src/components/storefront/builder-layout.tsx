import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '~/components/storefront/icons'
import { Inspector } from '~/components/storefront/inspector'
import { LayerTree, type Selection } from '~/components/storefront/layer-tree'
import { SiteSettings, type SettingsTab } from '~/components/storefront/site-settings'
import { TopBar, VIEWPORTS, ZOOM_STEPS, type Viewport, type Zoom } from '~/components/storefront/top-bar'
import { useHistory } from '~/components/storefront/use-history'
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
import { diffSiteConfig, summariseChanges, type SiteChange } from '~/lib/site-diff'
import { getAccessToken } from '~/lib/session'
import { uploadStorefrontMedia } from '~/server/storefront-media'
import type { StorefrontDomains } from '~/lib/types'

export interface PageUrls {
  slug: string
  title: string
  isHome: boolean
  sandboxUrl: string
  publicUrl: string
}

export interface BuilderProps {
  /** The draft exactly as the server last confirmed it. */
  savedSite: SiteConfig
  /** The last published snapshot, for the unpublished-change count. */
  publishedSite: SiteConfig | null
  themes: ThemeSummary[]
  pageUrls: PageUrls[]
  busy: null | 'save' | 'publish' | 'sync'
  saving: boolean
  onSave: (site: SiteConfig) => Promise<SiteConfig | null>
  onPublish: (site: SiteConfig) => Promise<SiteConfig | null>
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
  /** Navigate back to the Front Desk home tab. */
  onExit: () => void
  /** Replace the server-side baseline after a reload/publish. */
  onBaseline: (site: SiteConfig) => void
}

const ZOOM_STORAGE_KEY = 'nxfd.storefront.zoom'

/**
 * Omnify-style builder: a top bar that owns history and publishing, a rail of
 * panels on the left, the sandbox canvas in the middle, and the inspector on the
 * right. Edits are held in an undo stack and saved automatically.
 */
export function StorefrontBuilder(props: BuilderProps) {
  const { savedSite, publishedSite, pageUrls, busy, onSave, onPublish, publishedAt } = props

  const history = useHistory<SiteConfig>(savedSite, { limit: 80, coalesceMs: 700 })
  const site = history.present

  const ordered = useMemo(() => sortedPages(site), [site])

  const [activePageSlug, setActivePageSlug] = useState(() => homePage(site).slug)
  const [selection, setSelection] = useState<Selection>({
    kind: 'page',
    pageSlug: homePage(site).slug,
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('brand')
  const [viewport, setViewport] = useState<Viewport>('desktop')
  const [zoom, setZoom] = useState<Zoom>(() => readZoom())
  const [previewKey, setPreviewKey] = useState(0)
  const [previewMode, setPreviewMode] = useState(false)
  const [domains, setDomains] = useState<StorefrontDomains>(props.domains)
  const [domainDraft, setDomainDraft] = useState({
    virtualSubdomain: props.domains.virtualSubdomain,
    customDomain: props.domains.customDomain || '',
  })
  const lastPagesKey = useRef('')

  /**
   * Height available to the framed canvas, measured rather than derived from a
   * percentage: the frame sits inside a scroll container, and a percentage height
   * would resolve against the container once it had already grown.
   */
  const canvasRef = useRef<HTMLElement | null>(null)
  const [canvasHeight, setCanvasHeight] = useState(0)

  useEffect(() => {
    const element = canvasRef.current
    if (!element) return
    function measure() {
      const scroller = element?.querySelector('.nxb-canvas-scroll')
      if (!scroller) return
      // The scroll viewport's full height is the frame's budget: the frame contains
      // the chrome strip and the iframe, and the iframe takes the rest via flex.
      setCanvasHeight(Math.max(160, Math.floor(scroller.clientHeight)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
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

  /* ---------------- changes + autosave ---------------- */

  /**
   * "Unpublished changes" means: differs from what visitors can see right now. That
   * is the published snapshot, never the saved draft — autosave would otherwise move
   * the baseline on every keystroke and the count would always read zero.
   *
   * A site that has never published has no live version at all; the "Not published"
   * pill says so, and there is nothing meaningful to diff against.
   */
  const publishedChanges = useMemo(
    () => (publishedSite ? diffSiteConfig(publishedSite, site) : []),
    [publishedSite, site],
  )

  /** Everything not yet saved — drives the "Saving…" state, not the pill. */
  const unsavedChanges = useMemo(() => diffSiteConfig(savedSite, site), [savedSite, site])

  const dirty = unsavedChanges.length > 0

  const siteRef = useRef(site)
  siteRef.current = site
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  // Debounced autosave: the top bar has no Save button, so every edit must land.
  useEffect(() => {
    if (!dirty || busy !== null) return
    const timer = window.setTimeout(() => {
      if (!dirtyRef.current) return
      void onSave(siteRef.current)
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [site, dirty, busy, onSave])

  // A reload, sync or publish brings a new baseline: adopt it without adding an
  // undo step, and drop the redo stack (it points at pre-baseline documents).
  useEffect(() => {
    if (diffSiteConfig(history.present, savedSite).length === 0) return
    if (dirtyRef.current) return
    history.reset(savedSite)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedSite])

  /* ---------------- keyboard ---------------- */

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)

      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) history.redo()
        else history.undo()
        return
      }
      if (mod && event.key.toLowerCase() === 'd' && !typing) {
        if (selection.kind === 'section') {
          event.preventDefault()
          duplicateSection(selection.sectionId)
        }
        return
      }
      if (event.key === 'Escape' && !typing) {
        setPreviewMode(false)
        setSelection({ kind: 'page', pageSlug: activePage.slug })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, selection, activePage.slug])

  /* ---------------- media ---------------- */

  const upload = useCallback(async (file: File) => {
    const accessToken = (await getAccessToken()) || undefined
    const data = await fileToBase64(file)
    const result = await uploadStorefrontMedia({
      data: {
        accessToken,
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        data,
      },
    })
    return { url: result.url, type: result.type }
  }, [])

  /* ---------------- pages ---------------- */

  const patchPages = useCallback(
    (next: Page[], coalesceKey?: string) =>
      history.set((current) => ({ ...current, pages: reindexPages(next) }), { coalesceKey }),
    [history],
  )

  const patchSections = useCallback(
    (pageSlug: string, sections: Section[], coalesceKey?: string) =>
      patchPages(
        ordered.map((p) => (p.slug === pageSlug ? { ...p, sections } : p)),
        coalesceKey,
      ),
    [ordered, patchPages],
  )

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
      text: `Added “${page.title}”. Add sections from the Sections panel.`,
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
    if (!window.confirm(`Delete “${page.title}” and its ${page.sections.length} sections?`)) return
    const remaining = ordered.filter((p) => p.slug !== slug)
    patchPages(page.isHome ? reindexPages(remaining, remaining[0]!.slug) : remaining)
    if (activePageSlug === slug) {
      setActivePageSlug(remaining[0]!.slug)
      setSelection({ kind: 'page', pageSlug: remaining[0]!.slug })
    }
    props.setMsg({
      kind: 'ok',
      text: page.isHome
        ? `Deleted “${page.title}”. “${remaining[0]!.title}” is now the home page.`
        : `Deleted “${page.title}”.`,
    })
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

  const switchPage = useCallback(
    (slug: string) => {
      setActivePageSlug(slug)
      setSettingsOpen(false)
      setPreviewMode(false)
      setSelection((current) =>
        current.kind === 'footer' || current.kind === 'popup'
          ? current
          : { kind: 'page', pageSlug: slug },
      )
    },
    [],
  )

  function addSection(type: SectionType, pageSlug = activePage.slug) {
    const section = defaultSection(type)
    const page = ordered.find((p) => p.slug === pageSlug) ?? activePage
    patchSections(page.slug, [...page.sections, section])
    setActivePageSlug(page.slug)
    setSelection({ kind: 'section', pageSlug: page.slug, sectionId: section.id })
  }

  function moveSection(id: string, direction: -1 | 1, pageSlug = activePage.slug) {
    const page = ordered.find((p) => p.slug === pageSlug) ?? activePage
    const index = page.sections.findIndex((s) => s.id === id)
    if (index < 0) return
    const target = index + direction
    if (target < 0 || target >= page.sections.length) return
    patchSections(page.slug, moveItem(page.sections, index, target))
  }

  function removeSection(id: string, pageSlug = activePage.slug) {
    const page = ordered.find((p) => p.slug === pageSlug) ?? activePage
    patchSections(
      page.slug,
      page.sections.filter((s) => s.id !== id),
    )
    setSelection({ kind: 'page', pageSlug: page.slug })
  }

  function duplicateSection(id: string, pageSlug = activePage.slug) {
    const page = ordered.find((p) => p.slug === pageSlug) ?? activePage
    const index = page.sections.findIndex((s) => s.id === id)
    if (index < 0) return
    const copy = structuredClone(page.sections[index]!) as Section
    copy.id = newId(copy.type)
    if (copy.type === 'timeline') copy.items = copy.items.map((i) => ({ ...i, id: newId('item') }))
    if (copy.type === 'columns') copy.columns = copy.columns.map((c) => ({ ...c, id: newId('col') }))
    const next = [...page.sections]
    next.splice(index + 1, 0, copy)
    patchSections(page.slug, next)
    setSelection({ kind: 'section', pageSlug: page.slug, sectionId: copy.id })
  }

  function toggleHidden(id: string, pageSlug = activePage.slug) {
    const page = ordered.find((p) => p.slug === pageSlug) ?? activePage
    patchSections(
      page.slug,
      page.sections.map((s) => (s.id === id ? { ...s, hidden: !s.hidden } : s)),
    )
  }

  const saveDomains = useCallback(
    async (patch: { virtualSubdomain?: string; customDomain?: string }) => {
      await props.onSaveDomains(patch)
    },
    [props],
  )

  /* ---------------- preview + zoom ---------------- */

  const activeViewport = VIEWPORTS.find((v) => v.id === viewport)!

  function changeZoom(next: Zoom) {
    setZoom(next)
    try {
      window.localStorage.setItem(ZOOM_STORAGE_KEY, String(next))
    } catch {
      /* private mode — zoom simply does not persist */
    }
  }

  const handleSave = useCallback(async () => {
    await onSave(siteRef.current)
  }, [onSave])
  void handleSave

  const handlePublish = useCallback(async () => {
    const published = await onPublish(siteRef.current)
    if (published) history.reset(published)
  }, [onPublish, history])

  const previewUrl =
    pageUrls.find((p) => p.slug === activePage.slug)?.sandboxUrl ?? props.sandboxUrl

  const selectChange = useCallback(
    (change: SiteChange) => {
      if (change.pageSlug && change.pageSlug !== activePageSlug) {
        setActivePageSlug(change.pageSlug)
      }
      if (change.sectionId && change.pageSlug) {
        setSelection({
          kind: 'section',
          pageSlug: change.pageSlug,
          sectionId: change.sectionId,
        })
        setSettingsOpen(false)
      } else if (change.pageSlug) {
        setSelection({ kind: 'page', pageSlug: change.pageSlug })
        setSettingsOpen(false)
      } else {
        setSettingsOpen(true)
        setSettingsTab('brand')
      }
    },
    [activePageSlug],
  )

  return (
    <div className="nxb-root">
      <TopBar
        site={site}
        activePageSlug={activePage.slug}
        viewport={viewport}
        zoom={zoom}
        changes={publishedChanges}
        publishedAt={publishedAt}
        publicUrl={props.publicUrl}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        busy={busy}
        saved={!dirty && !props.saving}
        publishBlockedReason={null}
        onBack={props.onExit}
        onUndo={history.undo}
        onRedo={history.redo}
        onSelectPage={switchPage}
        onToggleViewport={setViewport}
        onZoom={changeZoom}
        onPreview={() => setPreviewMode((on) => !on)}
        onPublish={() => void handlePublish()}
        onOpenSandbox={() => window.open(previewUrl, '_blank', 'noopener,noreferrer')}
        onOpenLive={() => window.open(props.publicUrl, '_blank', 'noopener,noreferrer')}
        onCopyPageLink={() => {
          const url = pageUrls.find((p) => p.slug === activePage.slug)?.publicUrl ?? props.publicUrl
          void navigator.clipboard?.writeText(url).catch(() => undefined)
        }}
        onSelectChange={selectChange}
      />

      {props.msg ? (
        <div className="nxb-msg-row">
          <p
            className={props.msg.kind === 'ok' ? 'nxb-msg' : 'nxb-msg nxb-msg-err'}
            role="status"
          >
            {props.msg.text}
          </p>
          <button
            type="button"
            className="nxb-icon-btn"
            aria-label="Dismiss message"
            onClick={() => props.setMsg(null)}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ) : null}

      <div className="nxb-panes">
        <aside className="nxb-pane nxb-pane-left" aria-label="Pages and layers">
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

        <section className="nxb-canvas" aria-label="Storefront preview" ref={canvasRef}>
          <div className="nxb-canvas-scroll">
            <div
              className="nxb-canvas-frame"
              style={{
                maxWidth: activeViewport.width,
                // `zoom` scales layout AND paint, so the box must be pre-divided by
                // the scale to render at the pane's true height. A percentage cannot
                // be used here: it resolves against the scroll container, which then
                // grows and overflows. The available height is measured instead.
                ...(canvasHeight ? { height: canvasHeight / (zoom / 100) } : {}),
                zoom: zoom / 100,
              }}
            >
              <div className="nxb-canvas-chrome">
                <span className="nxb-dot-window" />
                <span className="nxb-dot-window" />
                <span className="nxb-dot-window" />
                <span className="nxb-canvas-url">{pageLabel(activePage, props.sandboxUrl)}</span>
                <button
                  type="button"
                  className="nxb-icon-btn nxb-icon-btn-sm"
                  aria-label="Reload preview"
                  title="Reload preview"
                  onClick={() => setPreviewKey((k) => k + 1)}
                >
                  <Icon name="reload" size={15} />
                </button>
              </div>
              <iframe
                key={`${previewKey}-${activePage.slug}-${viewport}`}
                className="nxb-canvas-frame-inner"
                title="Storefront preview"
                src={previewUrl}
                loading="lazy"
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
              />
            </div>
          </div>

          {previewMode ? (
            <button
              type="button"
              className="nxb-preview-exit"
              onClick={() => setPreviewMode(false)}
            >
              <Icon name="close" size={15} /> Exit preview
            </button>
          ) : (
            <p className="nxb-canvas-hint">
              {activeViewport.label} · {zoom}% ·{' '}
              <button
                type="button"
                className="nxb-link-btn"
                onClick={() => setPreviewKey((k) => k + 1)}
              >
                reload
              </button>{' '}
              ·{' '}
              <button
                type="button"
                className="nxb-link-btn"
                onClick={() => window.open(previewUrl, '_blank', 'noopener,noreferrer')}
              >
                open in a new tab
              </button>
              {publishedAt ? '' : ' · not published yet'}
            </p>
          )}
        </section>

        <aside className="nxb-pane nxb-pane-right" aria-label="Inspector">
          {settingsOpen ? (
            <SiteSettings
              site={site}
              setSite={(mutate) => history.set((current) => mutate(current), { coalesceKey: 'settings' })}
              themes={props.themes}
              pages={ordered}
              domains={domains}
              domainDraft={domainDraft}
              setDomainDraft={setDomainDraft}
              onSaveDomains={saveDomains}
              domainsBusy={props.domainsBusy}
              domainsMsg={props.domainsMsg}
              onUpload={upload}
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
              setSite={(mutate) => history.set((current) => mutate(current), { coalesceKey: 'inspect' })}
              onUpload={upload}
              onSelectionChange={setSelection}
            />
          )}
        </aside>
      </div>

      <p className="nxb-footnote">
        {publishedChanges.length
          ? summariseChanges(publishedChanges, 90)
          : publishedAt
            ? `Live site up to date · published ${new Date(publishedAt).toLocaleString()}`
            : 'Not published yet · your changes are saved as a draft'}
        {dirty ? ' · unsaved' : props.saving ? ' · saving…' : ' · saved'}
      </p>
    </div>
  )
}

function pageLabel(page: Page, sandboxUrl: string): string {
  const host = sandboxUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')
  return page.isHome ? host : `${host}/${page.slug}`
}

function readZoom(): Zoom {
  // Server render has no storage; the saved zoom is applied after hydration.
  if (typeof window === 'undefined') return 100
  try {
    const raw = window.localStorage.getItem(ZOOM_STORAGE_KEY)
    const value = Number(raw)
    if (ZOOM_STEPS.includes(value as (typeof ZOOM_STEPS)[number])) {
      return value as Zoom
    }
  } catch {
    /* ignore */
  }
  return 100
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

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}
