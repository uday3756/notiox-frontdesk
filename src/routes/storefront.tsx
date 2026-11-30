import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { StorefrontBuilder } from '~/components/storefront/builder-layout'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { getAccessToken } from '~/lib/session'
import type { SiteConfig, ThemeSummary } from '~/lib/site-config'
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
  const navigate = useNavigate()
  const fetchStorefront = useCallback(
    (accessToken: string | undefined) => getStorefront({ data: { accessToken } }),
    [],
  )
  const state = useOwnerQuery(fetchStorefront, { requireAuth: true })

  /** The draft the server has confirmed; the builder's undo baseline. */
  const [savedSite, setSavedSite] = useState<SiteConfig | null>(null)
  /** The last published snapshot, which the change count is measured against. */
  const [publishedSite, setPublishedSite] = useState<SiteConfig | null>(null)
  const [themes, setThemes] = useState<ThemeSummary[]>([])
  const [busy, setBusy] = useState<null | 'save' | 'publish' | 'sync'>(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [publishedAt, setPublishedAt] = useState<string | null>(null)
  const [domains, setDomains] = useState<StorefrontDomains | null>(null)
  const [domainsBusy, setDomainsBusy] = useState(false)
  const [domainsMsg, setDomainsMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const loaded = state.status === 'ready' ? state.data : null
  // A refetch (window focus) must never discard unsaved edits, so the baseline is
  // only adopted while nothing is in flight.
  const inFlight = useRef(false)
  inFlight.current = busy !== null || saving

  useEffect(() => {
    if (!loaded) return
    setThemes(loaded.themes)
    setPublishedAt(loaded.published?.publishedAt ?? null)
    if (inFlight.current) return
    setSavedSite((current) => current ?? loaded.site)
    setPublishedSite((current) => current ?? loaded.publishedConfig)
    setDomains(loaded.domains)
    if (loaded.draftError) {
      setMsg({ kind: 'err', text: loaded.draftError })
    } else if (loaded.syncError) {
      setMsg({ kind: 'err', text: `Offering sync failed: ${loaded.syncError}` })
    } else if (loaded.synced) {
      setMsg({ kind: 'ok', text: 'Offerings synced to the Notio Teams draft.' })
    }
  }, [loaded])

  // The server may hand back a different draft after a reload (offering sync).
  // Adopt it only when the builder is showing a clean, saved document.
  const adoptBaseline = useCallback((next: SiteConfig) => {
    setSavedSite(next)
  }, [])

  const onSave = useCallback(async (site: SiteConfig): Promise<SiteConfig | null> => {
    setSaving(true)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const result = await saveStorefrontDraft({ data: { accessToken, site } })
      setSavedSite(result.site)
      return result.site
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Draft save failed' })
      return null
    } finally {
      setSaving(false)
    }
  }, [])

  const onPublish = useCallback(async (site: SiteConfig): Promise<SiteConfig | null> => {
    if (!confirm(`Publish “${site.business.name}”? Visitors will see these changes.`)) return null
    setBusy('publish')
    setMsg(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const result = await publishStorefront({ data: { accessToken, site } })
      setSavedSite(result.site)
      setPublishedSite(result.publishedConfig ?? result.site)
      setPublishedAt(result.publishedAt)
      setMsg({
        kind: 'ok',
        text: `Published. Live at ${result.publicPath} — open ${result.publicUrl}`,
      })
      return result.site
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Publish failed' })
      return null
    } finally {
      setBusy(null)
    }
  }, [])

  const onSync = useCallback(async () => {
    const proceed = confirm(
      'Re-sync offerings? This reloads the draft from Front Desk and discards edits that have not been saved.',
    )
    if (!proceed) return
    setBusy('sync')
    setMsg(null)
    try {
      await state.reload()
      setMsg({ kind: 'ok', text: 'Offerings pulled from Front Desk and synced.' })
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Sync failed' })
    } finally {
      setBusy(null)
    }
  }, [state])

  const onSaveDomains = useCallback(
    async (patch: { virtualSubdomain?: string; customDomain?: string }) => {
      setDomainsBusy(true)
      setDomainsMsg(null)
      try {
        const accessToken = (await getAccessToken()) || undefined
        const result = await saveStorefrontDomains({ data: { accessToken, ...patch } })
        setDomains(result.domains)
        setDomainsMsg({ kind: 'ok', text: result.note || 'Domain settings saved.' })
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

  const onExit = useCallback(() => {
    navigate({ to: '/dashboard' })
  }, [navigate])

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
  if (!savedSite || !loaded || !domains) {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>No storefront draft yet.</p>
      </AppShell>
    )
  }

  return (
    <StorefrontBuilder
      key={loaded.ownerSlug}
      savedSite={savedSite}
      publishedSite={publishedSite}
      themes={themes}
      pageUrls={loaded.pageUrls}
      busy={busy}
      saving={saving}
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
      onExit={onExit}
      onBaseline={adoptBaseline}
    />
  )
}
