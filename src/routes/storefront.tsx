import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { Builder } from '~/components/storefront/builder'
import type { LoadedStorefront } from '~/components/storefront/use-site-draft'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { getAccessToken } from '~/lib/session'
import type { StorefrontDomains } from '~/lib/types'
import { getStorefront } from '~/server/storefront'
import { saveStorefrontDomains } from '~/server/storefront-domains'

export const Route = createFileRoute('/storefront')({
  component: () => (
    <FeatureGate feature="storefront">
      <StorefrontRoute />
    </FeatureGate>
  ),
})

const fetchStorefront = (accessToken: string | undefined) => getStorefront({ data: { accessToken } })

function StorefrontRoute() {
  const state = useOwnerQuery(fetchStorefront, { requireAuth: true })
  // Loading it again must not take the builder off the screen, with all that is open in it.
  const [loaded, setLoaded] = useState<LoadedStorefront | null>(null)
  const [domains, setDomains] = useState<StorefrontDomains | null>(null)
  const { reload } = state
  const ready = state.status === 'ready' ? state.data : null
  useEffect(() => {
    if (!ready) return
    setLoaded(ready)
    setDomains(ready.domains)
  }, [ready])

  useEffect(() => {
    const again = () => void reload()
    window.addEventListener('nx-storefront-reload', again)
    return () => window.removeEventListener('nx-storefront-reload', again)
  }, [reload])

  const onSaveDomains = useCallback(async (patch: { virtualSubdomain: string; customDomain: string }) => {
    const accessToken = (await getAccessToken()) || undefined
    const result = await saveStorefrontDomains({ data: { accessToken, ...patch } })
    setDomains(result.domains)
    return result.note || 'The address is saved.'
  }, [])

  const problem = state.status === 'error' ? state.message : ''
  return (
    <AppShell>
      {loaded && domains ? (
        <Builder loaded={loaded} domains={domains} problem={problem} onReload={reload} onSaveDomains={onSaveDomains} />
      ) : problem ? (
        <div className="nx-callout">{problem}</div>
      ) : (
        <p className="nx-sb-opening" role="status">
          Opening your website…
        </p>
      )}
    </AppShell>
  )
}
