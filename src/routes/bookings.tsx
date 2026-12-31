import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { audienceLabels } from '~/lib/audience'
import { bookingStatus, paymentDue, PAYMENT_STATE_LABELS, type Booking } from '~/lib/desk'
import { formatPlanPrice } from '~/lib/offering-format'
import { getAccessToken } from '~/lib/session'
import { decideBookingRequest, listBookings, startBookingPayment } from '~/server/bookings'
import { sendVisitReminder } from '~/server/practice'

export const Route = createFileRoute('/bookings')({
  component: () => (
    <FeatureGate feature="offerings">
      <BookingsPage />
    </FeatureGate>
  ),
})

const FILTERS = [
  { id: 'all', label: 'All', match: () => true },
  {
    id: 'requests',
    label: 'Requests',
    match: (b: Booking) => bookingStatus(b) === 'requested',
  },
  {
    id: 'today',
    label: 'Today',
    match: (b: Booking) =>
      bookingStatus(b) === 'confirmed' &&
      Boolean(b.starts_at) &&
      new Date(b.starts_at!).toDateString() === new Date().toDateString(),
  },
  {
    id: 'upcoming',
    label: 'Upcoming',
    match: (b: Booking) =>
      bookingStatus(b) === 'confirmed' && Boolean(b.starts_at) && Date.parse(b.starts_at!) >= Date.now(),
  },
  {
    id: 'due',
    label: 'Payment due',
    match: (b: Booking) => bookingStatus(b) === 'confirmed' && paymentDue(b.payment_state) && b.amount > 0,
  },
  { id: 'waived', label: 'Waived', match: (b: Booking) => b.payment_state === 'waived' },
] as const

function BookingsPage() {
  const fetchBookings = useCallback(
    (accessToken: string | undefined) => listBookings({ data: { accessToken: accessToken! } }),
    [],
  )
  const state = useOwnerQuery(fetchBookings, { requireAuth: true })
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all')
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [qr, setQr] = useState<{ url: string; image: string } | null>(null)

  if (state.status !== 'ready') {
    return (
      <AppShell>
        {state.status === 'loading' ? (
          <p style={{ color: 'var(--nx-muted)' }}>Loading bookings…</p>
        ) : (
          <div className="nx-callout">{state.message}</div>
        )}
      </AppShell>
    )
  }

  const { bookings, paymentReady, remindersEnabled } = state.data
  const people = audienceLabels(state.data.audience)
  const active = FILTERS.find((f) => f.id === filter)!
  const q = query.trim().toLowerCase()
  const shown = bookings.filter(
    (b) =>
      active.match(b) &&
      (!q || `${b.client_name} ${b.offering_title} ${b.reference}`.toLowerCase().includes(q)),
  )

  async function run(bookingId: string, work: (accessToken: string) => Promise<void>) {
    setBusyId(bookingId)
    setMsg(null)
    try {
      const accessToken = (await getAccessToken())!
      await work(accessToken)
      await state.reload()
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'That did not work.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <AppShell>
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Bookings</h1>
          <p>
            {paymentReady
              ? 'Card and QR payments open a payment page. Pay later stays due until it is paid.'
              : 'This practice cannot take card or QR payments yet. Pay later and waived bookings can still be saved.'}
          </p>
        </div>
        <div className="nx-page-actions">
          <Link to="/book" className="nx-btn nx-btn-primary">
            Book a session
          </Link>
        </div>
      </header>

      {msg ? <div className="nx-callout">{msg}</div> : null}
      {qr ? (
        <div className="nx-panel" style={{ marginBottom: '1rem', textAlign: 'center' }}>
          <p className="nx-panel-muted">Ask the client to scan this QR to pay.</p>
          <img src={qr.image} alt="Payment QR" width={220} height={220} />
          <p>
            <a href={qr.url}>Open the payment page</a>
          </p>
        </div>
      ) : null}

      <div className="nx-filters nx-animate-in">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            className={filter === f.id ? 'nx-chip nx-chip-active' : 'nx-chip'}
            onClick={() => setFilter(f.id)}
          >
            {f.label} {bookings.filter(f.match).length}
          </button>
        ))}
        <input
          className="nx-input nx-book-filter"
          type="search"
          aria-label="Search bookings"
          placeholder={`Search ${people.singular}, offering or reference`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="nx-panel nx-animate-in-delay nx-table-scroll">
        {shown.length === 0 ? (
          <p className="nx-panel-muted" style={{ margin: 0 }}>
            {bookings.length ? 'No bookings match.' : 'No bookings yet.'}
          </p>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>{people.titleSingular}</th>
                <th>Offering</th>
                <th>Date</th>
                <th>Amount</th>
                <th>Payment</th>
                <th>Booked by</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((b) => {
                const status = bookingStatus(b)
                return (
                  <tr key={b.id}>
                    <td>
                      {b.client_id ? (
                        <Link to="/clients/$clientId" params={{ clientId: b.client_id }}>
                          <strong>{b.client_name}</strong>
                        </Link>
                      ) : (
                        <strong>{b.client_name}</strong>
                      )}
                      <div className="nx-cell-sub">
                        {b.reference}
                        {status === 'requested' ? ' · Request' : ''}
                        {status === 'declined' ? ' · Declined' : ''}
                        {b.client_email ? ` · ${b.client_email}` : ''}
                      </div>
                    </td>
                    <td>
                      {b.offering_title}
                      <div className="nx-cell-sub">
                        {[b.plan_name, b.session_title].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td>
                      {b.starts_at
                        ? new Date(b.starts_at).toLocaleString(undefined, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })
                        : '—'}
                    </td>
                    <td>{formatPlanPrice({ amount: b.amount, currency: b.currency })}</td>
                    <td>
                      <span className={`nx-pay-badge nx-pay-${b.payment_state}`}>
                        {PAYMENT_STATE_LABELS[b.payment_state]}
                      </span>
                    </td>
                    <td>
                      {b.created_by.name}
                      <div className="nx-cell-sub">
                        {b.created_by.role === 'staff' ? 'Staff' : 'Admin'} ·{' '}
                        {new Date(b.created_at).toLocaleDateString()}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'grid', gap: '0.35rem' }}>
                        {status === 'requested' ? (
                          <>
                            <button
                              type="button"
                              className="nx-btn nx-btn-primary"
                              disabled={busyId === b.id}
                              onClick={() =>
                                run(b.id, async (accessToken) => {
                                  await decideBookingRequest({
                                    data: { accessToken, bookingId: b.id, decision: 'confirm' },
                                  })
                                })
                              }
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="nx-btn nx-btn-ghost"
                              disabled={busyId === b.id}
                              onClick={() =>
                                run(b.id, async (accessToken) => {
                                  await decideBookingRequest({
                                    data: { accessToken, bookingId: b.id, decision: 'decline' },
                                  })
                                })
                              }
                            >
                              Decline
                            </button>
                          </>
                        ) : null}
                        {status === 'confirmed' && paymentDue(b.payment_state) && b.amount > 0 ? (
                          paymentReady ? (
                            <>
                              <button
                                type="button"
                                className="nx-btn nx-btn-ghost"
                                disabled={busyId === b.id}
                                onClick={() =>
                                  run(b.id, async (accessToken) => {
                                    const result = await startBookingPayment({
                                      data: { accessToken, bookingId: b.id, payment: 'card' },
                                    })
                                    window.location.assign(result.checkoutUrl)
                                  })
                                }
                              >
                                Take card
                              </button>
                              <button
                                type="button"
                                className="nx-btn nx-btn-ghost"
                                disabled={busyId === b.id}
                                onClick={() =>
                                  run(b.id, async (accessToken) => {
                                    const result = await startBookingPayment({
                                      data: { accessToken, bookingId: b.id, payment: 'qr' },
                                    })
                                    if (result.qrDataUrl) setQr({ url: result.checkoutUrl, image: result.qrDataUrl })
                                  })
                                }
                              >
                                Show QR
                              </button>
                            </>
                          ) : (
                            <span className="nx-cell-sub">Card and QR are not available yet.</span>
                          )
                        ) : null}
                        {status === 'confirmed' ? (
                          <button
                            type="button"
                            className="nx-btn nx-btn-ghost"
                            disabled={busyId === b.id || !remindersEnabled}
                            onClick={() =>
                              run(b.id, async (accessToken) => {
                                await sendVisitReminder({ data: { accessToken, bookingId: b.id, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } })
                                setMsg(b.reminder_sent_at ? 'Reminder sent again.' : 'Reminder sent.')
                              })
                            }
                          >
                            {!remindersEnabled
                              ? 'Reminders off'
                              : b.reminder_sent_at
                                ? 'Send reminder again'
                                : 'Send reminder'}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </AppShell>
  )
}
