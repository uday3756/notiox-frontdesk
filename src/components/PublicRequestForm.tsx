import { useState } from 'react'
import { formatPlanPrice } from '~/lib/offering-format'
import { submitPublicRequest } from '~/server/practice'

type RequestData = {
  ownerId: string
  hostName: string
  offering: { id: string; title: string; description: string | null; mode: string; place: string | null }
  plans: { id: string; name: string; price: { amount: number; currency: string } }[]
  sessions: { id: string; title: string; starts_at: string; location: string | null }[]
}

export function PublicRequestForm({
  data,
  ownerSlug,
  planId,
}: {
  data: RequestData
  ownerSlug?: string
  planId?: string
}) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [plan, setPlan] = useState(planId || data.plans[0]?.id || '')
  const [sessionId, setSessionId] = useState(data.sessions[0]?.id || '')
  const [startsAt, setStartsAt] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reference, setReference] = useState<string | null>(null)

  if (reference) {
    return (
      <section className="nx-panel">
        <h2>Request sent</h2>
        <p>The desk will confirm this time. Reference {reference}.</p>
      </section>
    )
  }

  return (
    <form
      className="nx-panel nx-form-grid"
      onSubmit={async (event) => {
        event.preventDefault()
        setBusy(true)
        setError(null)
        try {
          const result = await submitPublicRequest({
            data: {
              requestId,
              ownerSlug,
              ownerId: ownerSlug ? undefined : data.ownerId,
              offeringId: data.offering.id,
              planId: plan || undefined,
              sessionId: sessionId || undefined,
              startsAt: sessionId ? undefined : startsAt || undefined,
              name,
              email,
            },
          })
          setReference(result.reference)
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not send the request.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <h2>Request a time</h2>
      <p className="nx-panel-muted">Pick an open time. The desk confirms the request. No payment is taken here.</p>
      {data.plans.length > 0 ? (
        <label>
          <span className="nx-label">Plan</span>
          <select className="nx-select" value={plan} onChange={(e) => setPlan(e.target.value)} required>
            {data.plans.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {formatPlanPrice(item.price)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {data.sessions.length > 0 ? (
        <label>
          <span className="nx-label">Open time</span>
          <select className="nx-select" value={sessionId} onChange={(e) => setSessionId(e.target.value)} required>
            {data.sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.title} · {new Date(session.starts_at).toLocaleString()}
                {session.location ? ` · ${session.location}` : ''}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label>
          <span className="nx-label">Preferred time</span>
          <input
            className="nx-input"
            type="datetime-local"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
          />
        </label>
      )}
      <label>
        <span className="nx-label">Your name</span>
        <input className="nx-input" value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label>
        <span className="nx-label">Email</span>
        <input className="nx-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      {error ? <p className="nx-field-error">{error}</p> : null}
      <button className="nx-btn nx-btn-primary" type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Send request'}
      </button>
    </form>
  )
}
