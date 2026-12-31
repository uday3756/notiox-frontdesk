import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useAssistantSession } from '~/components/AssistantSession'
import { useBin } from '~/components/BinProvider'
import { useDesk } from '~/components/DeskProvider'
import { AddSection, askForSection } from '~/components/storefront/add-section'
import { Icon, IconBtn, closePops } from '~/components/storefront/bits'
import { Inspector, type PartAct } from '~/components/storefront/inspector'
import { PreviewFrame, type Device, DEVICES } from '~/components/storefront/preview'
import { SectionList } from '~/components/storefront/section-list'
import { TopBar } from '~/components/storefront/top-bar'
import { useSiteDraft, type LoadedStorefront } from '~/components/storefront/use-site-draft'
import { binTitle, partOnSite, putPartBack, type SitePart } from '~/lib/bin'
import { canUseAssistant } from '~/lib/desk'
import type { PreviewSays, SectionAct } from '~/lib/preview-link'
import { siteChanges } from '~/lib/site-changes'
import { defaultSection, homePage, sectionName, sortedPages, type Section, type SiteConfig } from '~/lib/site-config'
import {
  addPage,
  addPart,
  copySection,
  findSection,
  insertSection,
  movePart,
  moveSection,
  removePage,
  removePart,
  removeSection,
  setHidden,
  setPageAddress,
  setWords,
  patchSection,
  type SitePick,
} from '~/lib/site-edit'
import type { StorefrontDomains } from '~/lib/types'

type Pane = 'build' | 'preview' | 'edit'
type Made = { id: string; page: string; words: string; note: string }

/** Below this one part of the builder is shown at a time. */
const NARROW = '(max-width: 980px)'
function useNarrow() {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(NARROW)
      query.addEventListener('change', changed)
      return () => query.removeEventListener('change', changed)
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  )
}

/**
 * The website builder: pages and their sections on the left, the page itself in the middle, and the
 * settings of what is picked, or the assistant, on the right.
 */
export function Builder({
  loaded,
  domains,
  problem,
  onReload,
  onSaveDomains,
}: {
  loaded: LoadedStorefront
  domains: StorefrontDomains
  /** Why it could not be loaded again. */
  problem: string
  onReload: () => Promise<void>
  onSaveDomains: (patch: { virtualSubdomain: string; customDomain: string }) => Promise<string>
}) {
  const [pick, setPick] = useState<SitePick>(() => ({ kind: 'page', page: homePage(loaded.site).slug }))
  const [pageSlug, setPageSlug] = useState(() => homePage(loaded.site).slug)
  const focusWords = useRef('')
  const draft = useSiteDraft(loaded, () => focusWords.current)
  const { site, setSite, now } = draft
  const bin = useBin()
  const assistant = useAssistantSession()
  const canAsk = canUseAssistant(useDesk().role)
  const narrow = useNarrow()

  const [wantedDevice, setDevice] = useState<Device | null>(null)
  const device = wantedDevice ?? (narrow ? 'phone' : 'desktop')
  const [looking, setLooking] = useState(false)
  const [pane, setPane] = useState<Pane>('build')
  const [seek, setSeek] = useState(0)
  /** Words the owner pointed at in the preview, to open in the settings. */
  const [point, setPoint] = useState<{ field: string; typing: boolean; n: number } | null>(null)
  const [adding, setAdding] = useState<{ at: number } | null>(null)
  const [made, setMade] = useState<Made | null>(null)
  const [trying, setTrying] = useState(false)
  const [error, setError] = useState('')
  const [saves, setSaves] = useState(0)
  const [fresh, setFresh] = useState(0)

  /* ---------------- where we are ---------------- */

  const page = site.pages.find((p) => p.slug === pageSlug) ?? homePage(site)
  // What was picked can be gone: undone, deleted, or taken off by the assistant.
  const at: SitePick =
    pick.kind === 'section' && !findSection(site, pick.page, pick.id)
      ? { kind: 'page', page: page.slug }
      : pick.kind === 'page' && !site.pages.some((p) => p.slug === pick.page)
        ? { kind: 'page', page: page.slug }
        : pick
  const picked = at.kind === 'section' ? findSection(site, at.page, at.id) : undefined
  focusWords.current = picked
    ? `the section “${sectionName(picked)}” (id ${picked.id}) on the page “${page.title}”`.slice(0, 240)
    : `the page “${page.title}”`.slice(0, 240)

  const say = useCallback((text: string) => bin.offerUndo(text, undefined, false), [bin])
  const fail = (e: unknown, words: string) => setError(e instanceof Error ? e.message : words)

  /** Opens something for editing. `show` also brings it into view in the preview. */
  const open = useCallback(
    (next: SitePick, how: { show?: boolean; stay?: boolean } = {}) => {
      setPick(next)
      if ('page' in next) setPageSlug(next.page)
      if (how.show !== false) setSeek((n) => n + 1)
      if (!how.stay) setPane('edit')
      setLooking(false)
      setPoint(null)
      assistant.setPanelOpen(false)
    },
    [assistant.setPanelOpen],
  )

  const goTo = useCallback((slug: string) => {
    setPageSlug(slug)
    setPick({ kind: 'page', page: slug })
    setPoint(null)
  }, [])

  /* ---------------- first words ---------------- */

  const greeted = useRef(false)
  useEffect(() => {
    if (greeted.current) return
    greeted.current = true
    if (loaded.draftError) setError(loaded.draftError)
    else if (loaded.syncError) setError(`Your offerings could not be brought in: ${loaded.syncError}`)
    else if (draft.restored) say('Your changes that were not saved are back.')
  }, [loaded, draft.restored, say])
  useEffect(() => {
    if (problem) setError(problem)
  }, [problem])

  /* ---------------- deleting, with a way back ---------------- */

  const takeDown = useRef<{ part: SitePart | null; down: () => void } | null>(null)
  useEffect(() => () => takeDown.current?.down(), [])
  useEffect(() => {
    // It came back another way, so an Undo for it would be wrong now.
    const { part, down } = takeDown.current ?? {}
    if (part && partOnSite(site, part)) {
      down?.()
      takeDown.current = null
    }
  }, [site])

  /** Takes something out, and says so with an Undo that also works after other changes. */
  function takeOut(title: string, next: (site: SiteConfig) => SiteConfig, part: SitePart | null, back: SitePick, also = '') {
    setSite(next)
    const after = now()
    const down = bin.offerUndo([`“${title}” is deleted from your draft.`, also].filter(Boolean).join(' '), () => {
      if (now() === after) draft.undo()
      else if (part) setSite((s) => putPartBack(s, part, true)?.site ?? s)
      else return 'You changed other things since. Use the Undo button at the top.'
      takeDown.current = null
      open(back, { stay: true })
      return `“${title}” is back.`
    })
    takeDown.current = { part, down }
  }

  /* ---------------- sections ---------------- */

  const act = (id: string, what: SectionAct) => {
    const index = page.sections.findIndex((s) => s.id === id)
    if (what === 'above' || what === 'below') {
      // An empty page has no section to be above or below.
      setAdding({ at: index < 0 ? 0 : index + (what === 'below' ? 1 : 0) })
      return
    }
    const section = page.sections[index]
    if (!section) return
    if (what === 'up' || what === 'down') {
      setSite((s) => moveSection(s, page.slug, id, index + (what === 'up' ? -1 : 1)))
      setSeek((n) => n + 1)
    } else if (what === 'hide') setSite((s) => setHidden(s, page.slug, id, !section.hidden))
    else if (what === 'copy') {
      const copied = copySection(now(), page.slug, id)
      if (!copied) return
      setSite(() => copied.site)
      setPick({ kind: 'section', page: page.slug, id: copied.id })
      setSeek((n) => n + 1)
    } else {
      setPick({ kind: 'page', page: page.slug })
      takeOut(
        sectionName(section),
        (s) => removeSection(s, page.slug, id),
        { kind: 'site-section', section, pageSlug: page.slug, pageTitle: page.title, index },
        { kind: 'section', page: page.slug, id },
      )
    }
  }

  const place = (section: Section) => {
    const index = adding?.at ?? page.sections.length
    setSite((s) => insertSection(s, page.slug, section, index))
    setAdding(null)
    open({ kind: 'section', page: page.slug, id: section.id })
  }

  const onPart = (id: string, part: string, what: PartAct) => {
    const slug = page.slug
    if (what !== 'delete') {
      setSite((s) => movePart(s, slug, id, part, what === 'earlier' ? -1 : 1))
      return
    }
    const section = findSection(now(), slug, id)
    const title = section?.type === 'timeline' ? section.items.find((i) => i.id === part)?.title || 'Step' : section?.type === 'columns' ? section.columns.find((c) => c.id === part)?.heading || 'Column' : ''
    setPick({ kind: 'section', page: slug, id })
    takeOut(title, (s) => removePart(s, slug, id, part), null, { kind: 'section', page: slug, id, part })
  }

  const onAddPart = (id: string) => {
    const added = addPart(now(), page.slug, id)
    if (!added) return
    setSite(() => added.site)
    open({ kind: 'section', page: page.slug, id, part: added.part })
  }

  /* ---------------- pages ---------------- */

  const onAddPage = (title: string) => {
    const added = addPage(now(), title)
    setSite(() => added.site)
    goTo(added.slug)
    setPane('build')
    say(`“${title.trim() || 'New page'}” is added to your draft. Add its first section.`)
  }

  const onDeletePage = (slug: string) => {
    const before = now()
    const pages = sortedPages(before)
    const gone = pages.find((p) => p.slug === slug)
    if (!gone || pages.length < 2) return
    const part: SitePart = { kind: 'site-page', page: gone, index: pages.indexOf(gone) }
    const home = homePage(removePage(before, slug))
    goTo(home.slug)
    setPane('build')
    takeOut(binTitle(part), (s) => removePage(s, slug), part, { kind: 'page', page: slug }, gone.isHome ? `“${home.title}” is the home page now.` : '')
  }

  const onAddress = (slug: string, wanted: string) => {
    const next = setPageAddress(now(), slug, wanted)
    setSite(() => next.site)
    goTo(next.slug)
  }

  /* ---------------- undo, save ---------------- */

  /** Shows what was undone or done again, so it never happens out of sight. */
  const step = useCallback(
    (which: 'undo' | 'redo') => {
      const { before, after } = draft[which]()
      if (before === after) return
      const where = siteChanges(before, after, true)[0]?.at
      if (!where) return
      setPick(where)
      if ('page' in where) setPageSlug(where.page)
      setSeek((n) => n + 1)
    },
    [draft.undo, draft.redo],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase()
      if (key === 'escape' && !e.defaultPrevented) setLooking(false)
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return
      if (key === 's') {
        e.preventDefault()
        onSave.current()
        return
      }
      if (key !== 'z' && key !== 'y') return
      // Inside a box the browser undoes letters, as people expect.
      if ((e.target as Element).closest('input:not([type=checkbox]):not([type=color]), textarea, select, dialog')) return
      e.preventDefault()
      step(key === 'y' || e.shiftKey ? 'redo' : 'undo')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step])

  const save = async () => {
    setError('')
    try {
      if (!(await draft.save())) return
      setSaves((n) => n + 1)
      say('Your draft is saved. Visitors do not see it yet.')
    } catch (e) {
      fail(e, 'The draft was not saved. Try again.')
    }
  }
  const onSave = useRef<() => void>(() => undefined)
  onSave.current = () => {
    if (draft.dirty) void save()
  }
  // Publishing saves too, and a preview that does not follow has to be loaded again.
  const wasLive = useRef(draft.publishedAt)
  useEffect(() => {
    if (wasLive.current === draft.publishedAt) return
    wasLive.current = draft.publishedAt
    setSaves((n) => n + 1)
  }, [draft.publishedAt])

  const onSync = async () => {
    // Saving brings the offerings in as well, and keeps what is not saved yet.
    if (draft.dirty) return save()
    await onReload()
    say('Your offerings are up to date.')
  }

  /* ---------------- a section the assistant made ---------------- */

  const madeSection = made ? findSection(site, made.page, made.id) : undefined
  const tryAgain = async () => {
    if (!made || !madeSection || trying) return
    setTrying(true)
    setError('')
    try {
      const next = await askForSection(made.words, now(), made.page, madeSection)
      const index = now().pages.find((p) => p.slug === made.page)?.sections.findIndex((s) => s.id === made.id) ?? -1
      if (index < 0) return
      if (!next) throw new Error('I have no other idea for that. Say it in other words with Add section.')
      setSite((s) => insertSection(removeSection(s, made.page, made.id), made.page, next.section, index))
      setMade({ ...made, id: next.section.id, note: next.note })
      setPick({ kind: 'section', page: made.page, id: next.section.id })
      setSeek((n) => n + 1)
    } catch (e) {
      fail(e, 'That did not work. Try again.')
    } finally {
      setTrying(false)
    }
  }

  /* ---------------- the preview ---------------- */

  const onSays = (says: PreviewSays) => {
    if (says.type === 'pick') {
      closePops()
      if (!says.pick) return setPick({ kind: 'page', page: page.slug })
      const { pick: said } = says
      const next: SitePick = said.kind === 'section' ? { kind: 'section', page: page.slug, id: said.id, ...(said.part ? { part: said.part } : {}) } : { kind: said.kind }
      open(next, { show: false, stay: true })
      if (said.kind === 'section' && said.field) setPoint((p) => ({ field: said.field!, typing: Boolean(says.typing), n: (p?.n ?? 0) + 1 }))
    } else if (says.type === 'words') {
      setSite((s) => setWords(s, page.slug, says.pick, says.field, says.index, says.value))
    } else if (says.type === 'act') act(says.id, says.act)
    else if (says.type === 'page') {
      if (site.pages.some((p) => p.slug === says.slug)) goTo(says.slug)
    } else if (says.type === 'key') {
      closePops()
      if (says.key === 'escape') setLooking(false)
      else step(says.key)
    } else if (says.type === 'problem') setError('The preview cannot show this yet. Undo the last change, or save and try again.')
  }

  const names = useMemo(() => Object.fromEntries(page.sections.map((s) => [s.id, sectionName(s)])), [page.sections])
  const shownPick = useMemo(
    () => (at.kind === 'section' && at.page === page.slug ? { kind: 'section' as const, id: at.id, ...(at.part ? { part: at.part } : {}) } : at.kind === 'header' || at.kind === 'footer' || at.kind === 'popup' ? { kind: at.kind } : null),
    [at.kind, at.kind === 'section' ? `${at.page}/${at.id}/${at.part}` : '', page.slug],
  )
  const shown = useMemo(
    () => ({ site, page: page.slug, mode: looking ? ('look' as const) : ('edit' as const), pick: shownPick, names, seek }),
    [site, page.slug, looking, shownPick, names, seek],
  )

  // A pane that was hidden could not scroll to what is picked.
  useEffect(() => {
    if (pane === 'preview') setSeek((n) => n + 1)
  }, [pane])

  // Open the words the owner clicked in the page, and put the cursor there unless they type in the page.
  const right = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!point || !right.current) return
    const [field] = point.field.split('.')
    const el = right.current.querySelector<HTMLElement>(`[data-name="${CSS.escape(field!)}"]`)
    if (!el) return
    const group = el.closest('details')
    if (group) group.open = true
    el.scrollIntoView({ block: 'nearest' })
    el.animate?.([{ backgroundColor: 'var(--nx-accent-soft)' }, { backgroundColor: 'transparent' }], 1400)
    if (!point.typing) el.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true })
  }, [point])

  const { setDock } = assistant
  const docked = canAsk && !narrow
  const chatting = docked && assistant.panelOpen
  /** Where a page is saved or live, or null when it is not there. */
  const address = (base: string, there: SiteConfig | null, slug: string) => {
    const found = there?.pages.find((p) => p.slug === slug)
    return found ? (found.isHome ? base : `${base}/${encodeURIComponent(slug)}`) : null
  }
  const sandbox = address(loaded.sandboxUrl, draft.saved, page.slug) ?? loaded.sandboxUrl
  const publicUrl = address(loaded.publicUrl, draft.live, page.slug) ?? loaded.publicUrl
  const px = DEVICES.find((d) => d.id === device)!.px
  const pickedName = picked ? sectionName(picked) : at.kind === 'page' ? page.title : at.kind === 'header' ? 'Header' : at.kind === 'footer' ? 'Footer' : at.kind === 'popup' ? 'Pop-up' : 'Site settings'

  return (
    <div className="nx-sb" data-pane={pane} data-looking={looking || undefined}>
      <h1 className="nx-sb-sr">Your website</h1>
      <TopBar
        draft={draft}
        page={page}
        device={device}
        onDevice={(next) => {
          setDevice(next)
          if (narrow) setPane('preview')
        }}
        looking={looking}
        onLook={() => {
          setLooking(!looking)
          setPane('preview')
        }}
        settingsOpen={at.kind === 'settings' && !chatting}
        publicUrl={loaded.publicUrl}
        more={[
          ...(draft.publishedAt ? [{ label: 'Open the live website', onPick: () => void window.open(publicUrl, '_blank', 'noopener') }] : []),
          { label: 'Open the saved draft in a new tab', onPick: () => void window.open(sandbox, '_blank', 'noopener') },
          ...(narrow
            ? DEVICES.filter((d) => d.id !== device).map((d) => ({
                label: `Show it as on a ${d.label.toLowerCase()}`,
                onPick: () => {
                  setDevice(d.id)
                  setPane('preview')
                },
              }))
            : []),
          { label: 'Load the preview again', onPick: () => setFresh((n) => n + 1) },
          { label: 'Open the Bin', onPick: () => bin.setOpen(true) },
        ]}
        onOpenPage={(slug) => {
          goTo(slug)
          if (pane === 'edit') setPane('build')
        }}
        onPick={open}
        onAddPage={onAddPage}
        onSave={() => void save()}
        onUndo={() => step('undo')}
        onRedo={() => step('redo')}
      />

      {error ? (
        <div className="nx-sb-error" role="alert">
          <span>{error}</span>
          <IconBtn icon="close" label="Close this message" onClick={() => setError('')} />
        </div>
      ) : null}

      <div className="nx-sb-tabs" role="group" aria-label="Part of the builder">
        {(
          [
            ['build', 'Build'],
            ['preview', 'Preview'],
            ['edit', 'Edit'],
          ] as const
        ).map(([id, words]) => (
          <button
            key={id}
            type="button"
            aria-pressed={pane === id}
            onClick={() => {
              setPane(id)
              setLooking(false)
            }}
          >
            {words}
          </button>
        ))}
      </div>

      <div className="nx-sb-panes">
        <aside className="nx-sb-left" aria-label="Sections of the page">
          <SectionList
            site={site}
            page={page}
            pick={at}
            onPick={open}
            onAct={act}
            onMove={(id, to) => {
              setSite((s) => moveSection(s, page.slug, id, to))
              setSeek((n) => n + 1)
            }}
            onRename={(id, label) => setSite((s) => patchSection(s, page.slug, id, { label: label.trim() || undefined }))}
            onAdd={() => setAdding({ at: page.sections.length })}
            onAddPart={onAddPart}
          />
        </aside>

        <section className="nx-sb-middle" aria-label="Preview">
          <PreviewFrame key={fresh} url={sandbox} savedKey={saves} px={px} title="Your website, as it is in the draft" shown={shown} onSays={onSays}>
            {(follows) =>
              follows === false && draft.dirty ? (
                <p className="nx-sb-behind" role="status">
                  This shows your saved draft. Save to see your changes here.
                </p>
              ) : null
            }
          </PreviewFrame>
          {madeSection && made ? (
            <div className="nx-sb-made" role="status">
              <img src={trying ? '/dolphin/thinking.webp' : '/dolphin/head-happy.webp'} alt="" width={44} height={44} />
              <p>
                <strong>{trying ? 'Making another one…' : `I made “${sectionName(madeSection)}” for you`}</strong>
                {trying ? null : <span>{made.note || 'It is in your draft. Fill in anything in [square brackets].'}</span>}
              </p>
              <div>
                <button type="button" className="nx-btn nx-btn-primary" disabled={trying} onClick={() => setMade(null)}>
                  Keep
                </button>
                <button type="button" className="nx-btn nx-btn-ghost" disabled={trying} onClick={() => void tryAgain()}>
                  Try another
                </button>
                <button
                  type="button"
                  className="nx-btn nx-btn-ghost"
                  disabled={trying}
                  onClick={() => {
                    setSite((s) => removeSection(s, made.page, made.id))
                    setMade(null)
                  }}
                >
                  Discard
                </button>
              </div>
            </div>
          ) : null}
          {looking ? (
            <button type="button" className="nx-btn nx-btn-primary nx-sb-float" onClick={() => setLooking(false)}>
              Back to editing
            </button>
          ) : narrow && !madeSection && at.kind !== 'page' ? (
            <button type="button" className="nx-btn nx-btn-primary nx-sb-float" onClick={() => setPane('edit')}>
              Edit “{pickedName}”
            </button>
          ) : null}
        </section>

        <aside className="nx-sb-right" aria-label={chatting ? 'Assistant' : 'Settings'}>
          {docked ? (
            <div className="nx-sb-side" role="group" aria-label="Edit it yourself, or ask">
              <button type="button" aria-pressed={!chatting} onClick={() => assistant.setPanelOpen(false)}>
                Edit
              </button>
              <button type="button" aria-pressed={chatting} onClick={() => assistant.setPanelOpen(true)}>
                Assistant
              </button>
            </div>
          ) : null}
          {docked ? <div ref={setDock} className="nx-sb-dock" hidden={!chatting} /> : null}
          <div ref={right} className="nx-sb-edit" hidden={chatting}>
            <Inspector
              site={site}
              setSite={setSite}
              pick={at}
              onPick={open}
              canAsk={canAsk}
              themes={loaded.themes}
              domains={domains}
              onSaveDomains={onSaveDomains}
              onSync={() => void onSync()}
              liveAt={(slug) => address(loaded.publicUrl, draft.live, slug)?.replace(/^https?:\/\//, '') ?? null}
              onAddPart={onAddPart}
              onPart={onPart}
              onAddress={onAddress}
              onDeletePage={onDeletePage}
            />
          </div>
        </aside>
      </div>

      {adding ? (
        <AddSection
          site={site}
          page={page.slug}
          where={
            !page.sections.length
              ? `The first one on ${page.title}`
              : adding.at < 1
                ? `At the top of ${page.title}`
                : `On ${page.title}, below “${sectionName(page.sections[Math.min(adding.at, page.sections.length) - 1]!)}”`
          }
          url={loaded.sandboxUrl}
          canAsk={canAsk}
          onAdd={(type) => {
            place(defaultSection(type))
            setMade(null)
          }}
          onMade={({ section, note, words }) => {
            place(section)
            setMade({ id: section.id, page: page.slug, words, note })
            setPane('preview')
          }}
          onClose={() => setAdding(null)}
        />
      ) : null}
    </div>
  )
}
