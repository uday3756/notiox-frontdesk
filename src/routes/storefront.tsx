import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { StorefrontBuilder } from '~/components/storefront/builder-layout'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { registerSiteDraftBridge } from '~/lib/site-draft-bridge'
import { getAccessToken } from '~/lib/session'
import {
  siteFingerprint,
  type SiteConfig,
  type ThemeSummary,
} from '~/lib/site-config'
import { getStorefront, publishStorefront, saveStorefrontDraft } from '~/server/storefront'
import { saveStorefrontDomains } from '~/server/storefront-domains'
import type { StorefrontDomains } from '~/lib/types'

export const Route = createFileRoute('/storefront')({
  component: () => (
    <FeatureGate feature="storefront">
      <StorefrontRoute />
    </FeatureGate>
  ),
})

function StorefrontRoute() {
  const fetchStorefront = useCallback(
    (accessToken: string | undefined) => getStorefront({ data: { accessToken } }),
    [],
  )
  const state = useOwnerQuery(fetchStorefront, { requireAuth: true })

  const [draft, setDraft] = useState<SiteConfig | null>(null)
  const [saved, setSaved] = useState<SiteConfig | null>(null)
  const [themes, setThemes] = useState<ThemeSummary[]>([])
  const [busy, setBusy] = useState<null | 'save' | 'publish' | 'sync'>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [previewKey, setPreviewKey] = useState(0)
  const [publishedAt, setPublishedAt] = useState<string | null>(null)
  const [domains, setDomains] = useState<StorefrontDomains | null>(null)
  const [domainsBusy, setDomainsBusy] = useState(false)
  const [domainsMsg, setDomainsMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const loaded = state.status === 'ready' ? state.data : null
  const dirtyRef = useRef(false)

  useEffect(() => {
    const reload = () => {
      void state.reload()
    }
    window.addEventListener('nx-storefront-reload', reload)
    return () => window.removeEventListener('nx-storefront-reload', reload)
  }, [state.reload])

  useEffect(() => {
    if (!loaded) return
    setThemes(loaded.themes)
    setPublishedAt(loaded.published?.publishedAt ?? null)
    // A refetch (window focus) must never discard unsaved edits.
    if (dirtyRef.current) {
      if (loaded.syncError) {
        setMsg({ kind: 'err', text: `Offering sync failed: ${loaded.syncError}` })
      }
      return
    }
    setDraft(loaded.site)
    setSaved(loaded.site)
    setDomains(loaded.domains)
    if (loaded.draftError) {
      setMsg({ kind: 'err', text: loaded.draftError })
    } else if (loaded.syncError) {
      setMsg({ kind: 'err', text: `Offering sync failed: ${loaded.syncError}` })
    } else if (loaded.synced) {
      setMsg({ kind: 'ok', text: 'Offerings synced to the Notio Teams draft.' })
    }
  }, [loaded])

  const dirty = useMemo(() => siteFingerprint(draft) !== siteFingerprint(saved), [draft, saved])
  dirtyRef.current = dirty

  const setSite = useCallback((mutate: (site: SiteConfig) => SiteConfig) => {
    setDraft((current) => (current ? mutate(current) : current))
  }, [])

  const draftRef = useRef(draft)
  draftRef.current = draft
  const savedRef = useRef(saved)
  savedRef.current = saved
  useEffect(() => {
    registerSiteDraftBridge({
      getSite: () => draftRef.current,
      getSaved: () => savedRef.current,
      applySite: (site) => setDraft(site),
    })
    return () => registerSiteDraftBridge(null)
  }, [])

  const reloadPreview = useCallback(() => setPreviewKey((key) => key + 1), [])

  const onSave = useCallback(async () => {
    if (!draft) return
    setBusy('save')
    setMsg(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const result = await saveStorefrontDraft({ data: { accessToken, site: draft, was: saved ?? undefined } })
      setDraft(result.site)
      setSaved(result.site)
      setMsg({ kind: 'ok', text: 'Draft saved. Refresh the preview to see it in the sandbox.' })
      reloadPreview()
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Draft save failed' })
    } finally {
      setBusy(null)
    }
  }, [draft, saved, reloadPreview])

  const onPublish = useCallback(async () => {
    if (!draft) return
    if (!confirm(`Publish “${draft.business.name}”?`)) return
    setBusy('publish')
    setMsg(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const result = await publishStorefront({ data: { accessToken, site: draft, was: saved ?? undefined } })
      setDraft(result.site)
      setSaved(result.site)
      setPublishedAt(result.publishedAt)
      setMsg({
        kind: 'ok',
        text: `Published. Live at ${result.publicPath} — open ${result.publicUrl}`,
      })
      reloadPreview()
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Publish failed' })
    } finally {
      setBusy(null)
    }
  }, [draft, saved, reloadPreview])

  const onSync = useCallback(async () => {
    if (dirtyRef.current) {
      const proceed = confirm(
        'Re-sync offerings? This reloads the draft from Front Desk and discards your unsaved edits.',
      )
      if (!proceed) return
    }
    setBusy('sync')
    setMsg(null)
    try {
      await state.reload()
      setMsg({ kind: 'ok', text: 'Offerings pulled from Front Desk and synced.' })
      reloadPreview()
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Sync failed' })
    } finally {
      setBusy(null)
    }
  }, [state, reloadPreview])

  const onSaveDomains = useCallback(
    async (patch: { virtualSubdomain?: string; customDomain?: string }) => {
      setDomainsBusy(true)
      setDomainsMsg(null)
      try {
        const accessToken = (await getAccessToken()) || undefined
        const result = await saveStorefrontDomains({ data: { accessToken, ...patch } })
        setDomains(result.domains)
        setDomainsMsg({
          kind: 'ok',
          text: result.note || 'Domain settings saved.',
        })
      } catch (e) {
        setDomainsMsg({
          kind: 'err',
          text: e instanceof Error ? e.message : 'Could not save domain settings',
        })
      } finally {
        setDomainsBusy(false)
      }
    },
    [],
  )

  if (state.status === 'loading') {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>Opening storefront…</p>
      </AppShell>
    )
  }
  if (state.status === 'error') {
    return (
      <AppShell>
        <div className="nx-callout">{state.message}</div>
      </AppShell>
    )
  }
  if (!draft || !loaded || !domains) {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>No storefront draft yet.</p>
      </AppShell>
    )
  }

  return (
    <AppShell>
      <StorefrontBuilder
        site={draft}
        setSite={setSite}
        themes={themes}
        pageUrls={loaded.pageUrls}
        busy={busy}
        dirty={dirty}
        onSave={onSave}
        onPublish={onPublish}
        onSync={onSync}
        publishedAt={publishedAt}
        sandboxUrl={loaded.sandboxUrl}
        publicUrl={loaded.publicUrl}
        frontdeskOfferingCount={loaded.frontdeskOfferingCount}
        domains={domains}
        onSaveDomains={onSaveDomains}
        domainsBusy={domainsBusy}
        domainsMsg={domainsMsg}
        msg={msg}
        setMsg={setMsg}
      />
    </AppShell>
  )
}
