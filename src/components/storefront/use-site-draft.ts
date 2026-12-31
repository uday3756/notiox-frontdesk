import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clearOfferingDraft, loadOfferingDraft, offeringDraftKey, saveOfferingDraft } from '~/lib/offering-draft'
import { getAccessToken } from '~/lib/session'
import { same, siteChanges } from '~/lib/site-changes'
import type { SiteConfig } from '~/lib/site-config'
import { registerSiteDraftBridge } from '~/lib/site-draft-bridge'
import { change, redo, settle, startHistory, undo, type SiteHistory } from '~/lib/site-history'
import { publishStorefront, saveStorefrontDraft, type getStorefront } from '~/server/storefront'

export type LoadedStorefront = Awaited<ReturnType<typeof getStorefront>>

type State = { h: SiteHistory; saved: SiteConfig; live: SiteConfig | null; publishedAt: string | null }

/**
 * The draft being worked on: what it was, what is saved and what visitors see. Unsaved work stays in
 * this browser tab, so leaving the page or reloading does not lose it.
 */
export function useSiteDraft(loaded: LoadedStorefront, focus: () => string) {
  const key = offeringDraftKey(loaded.ownerSlug, 'website')
  const [restored] = useState(() => loadOfferingDraft<SiteConfig>(key, loaded.draftSavedAt))
  const [state, setState] = useState<State>(() => {
    const h = startHistory(loaded.site)
    return {
      h: restored ? change(h, restored, 0) : h,
      saved: loaded.site,
      live: loaded.published?.site ?? null,
      publishedAt: loaded.published?.publishedAt ?? null,
    }
  })
  const ref = useRef(state)
  const put = useCallback((next: Partial<State>) => {
    ref.current = { ...ref.current, ...next }
    setState(ref.current)
  }, [])
  const base = useRef(loaded.draftSavedAt)
  const [busy, setBusy] = useState<null | 'save' | 'publish'>(null)
  const working = useRef(false)

  const site = state.h.now
  const dirty = useMemo(() => !same(site, state.saved), [site, state.saved])
  const changes = useMemo(() => (state.live ? siteChanges(state.live, site) : []), [state.live, site])

  /** Loaded again: work that is not saved stays as it is. The server brings offerings in on save. */
  const first = useRef(loaded)
  useEffect(() => {
    if (first.current === loaded) return
    first.current = loaded
    const { h, saved } = ref.current
    const live = { live: loaded.published?.site ?? null, publishedAt: loaded.published?.publishedAt ?? null }
    if (loaded.draftError || !same(h.now, saved)) return put(live)
    base.current = loaded.draftSavedAt
    const onlyOfferings = same({ ...h.now, offerings: [] }, { ...loaded.site, offerings: [] })
    put({ ...live, saved: loaded.site, h: onlyOfferings ? settle(h, h.now, loaded.site) : change(h, loaded.site, Date.now()) })
  }, [loaded, put])

  useEffect(() => {
    const keep = () => (dirty ? saveOfferingDraft(key, base.current, site) : clearOfferingDraft(key))
    const later = window.setTimeout(keep, 400)
    window.addEventListener('pagehide', keep)
    return () => {
      window.clearTimeout(later)
      window.removeEventListener('pagehide', keep)
    }
  }, [key, dirty, site])
  // Going to another screen within that moment must not lose the last letters.
  useEffect(
    () => () => {
      const { h, saved } = ref.current
      if (!same(h.now, saved)) saveOfferingDraft(key, base.current, h.now)
    },
    [key],
  )

  const setSite = useCallback((mutate: (site: SiteConfig) => SiteConfig) => put({ h: change(ref.current.h, mutate(ref.current.h.now), Date.now()) }), [put])
  const now = useCallback(() => ref.current.h.now, [])
  const step = useCallback(
    (which: typeof undo) => {
      const before = ref.current.h.now
      put({ h: which(ref.current.h) })
      return { before, after: ref.current.h.now }
    },
    [put],
  )

  const focusRef = useRef(focus)
  focusRef.current = focus
  useEffect(() => {
    registerSiteDraftBridge({
      getSite: () => ref.current.h.now,
      getSaved: () => ref.current.saved,
      applySite: (next) => put({ h: change(ref.current.h, next, Date.now()) }),
      getFocus: () => focusRef.current(),
    })
    return () => registerSiteDraftBridge(null)
  }, [put])

  const run = useCallback(async <T,>(kind: 'save' | 'publish', work: () => Promise<T>): Promise<T | null> => {
    if (working.current) return null
    working.current = true
    setBusy(kind)
    try {
      return await work()
    } finally {
      working.current = false
      setBusy(null)
    }
  }, [])

  const save = useCallback(
    () =>
      run('save', async () => {
        const sent = ref.current.h.now
        const accessToken = (await getAccessToken()) || undefined
        const result = await saveStorefrontDraft({ data: { accessToken, site: sent, was: ref.current.saved } })
        base.current = result.savedAt
        put({ h: settle(ref.current.h, sent, result.site), saved: result.site })
        return result
      }),
    [put, run],
  )

  const publish = useCallback(
    () =>
      run('publish', async () => {
        const sent = ref.current.h.now
        const accessToken = (await getAccessToken()) || undefined
        const result = await publishStorefront({ data: { accessToken, site: sent, was: ref.current.saved } })
        base.current = result.savedAt
        put({ h: settle(ref.current.h, sent, result.site), saved: result.site, live: result.site, publishedAt: result.publishedAt })
        return result
      }),
    [put, run],
  )

  return {
    site,
    now,
    setSite,
    dirty,
    changes,
    saved: state.saved,
    live: state.live,
    publishedAt: state.publishedAt,
    restored: Boolean(restored),
    busy,
    save,
    publish,
    undoWhat: state.h.past.at(-1)?.what ?? null,
    redoWhat: state.h.future.at(-1)?.what ?? null,
    undo: useCallback(() => step(undo), [step]),
    redo: useCallback(() => step(redo), [step]),
  }
}

export type SiteDraft = ReturnType<typeof useSiteDraft>
