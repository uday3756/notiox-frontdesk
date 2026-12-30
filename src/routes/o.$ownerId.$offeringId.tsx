import { createFileRoute } from '@tanstack/react-router'
import { Fragment, useEffect, useState } from 'react'
import { useGoogleAnalytics } from '~/lib/analytics'
import { formatPlanPrice } from '~/lib/offering-format'
import { PublicRequestForm } from '~/components/PublicRequestForm'
import { getPublicOffering } from '~/server/catalog'
import { getPublicRequestByOwner } from '~/server/practice'

function formatDay(isoDay: string) {
  const [y, m, d] = isoDay.split('-').map(Number)
  return new Date(y!, m! - 1, d!).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

export const Route = createFileRoute('/o/$ownerId/$offeringId')({
  component: PublicOfferingPage,
})

function PublicOfferingPage() {
  const { ownerId, offeringId } = Route.useParams()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState<string | null>(null)
  const [data, setData] = useState<Awaited<ReturnType<typeof getPublicOffering>> | null>(null)
  const [request, setRequest] = useState<Awaited<ReturnType<typeof getPublicRequestByOwner>> | null>(null)
  useGoogleAnalytics(data?.gaMeasurementId)

  useEffect(() => {
    let cancelled = false
    getPublicOffering({ data: { ownerId, offeringId } })
      .then((row) => {
        if (cancelled) return
        setData(row)
        setStatus('ready')
        return getPublicRequestByOwner({ data: { ownerId, offeringId } })
      })
      .then((row) => {
        if (!cancelled && row) setRequest(row)
      })
      .catch((err) => {
        if (cancelled) return
        setMessage(err instanceof Error ? err.message : 'Not found')
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [ownerId, offeringId])

  if (status === 'loading') {
    return (
      <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
        <p>Loading offering…</p>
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

  const { offering, plans } = data
  const facts: { label: string; value: string }[] = []
  if (offering.offering_code) facts.push({ label: 'Code', value: offering.offering_code })
  facts.push({
    label: 'Where',
    value: offering.mode === 'online' ? 'Online' : offering.place || 'Onsite',
  })
  if (offering.is_one_to_one) facts.push({ label: 'Format', value: '1:1' })
  if (offering.term) {
    facts.push({ label: 'Term', value: offering.term === 'monthly' ? 'Monthly recurring' : 'Fixed term' })
  }
  if (offering.starts_on) facts.push({ label: 'Starts', value: formatDay(offering.starts_on) })
  if (offering.ends_on) facts.push({ label: 'Ends', value: formatDay(offering.ends_on) })

  return (
    <main style={{ maxWidth: 720, margin: '2rem auto', padding: '0 1rem' }}>
      {/* A private offering is for people who were sent the link, not for search engines. */}
      {offering.visibility === 'private' ? <meta name="robots" content="noindex" /> : null}
      {offering.image_url && (
        <img
          src={offering.image_url}
          alt=""
          style={{ width: '100%', maxHeight: 320, objectFit: 'cover', borderRadius: '0.6rem', marginBottom: '1rem' }}
        />
      )}
      {(offering.gallery_urls?.length ?? 0) > 0 && (
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
          {offering.gallery_urls.map((url) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              <img
                src={url}
                alt=""
                style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: '0.4rem' }}
              />
            </a>
          ))}
        </div>
      )}
      <p style={{ color: 'var(--nx-muted)' }}>{data.hostName}</p>
      <h1 className="font-display">{offering.title}</h1>
      {offering.description && <p>{offering.description}</p>}
      <dl
        style={{
          display: 'grid',
          gridTemplateColumns: 'auto 1fr',
          gap: '0.35rem 1rem',
          margin: '0 0 1rem',
        }}
      >
        {facts.map((f) => (
          <Fragment key={f.label}>
            <dt className="nx-label" style={{ margin: 0 }}>
              {f.label}
            </dt>
            <dd style={{ margin: 0 }}>{f.value}</dd>
          </Fragment>
        ))}
      </dl>
      {plans.length > 0 && (
        <section className="nx-panel" style={{ marginBottom: '1rem' }}>
          <h2>Plans</h2>
          <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'grid', gap: '0.35rem' }}>
            {plans.map((p) => (
              <li key={p.id}>
                {p.name} · <strong>{formatPlanPrice(p.price)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.sections.map((section) => (
        <section key={section.id} className="nx-panel" style={{ marginBottom: '1rem' }}>
          <h2>{section.title}</h2>
          {section.description && <p>{section.description}</p>}
          <ul>
            {data.sessions
              .filter((s) => s.section_id === section.id)
              .map((s) => (
                <li key={s.id} id={`session-${s.id}`}>
                  {s.title} · {new Date(s.starts_at).toLocaleString()}
                  {s.location ? ` · ${s.location}` : ''}
                </li>
              ))}
          </ul>
        </section>
      ))}
      {data.sessions.filter((s) => !s.section_id).length > 0 && (
        <section className="nx-panel">
          <h2>Sessions</h2>
          <ul>
            {data.sessions
              .filter((s) => !s.section_id)
              .map((s) => (
                <li key={s.id} id={`session-${s.id}`}>
                  {s.title} · {new Date(s.starts_at).toLocaleString()}
                </li>
              ))}
          </ul>
        </section>
      )}
      {request ? (
        <div style={{ marginTop: '1rem' }}>
          <PublicRequestForm data={request} />
        </div>
      ) : null}
    </main>
  )
}
