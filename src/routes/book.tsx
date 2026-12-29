import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { KIND_LABELS } from '~/components/offerings/create-panel'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { audienceLabels } from '~/lib/audience'
import {
  needsAmount,
  PAYMENT_CHOICES,
  PAYMENT_STATE_LABELS,
  type Booking,
  type PaymentChoice,
} from '~/lib/desk'
import { formatPlanPrice } from '~/lib/offering-format'
import { getAccessToken } from '~/lib/session'
import { createBooking, getBookingDesk } from '~/server/bookings'

export const Route = createFileRoute('/book')({
  validateSearch: (search: Record<string, unknown>): { client?: string } =>
    typeof search.client === 'string' ? { client: search.client } : {},
  component: () => (
    <FeatureGate feature="offerings">
      <BookPage />
    </FeatureGate>
  ),
})

const STEPS = ['Offering', 'Client', 'Time', 'Payment'] as const

type Desk = Awaited<ReturnType<typeof getBookingDesk>>
type Offering = Desk['offerings'][number]
type Person = Desk['clients'][number]
type Session = Offering['sessions'][number]

type Draft = {
  requestId: string
  offeringId: string
  clientId: string
  planId: string
  sessionId: string
  startsAt: string
  amount: string
  currency: string
  payment: PaymentChoice | ''
}

function emptyDraft(clientId = ''): Draft {
  return {
    requestId: crypto.randomUUID(),
    offeringId: '',
    clientId,
    planId: '',
    sessionId: '',
    startsAt: '',
    amount: '',
    currency: 'INR',
    payment: '',
  }
}

const formatOf = (o: Offering) => (o.is_one_to_one ? '1:1' : KIND_LABELS[o.kind])
const nameOf = (p: Person) => p.name || p.email

function initials(text: string) {
  const words = text.trim().split(/\s+/)
  return ((words[0]?.[0] || '') + (words[1]?.[0] || '')).toUpperCase()
}

function priceLabel(o: Offering) {
  if (!o.plans.length) return 'No plan'
  const cheapest = [...o.plans].sort((a, b) => a.price.amount - b.price.amount)[0]!
  const price = formatPlanPrice(cheapest.price)
  return o.plans.length > 1 ? `From ${price}` : price
}

const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`

function BookPage() {
  const fetchDesk = useCallback(
    (accessToken: string | undefined) => getBookingDesk({ data: { accessToken: accessToken! } }),
    [],
  )
  const state = useOwnerQuery(fetchDesk, { requireAuth: true })
  const { client } = Route.useSearch()

  return (
    <AppShell>
      {state.status === 'loading' ? (
        <p style={{ color: 'var(--nx-muted)' }}>Loading offerings…</p>
      ) : state.status === 'error' ? (
        <div className="nx-callout">{state.message}</div>
      ) : (
        <BookingFlow desk={state.data} initialClient={client} />
      )}
    </AppShell>
  )
}

function BookingFlow({ desk, initialClient }: { desk: Desk; initialClient?: string }) {
  const people = audienceLabels(desk.audience)
  const preset = desk.clients.some((c) => c.id === initialClient) ? initialClient : ''
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(preset))
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Booking | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null)

  const set = (patch: Partial<Draft>) => {
    setError(null)
    setDraft((current) => ({ ...current, ...patch }))
  }
  const go = (next: number) => {
    setError(null)
    setStep(next)
    window.scrollTo({ top: 0 })
  }

  const offering = desk.offerings.find((o) => o.id === draft.offeringId) || null
  const client = desk.clients.find((c) => c.id === draft.clientId) || null
  const plan = offering?.plans.find((p) => p.id === draft.planId) || null
  const session = offering?.sessions.find((s) => s.id === draft.sessionId) || null
  const price = plan
    ? plan.price
    : { amount: Number(draft.amount) || 0, currency: draft.currency || 'INR' }
  const startsAt =
    session?.starts_at ?? (draft.startsAt ? new Date(draft.startsAt).toISOString() : null)
  const priced = Boolean(offering && (!offering.plans.length || plan))

  function missing(index: number): string | null {
    if (index === 0) return offering ? null : 'Pick an offering.'
    if (index === 1) return client ? null : `Pick a ${people.singular}.`
    if (index === 2) {
      if (offering?.plans.length && !plan) return 'Pick a plan.'
      if (offering?.sessions.length && !session) return 'Pick a time.'
      if (!offering?.plans.length) {
        if (Number(draft.amount) < 0) return 'Enter a valid amount.'
        if (!/^[A-Z]{3}$/.test(price.currency)) return 'Currency is a 3-letter code such as INR.'
      }
      return null
    }
    if (!draft.payment) return 'Pick a payment option.'
    if (price.amount <= 0 && needsAmount(draft.payment)) {
      return 'This booking has no amount. Use Pay later or Waive payment.'
    }
    if (needsAmount(draft.payment) && !desk.paymentReady) {
      return draft.payment === 'qr'
        ? 'This practice cannot take QR payments yet.'
        : 'This practice cannot take card payments yet.'
    }
    return null
  }

  function next() {
    const problem = missing(step)
    if (problem) return setError(problem)
    go(step + 1)
  }

  async function confirm() {
    const problem = missing(0) || missing(1) || missing(2) || missing(3)
    if (problem) return setError(problem)
    setBusy(true)
    setError(null)
    try {
      const accessToken = (await getAccessToken())!
      const result = await createBooking({
        data: {
          accessToken,
          requestId: draft.requestId,
          offeringId: draft.offeringId,
          clientId: draft.clientId,
          planId: plan?.id,
          sessionId: session?.id,
          startsAt: session ? undefined : (startsAt ?? undefined),
          amount: plan ? undefined : price.amount,
          currency: plan ? undefined : price.currency,
          payment: draft.payment as PaymentChoice,
        },
      })
      if (result.checkoutUrl && draft.payment === 'card') {
        window.location.assign(result.checkoutUrl)
        return
      }
      setCheckoutUrl(result.checkoutUrl || null)
      setQrDataUrl(result.qrDataUrl || null)
      setDone(result.booking)
      window.scrollTo({ top: 0 })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Booking failed')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <section className="nx-panel nx-book-done nx-animate-in" aria-live="polite">
        <div className="nx-book-tick" aria-hidden>
          ✓
        </div>
        <h1 className="font-display">Booked</h1>
        <p className="nx-panel-muted">Reference {done.reference}</p>
        <dl className="nx-book-summary">
          <dt>{people.titleSingular}</dt>
          <dd>{done.client_name}</dd>
          <dt>Offering</dt>
          <dd>{done.offering_title}</dd>
          {done.plan_name ? (
            <>
              <dt>Plan</dt>
              <dd>{done.plan_name}</dd>
            </>
          ) : null}
          {done.starts_at ? (
            <>
              <dt>When</dt>
              <dd>
                {dayLabel(done.starts_at)}, {timeLabel(done.starts_at)}
              </dd>
            </>
          ) : null}
          <dt>Amount</dt>
          <dd>{formatPlanPrice({ amount: done.amount, currency: done.currency })}</dd>
          <dt>Payment</dt>
          <dd>
            <span className={`nx-pay-badge nx-pay-${done.payment_state}`}>
              {PAYMENT_STATE_LABELS[done.payment_state]}
            </span>
          </dd>
        </dl>
        {qrDataUrl && checkoutUrl ? (
          <div style={{ textAlign: 'center', marginBottom: '1rem' }}>
            <p className="nx-panel-muted">Ask the client to scan this QR to pay.</p>
            <img src={qrDataUrl} alt="Payment QR" width={220} height={220} />
            <p>
              <a href={checkoutUrl}>Open the payment page</a>
            </p>
          </div>
        ) : null}
        <div className="nx-page-actions" style={{ justifyContent: 'center' }}>
          <button
            type="button"
            className="nx-btn nx-btn-primary"
            onClick={() => {
              setDraft(emptyDraft())
              setDone(null)
              setQrDataUrl(null)
              setCheckoutUrl(null)
              setStep(0)
            }}
          >
            Book another session
          </button>
          <Link to="/bookings" className="nx-btn nx-btn-ghost">
            View bookings
          </Link>
        </div>
      </section>
    )
  }

  const total = formatPlanPrice(price)
  const confirmLabel = {
    '': 'Save booking',
    card: desk.paymentReady ? 'Save booking and take card payment' : 'Card payment is not available',
    qr: desk.paymentReady ? 'Save booking and show QR' : 'QR payment is not available',
    later: 'Save booking, pay later',
    waived: `Save booking, waive ${total}`,
  }[draft.payment]

  return (
    <>
      <header className="nx-book-head nx-animate-in">
        <h1 className="font-display">Book a session</h1>
        <ol className="nx-wizard-steps" aria-label="Booking steps">
          {STEPS.map((label, index) => {
            const kind = index === step ? 'current' : index < step ? 'done' : 'todo'
            return (
              <li key={label}>
                <button
                  type="button"
                  className={`nx-wizard-step nx-wizard-step-${kind}`}
                  aria-current={index === step ? 'step' : undefined}
                  disabled={index >= step || busy}
                  onClick={() => go(index)}
                >
                  <span className="nx-wizard-dot">{index < step ? '✓' : index + 1}</span>
                  <span>{label}</span>
                </button>
              </li>
            )
          })}
        </ol>
      </header>

      <div className={step === 0 ? undefined : 'nx-book-layout'}>
        <div>
          {step === 0 && (
            <ChooseStep
              offerings={desk.offerings}
              selected={draft.offeringId}
              onChoose={(o) => {
                if (o.id !== draft.offeringId) {
                  set({
                    offeringId: o.id,
                    planId: o.plans.length === 1 ? o.plans[0]!.id : '',
                    sessionId: '',
                    startsAt: '',
                    amount: '',
                    payment: '',
                  })
                }
                go(1)
              }}
            />
          )}

          {step === 1 && (
            <WhoStep
              clients={desk.clients}
              people={people}
              selected={draft.clientId}
              onSelect={(id) => set({ clientId: id })}
            />
          )}

          {step === 2 && offering && client && (
            <div className="nx-book-stack">
              <div>
                <h2 className="nx-book-question font-display">Plan and time</h2>
                <p className="nx-panel-muted">Booking for {nameOf(client)}</p>
              </div>

              {offering.plans.length > 0 ? (
                <fieldset className="nx-choice-grid">
                  <legend className="nx-label">Plan</legend>
                  {offering.plans.map((p) => (
                    <label key={p.id} className="nx-choice">
                      <input
                        type="radio"
                        name="plan"
                        checked={draft.planId === p.id}
                        onChange={() => set({ planId: p.id, payment: '' })}
                      />
                      <strong>{p.name}</strong>
                      <small>{formatPlanPrice(p.price)}</small>
                    </label>
                  ))}
                </fieldset>
              ) : (
                <div className="nx-book-pair">
                  <label>
                    <span className="nx-label">Amount (no plan is attached)</span>
                    <input
                      className="nx-input"
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      placeholder="0"
                      value={draft.amount}
                      onChange={(e) => set({ amount: e.target.value, payment: '' })}
                    />
                  </label>
                  <label>
                    <span className="nx-label">Currency</span>
                    <input
                      className="nx-input"
                      maxLength={3}
                      value={draft.currency}
                      onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
                    />
                  </label>
                </div>
              )}

              {offering.sessions.length > 0 ? (
                <SessionPicker
                  sessions={offering.sessions}
                  selected={draft.sessionId}
                  onSelect={(id) => set({ sessionId: id })}
                />
              ) : (
                <label>
                  <span className="nx-label">Date and time (optional, no sessions scheduled)</span>
                  <input
                    className="nx-input"
                    type="datetime-local"
                    value={draft.startsAt}
                    onChange={(e) => set({ startsAt: e.target.value })}
                  />
                </label>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="nx-book-stack">
              <div>
                <h2 className="nx-book-question font-display">Payment</h2>
                <p className="nx-panel-muted">How should this session be paid?</p>
              </div>
              <fieldset className="nx-choice-list nx-panel">
                <legend className="nx-sr-only">Payment method</legend>
                {PAYMENT_CHOICES.map((choice) => {
                  const unavailable = price.amount <= 0 && needsAmount(choice.id)
                  const blocked = needsAmount(choice.id) && !desk.paymentReady
                  const hint = unavailable
                    ? 'There is nothing to charge.'
                    : blocked
                      ? choice.id === 'qr'
                        ? 'This practice cannot take QR payments yet.'
                        : 'This practice cannot take card payments yet.'
                      : choice.id === 'card'
                        ? 'The client pays by card on the next screen.'
                        : choice.id === 'qr'
                          ? 'A QR opens so the client can pay from their phone.'
                          : choice.hint
                  return (
                    <label key={choice.id} className="nx-choice">
                      <input
                        type="radio"
                        name="payment"
                        disabled={unavailable || blocked}
                        checked={draft.payment === choice.id}
                        onChange={() => set({ payment: choice.id })}
                      />
                      <strong>{choice.label}</strong>
                      <small>{hint}</small>
                    </label>
                  )
                })}
              </fieldset>
            </div>
          )}
        </div>

        {step > 0 && offering ? (
          <aside className="nx-panel nx-book-aside" aria-label="This booking">
            <h3 className="nx-label">This booking</h3>
            {client ? (
              <div className="nx-book-line">
                <span>
                  <strong>{nameOf(client)}</strong>
                  <small>{client.email}</small>
                </span>
                {step > 1 ? (
                  <button type="button" className="nx-book-edit" onClick={() => go(1)}>
                    Edit
                  </button>
                ) : null}
              </div>
            ) : null}
            <div className="nx-book-line">
              <span>
                <strong>{offering.title}</strong>
                <small>
                  {formatOf(offering)} · {offering.where}
                </small>
                {plan ? <small>{plan.name}</small> : null}
                {startsAt ? (
                  <small>
                    {dayLabel(startsAt)}, {timeLabel(startsAt)}
                  </small>
                ) : null}
              </span>
              <button type="button" className="nx-book-edit" onClick={() => go(0)}>
                Edit
              </button>
            </div>
            <div className="nx-book-line nx-book-total">
              <span>Total</span>
              <strong>{priced ? total : priceLabel(offering)}</strong>
            </div>
          </aside>
        ) : null}
      </div>

      {error ? (
        <p className="nx-field-error" role="alert">
          {error}
        </p>
      ) : null}

      {step > 0 && (
        <div className="nx-book-nav">
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            disabled={busy}
            onClick={() => go(step - 1)}
          >
            Back
          </button>
          {step < STEPS.length - 1 ? (
            <button type="button" className="nx-btn nx-btn-primary" onClick={next}>
              Continue
            </button>
          ) : (
            <button
              type="button"
              className="nx-btn nx-btn-primary"
              disabled={busy || (needsAmount(draft.payment as PaymentChoice) && !desk.paymentReady)}
              onClick={confirm}
            >
              {busy ? 'Booking…' : confirmLabel}
            </button>
          )}
        </div>
      )}
    </>
  )
}

function ChooseStep({
  offerings,
  selected,
  onChoose,
}: {
  offerings: Offering[]
  selected: string
  onChoose: (offering: Offering) => void
}) {
  const [query, setQuery] = useState('')
  const [format, setFormat] = useState('All')
  const [sort, setSort] = useState<'soonest' | 'name'>('soonest')

  if (!offerings.length) {
    return (
      <div className="nx-panel">
        <p className="nx-panel-muted" style={{ margin: 0 }}>
          There are no offerings to book yet. They are added in Dashboard under Offerings.
        </p>
      </div>
    )
  }

  const formats = [...new Set(offerings.map(formatOf))].sort()
  const q = query.trim().toLowerCase()
  const nextStart = (o: Offering) =>
    o.sessions[0] ? Date.parse(o.sessions[0].starts_at) : Number.MAX_SAFE_INTEGER
  const shown = offerings
    .filter((o) => format === 'All' || formatOf(o) === format)
    .filter((o) => !q || `${o.title} ${formatOf(o)} ${o.where}`.toLowerCase().includes(q))
    .sort((a, b) =>
      sort === 'name' ? a.title.localeCompare(b.title) : nextStart(a) - nextStart(b),
    )

  return (
    <div className="nx-book-stack">
      <div>
        <h2 className="nx-book-question font-display">Which offering?</h2>
        <p className="nx-panel-muted">Search by name, or filter by type.</p>
      </div>
      <div className="nx-book-search">
        <input
          className="nx-input"
          type="search"
          aria-label="Search offerings"
          placeholder="Search offerings"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="nx-select"
          aria-label="Sort offerings"
          value={sort}
          onChange={(e) => setSort(e.target.value as 'soonest' | 'name')}
        >
          <option value="soonest">Next session first</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>
      <div className="nx-filters" style={{ margin: 0 }}>
        {['All', ...formats].map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={format === f}
            className={format === f ? 'nx-chip nx-chip-active' : 'nx-chip'}
            onClick={() => setFormat(f)}
          >
            {f} {f === 'All' ? offerings.length : offerings.filter((o) => formatOf(o) === f).length}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="nx-panel-muted">No offerings match.</p>
      ) : (
        <ul className="nx-off-grid">
          {shown.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className={`nx-off-card${o.id === selected ? ' nx-off-card-on' : ''}`}
                onClick={() => onChoose(o)}
              >
                <span className="nx-off-card-media">
                  {o.image_url ? (
                    <img src={o.image_url} alt="" />
                  ) : (
                    <span className="nx-off-card-ph" aria-hidden>
                      {initials(o.title)}
                    </span>
                  )}
                </span>
                <span className="nx-off-card-body">
                  <span className="nx-off-card-tags">
                    <span className="nx-off-tag">{formatOf(o)}</span>
                  </span>
                  <strong className="nx-book-card-title">{o.title}</strong>
                  <span className="nx-off-card-meta">{o.where}</span>
                  <span className="nx-off-card-foot">
                    <span>{o.sessions[0] ? dayLabel(o.sessions[0].starts_at) : 'No session yet'}</span>
                    <strong>{priceLabel(o)}</strong>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function WhoStep({
  clients,
  people,
  selected,
  onSelect,
}: {
  clients: Person[]
  people: ReturnType<typeof audienceLabels>
  selected: string
  onSelect: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const matches = clients.filter((c) => !q || `${c.name || ''} ${c.email}`.toLowerCase().includes(q))

  return (
    <div className="nx-book-stack">
      <div>
        <h2 className="nx-book-question font-display">Which {people.singular}?</h2>
        <p className="nx-panel-muted">Choose someone already in your {people.plural} list.</p>
      </div>
      <input
        className="nx-input"
        type="search"
        aria-label={`Search ${people.plural}`}
        placeholder={`Search ${people.plural} by name or email`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {matches.length === 0 ? (
        <p className="nx-panel-muted">
          {clients.length
            ? `No ${people.plural} match.`
            : `No ${people.plural} yet. They appear here once they join with your code.`}
        </p>
      ) : (
        <fieldset className="nx-choice-list">
          <legend className="nx-sr-only">{people.titlePlural}</legend>
          {matches.slice(0, 50).map((c) => (
            <label key={c.id} className="nx-choice nx-choice-person">
              <input
                type="radio"
                name="client"
                checked={selected === c.id}
                onChange={() => onSelect(c.id)}
              />
              <span className="nx-book-avatar" aria-hidden>
                {initials(nameOf(c))}
              </span>
              <span>
                <strong>{nameOf(c)}</strong>
                <small>{c.email}</small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {matches.length > 50 ? (
        <p className="nx-panel-muted">
          Showing 50 of {matches.length}. Search to narrow the list.
        </p>
      ) : null}
    </div>
  )
}

/** A month with the days that have sessions, and the times on the chosen day. */
function SessionPicker({
  sessions,
  selected,
  onSelect,
}: {
  sessions: Session[]
  selected: string
  onSelect: (id: string) => void
}) {
  const first = sessions.find((s) => s.id === selected) || sessions[0]!
  const [day, setDay] = useState(() => dayKey(new Date(first.starts_at)))
  const [month, setMonth] = useState(() => {
    const date = new Date(first.starts_at)
    return new Date(date.getFullYear(), date.getMonth(), 1)
  })

  const monthIndex = (date: Date) => date.getFullYear() * 12 + date.getMonth()
  const lowest = monthIndex(new Date(sessions[0]!.starts_at))
  const highest = monthIndex(new Date(sessions[sessions.length - 1]!.starts_at))
  const open = new Set(sessions.map((s) => dayKey(new Date(s.starts_at))))
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const times = sessions.filter((s) => dayKey(new Date(s.starts_at)) === day)
  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1))

  return (
    <div>
      <span className="nx-label">Pick a session</span>
      <div className="nx-book-when">
        <div className="nx-panel">
          <div className="nx-cal-head">
            <button
              type="button"
              aria-label="Previous month"
              disabled={monthIndex(month) <= lowest}
              onClick={() => shift(-1)}
            >
              ‹
            </button>
            <strong>
              {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </strong>
            <button
              type="button"
              aria-label="Next month"
              disabled={monthIndex(month) >= highest}
              onClick={() => shift(1)}
            >
              ›
            </button>
          </div>
          <div className="nx-cal-grid">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
              <span key={d} className="nx-cal-dow">
                {d}
              </span>
            ))}
            {Array.from({ length: month.getDay() }, (_, i) => (
              <span key={`pad-${i}`} />
            ))}
            {Array.from({ length }, (_, i) => {
              const date = new Date(month.getFullYear(), month.getMonth(), i + 1)
              const key = dayKey(date)
              return (
                <button
                  key={key}
                  type="button"
                  className={`nx-cal-day${key === day ? ' nx-cal-day-on' : ''}`}
                  disabled={!open.has(key)}
                  aria-pressed={key === day}
                  aria-label={date.toDateString()}
                  onClick={() => setDay(key)}
                >
                  {i + 1}
                </button>
              )
            })}
          </div>
        </div>
        <div className="nx-panel nx-slots">
          {times.length === 0 ? (
            <p className="nx-panel-muted">Pick a day that has a session.</p>
          ) : (
            times.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`nx-slot${s.id === selected ? ' nx-slot-on' : ''}`}
                aria-pressed={s.id === selected}
                onClick={() => onSelect(s.id)}
              >
                <strong>{timeLabel(s.starts_at)}</strong>
                <small>{s.title}</small>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
