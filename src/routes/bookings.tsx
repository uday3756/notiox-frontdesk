import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { audienceLabels } from '~/lib/audience'
import { PAYMENT_STATE_LABELS, type Booking } from '~/lib/desk'
import { formatPlanPrice } from '~/lib/offering-format'
import { listBookings } from '~/server/bookings'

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
    id: 'today',
    label: 'Today',
    match: (b: Booking) =>
      Boolean(b.starts_at) && new Date(b.starts_at!).toDateString() === new Date().toDateString(),
  },
  {
    id: 'upcoming',
    label: 'Upcoming',
    match: (b: Booking) => Boolean(b.starts_at) && Date.parse(b.starts_at!) >= Date.now(),
  },
  {
    id: 'due',
    label: 'Payment pending',
    match: (b: Booking) => b.payment_state !== 'waived' && b.amount > 0,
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

  const { bookings } = state.data
  const people = audienceLabels(state.data.audience)
  const active = FILTERS.find((f) => f.id === filter)!
  const q = query.trim().toLowerCase()
  const shown = bookings.filter(
    (b) =>
      active.match(b) &&
      (!q || `${b.client_name} ${b.offering_title} ${b.reference}`.toLowerCase().includes(q)),
  )

  return (
    <AppShell>
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Bookings</h1>
          <p>No payment provider is connected, so nothing here has been charged.</p>
        </div>
        <div className="nx-page-actions">
          <Link to="/book" className="nx-btn nx-btn-primary">
            Book a session
          </Link>
        </div>
      </header>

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
              </tr>
            </thead>
            <tbody>
              {shown.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link to="/clients/$clientId" params={{ clientId: b.client_id }}>
                      <strong>{b.client_name}</strong>
                    </Link>
                    <div className="nx-cell-sub">{b.reference}</div>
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
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </AppShell>
  )
}
