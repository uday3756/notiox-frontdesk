import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { PAYMENT_STATE_LABELS } from '~/lib/desk'
import { formatPlanPrice } from '~/lib/offering-format'
import { getPublicVisit } from '~/server/practice'

export const Route = createFileRoute('/visit/$token')({
  component: VisitPage,
})

function VisitPage() {
  const { token } = Route.useParams()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState<string | null>(null)
  const [data, setData] = useState<Awaited<ReturnType<typeof getPublicVisit>> | null>(null)

  useEffect(() => {
    let cancelled = false
    getPublicVisit({ data: { token } })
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
  }, [token])

  if (status === 'loading') {
    return (
      <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
        <p>Loading your page…</p>
      </main>
    )
  }
  if (status === 'error' || !data) {
    return (
      <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
        <h1>Page unavailable</h1>
        <p>{message}</p>
      </main>
    )
  }

  return (
    <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
      <p style={{ color: 'var(--nx-muted)' }}>{data.practice}</p>
      <h1 className="font-display">Your sessions</h1>
      <section className="nx-panel" style={{ marginBottom: '1rem' }}>
        <h2>Upcoming</h2>
        {data.upcoming.length === 0 ? (
          <p className="nx-panel-muted" style={{ margin: 0 }}>
            No upcoming sessions.
          </p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {data.upcoming.map((booking) => (
              <li key={booking.reference}>
                {booking.offering}
                {booking.starts_at ? ` · ${new Date(booking.starts_at).toLocaleString()}` : ''}
                {booking.place ? ` · ${booking.place}` : ''}
                {booking.payment_due
                  ? ` · Payment due ${formatPlanPrice({ amount: booking.amount, currency: booking.currency })}`
                  : ` · ${PAYMENT_STATE_LABELS[booking.payment_state]}`}
                {booking.status === 'requested' ? ' · Waiting for the desk to confirm' : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="nx-panel" style={{ marginBottom: '1rem' }}>
        <h2>Receipts</h2>
        {data.receipts.length === 0 ? (
          <p className="nx-panel-muted" style={{ margin: 0 }}>
            No receipts yet.
          </p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {data.receipts.map((booking) => (
              <li key={booking.reference}>
                {booking.reference} · {booking.offering} ·{' '}
                {formatPlanPrice({ amount: booking.amount, currency: booking.currency })} ·{' '}
                {PAYMENT_STATE_LABELS[booking.payment_state]}
              </li>
            ))}
          </ul>
        )}
      </section>
      {data.intakeUrl ? (
        <p>
          <a href={data.intakeUrl}>Fill the intake form</a>
        </p>
      ) : null}
    </main>
  )
}
