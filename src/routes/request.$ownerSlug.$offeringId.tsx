import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { PublicRequestForm } from '~/components/PublicRequestForm'
import { getPublicRequest } from '~/server/practice'

export const Route = createFileRoute('/request/$ownerSlug/$offeringId')({
  validateSearch: (search: Record<string, unknown>) =>
    typeof search.plan === 'string' ? { plan: search.plan } : {},
  component: RequestPage,
})

function RequestPage() {
  const { ownerSlug, offeringId } = Route.useParams()
  const search = Route.useSearch()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState<string | null>(null)
  const [data, setData] = useState<Awaited<ReturnType<typeof getPublicRequest>> | null>(null)

  useEffect(() => {
    let cancelled = false
    getPublicRequest({ data: { ownerSlug, offeringId } })
      .then((row) => {
        if (cancelled) return
        setData(row)
        setStatus('ready')
      })
      .catch((error) => {
        if (cancelled) return
        setMessage(error instanceof Error ? error.message : 'Not found')
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [ownerSlug, offeringId])

  if (status === 'loading') {
    return (
      <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
        <p>Loading open times…</p>
      </main>
    )
  }
  if (status === 'error' || !data) {
    return (
      <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
        <h1>Offering unavailable</h1>
        <p>{message}</p>
      </main>
    )
  }

  return (
    <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
      <p style={{ color: 'var(--nx-muted)' }}>{data.hostName}</p>
      <h1 className="font-display">{data.offering.title}</h1>
      {data.offering.description ? <p>{data.offering.description}</p> : null}
      <PublicRequestForm data={data} ownerSlug={ownerSlug} planId={search.plan} />
    </main>
  )
}
