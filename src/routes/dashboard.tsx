import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { MissingKeysBanner } from '~/components/MissingKeysBanner'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { audienceLabels } from '~/lib/audience'
import { addDays, CATEGORY_META, parseLocalDate, type CalendarCategory } from '~/lib/calendar-events'
import {
  catalogMix,
  joinSeries,
  RANGE_LABELS,
  scheduleLoad,
  STATUS_META,
  statusGroup,
  type InsightsRange,
  type JoinBucket,
  type StatusGroup,
} from '~/lib/insights-stats'
import { formatPlanPrice } from '~/lib/offering-format'
import { premiumPlanLabel } from '~/lib/premium'
import { getAccessToken } from '~/lib/session'
import { ROLE_LABELS } from '~/lib/types'
import { getBootstrap } from '~/server/data'
import { askAssistant, getInsights } from '~/server/insights'

export const Route = createFileRoute('/dashboard')({
  component: () => (
    <FeatureGate feature="dashboard">
      <DashboardPage />
    </FeatureGate>
  ),
})

type RosterFilter =
  | { kind: 'status'; value: StatusGroup }
  | { kind: 'code'; value: string }
  | { kind: 'joined'; value: JoinBucket }
  | null

const CODE_PALETTE = ['#0d9488', '#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b']

const SUGGESTIONS = [
  'Summarize my practice this month',
  'Write a warm welcome message for a new client',
  'Who has overdue work, and what do they owe?',
  'Which offerings have no plan attached?',
  "What's on my calendar this week?",
]

type ChatTurn = { role: 'user' | 'assistant'; content: string; model?: string }

function DashboardPage() {
  const fetchAll = useCallback(async (accessToken: string | undefined) => {
    const [boot, data] = await Promise.all([
      getBootstrap({ data: { accessToken } }),
      getInsights({ data: { accessToken } }),
    ])
    return { boot, data }
  }, [])
  const state = useOwnerQuery(fetchAll, { requireAuth: true })

  if (state.status === 'loading') {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>Loading your insights…</p>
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
  return <InsightsView boot={state.data.boot} data={state.data.data} />
}

type Boot = Awaited<ReturnType<typeof getBootstrap>>
type Data = Awaited<ReturnType<typeof getInsights>>

function InsightsView({ boot, data }: { boot: Boot; data: Data }) {
  const navigate = useNavigate()
  const people = audienceLabels(data.audience || boot.audience)
  const [range, setRange] = useState<InsightsRange>('90d')
  const [filter, setFilter] = useState<RosterFilter>(null)
  const [search, setSearch] = useState('')
  const rosterRef = useRef<HTMLElement>(null)
  const { clients, summary, premium, catalog } = data

  const series = useMemo(() => joinSeries(clients, range), [clients, range])
  const load = useMemo(() => scheduleLoad(catalog, 8), [catalog])
  const mix = useMemo(() => catalogMix(catalog), [catalog])

  const status = { active: 0, invited: 0, inactive: 0 }
  for (const c of clients) status[statusGroup(c.status)]++
  const total = clients.length
  const codeCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of data.codes) m.set(c.code, 0)
    for (const c of clients) if (c.code) m.set(c.code, (m.get(c.code) || 0) + 1)
    return [...m.entries()].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count)
  }, [clients, data.codes])
  const next30 = load.upcoming.filter((e) => e.start < addDays(new Date(), 30)).length

  const applyFilter = (f: RosterFilter) => {
    setFilter(f)
    requestAnimationFrame(() => rosterRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  const roster = clients.filter((c) => {
    if (filter?.kind === 'status' && statusGroup(c.status) !== filter.value) return false
    if (filter?.kind === 'code' && c.code !== filter.value) return false
    if (filter?.kind === 'joined') {
      const d = new Date(c.createdAt)
      if (d < filter.value.start || d >= filter.value.end) return false
    }
    const q = search.trim().toLowerCase()
    if (q && !`${c.name} ${c.email} ${c.code || ''}`.toLowerCase().includes(q)) return false
    return true
  })

  const delta = series.joined - series.previous
  const tile = (
    label: string,
    value: string | number,
    tone: string,
    opts: { sub?: string; onClick?: () => void; active?: boolean } = {},
  ) => (
    <button
      type="button"
      className={`nx-panel nx-stat nx-insight nx-insight-${tone} nx-tile${opts.active ? ' nx-tile-active' : ''}`}
      onClick={opts.onClick}
      disabled={!opts.onClick}
    >
      <span>{label}</span>
      <strong>{value}</strong>
      {opts.sub ? <em>{opts.sub}</em> : null}
    </button>
  )

  return (
    <AppShell
      brand={boot.owner.brand_name || 'NotioX Front Desk'}
      subtitle={boot.owner.full_name || undefined}
      peopleLabel={people.titlePlural}
    >
      <MissingKeysBanner keys={boot.missingKeys} />
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Insights</h1>
          <p>
            {boot.owner.full_name || 'Owner'} · {ROLE_LABELS[boot.owner.role]}. Live from your {people.plural},
            tasks, offerings and calendar. Tap any tile or chart to drill in.
          </p>
        </div>
        <div className="nx-ins-range" role="tablist" aria-label="Date range">
          {(Object.keys(RANGE_LABELS) as InsightsRange[]).map((r) => (
            <button
              key={r}
              type="button"
              role="tab"
              aria-selected={range === r}
              className={range === r ? 'nx-ins-range-active' : ''}
              onClick={() => setRange(r)}
            >
              {RANGE_LABELS[r]}
            </button>
          ))}
        </div>
      </header>

      <div className="nx-grid-stats nx-animate-in" style={{ marginBottom: '1rem' }}>
        {tile(people.titlePlural, total, 'teal', {
          sub: `${series.joined} joined · ${RANGE_LABELS[range]}${series.previous || series.joined ? ` (${delta >= 0 ? '+' : ''}${delta})` : ''}`,
          onClick: () => applyFilter(null),
          active: filter === null && total > 0,
        })}
        {tile('Active', status.active, 'blue', {
          sub: total ? `${Math.round((status.active / total) * 100)}% of roster` : undefined,
          onClick: () => applyFilter({ kind: 'status', value: 'active' }),
          active: filter?.kind === 'status' && filter.value === 'active',
        })}
        {tile('Invited', status.invited, 'amber', {
          sub: 'Waiting to accept',
          onClick: () => applyFilter({ kind: 'status', value: 'invited' }),
          active: filter?.kind === 'status' && filter.value === 'invited',
        })}
        {tile('Inactive', status.inactive, 'rose', {
          sub: 'Worth a check-in',
          onClick: () => applyFilter({ kind: 'status', value: 'inactive' }),
          active: filter?.kind === 'status' && filter.value === 'inactive',
        })}
        {tile('Task completion', `${Math.round(summary.taskCompletionRate * 100)}%`, 'violet', {
          sub: `${summary.completedAssignments}/${summary.totalAssignments} done · ${summary.openTasks} open`,
          onClick: () => navigate({ to: '/tasks' }),
        })}
        {tile('Next 30 days', next30, 'slate', {
          sub: load.next ? `Next: ${load.next.title}` : 'Nothing scheduled',
          onClick: () => navigate({ to: '/calendar' }),
        })}
        {tile('Premium', summary.premiumPurchases, 'teal', { sub: 'Via your refer code' })}
      </div>

      <AssistantCard />

      <div className="nx-split nx-animate-in" style={{ marginBottom: '1rem' }}>
        <JoinsChart
          buckets={series.buckets}
          unit={series.unit}
          range={range}
          selected={filter?.kind === 'joined' ? filter.value.key : null}
          onPick={(b) => applyFilter({ kind: 'joined', value: b })}
          peoplePlural={people.plural}
        />
        <section className="nx-panel nx-ins-card">
          <h2 className="nx-panel-title">Roster mix</h2>
          <div className="nx-ins-donut-row">
            <Donut
              total={total}
              parts={(['active', 'invited', 'inactive'] as const).map((k) => ({
                key: k,
                value: status[k],
                color: STATUS_META[k].color,
              }))}
              selected={filter?.kind === 'status' ? filter.value : null}
              onPick={(k) => applyFilter({ kind: 'status', value: k as StatusGroup })}
            />
            <div className="nx-ins-legend">
              {(['active', 'invited', 'inactive'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`nx-ins-legend-row${filter?.kind === 'status' && filter.value === k ? ' nx-ins-legend-on' : ''}`}
                  onClick={() => applyFilter({ kind: 'status', value: k })}
                >
                  <span className="nx-ins-swatch" style={{ background: STATUS_META[k].color }} />
                  {STATUS_META[k].label}
                  <strong>{status[k]}</strong>
                  <em>{total ? Math.round((status[k] / total) * 100) : 0}%</em>
                </button>
              ))}
            </div>
          </div>
          <h3 className="nx-ins-subtitle">By referral code</h3>
          {codeCounts.length === 0 ? (
            <p className="nx-panel-muted" style={{ margin: 0 }}>
              No codes yet. <Link to="/codes">Generate one</Link>.
            </p>
          ) : (
            <div className="nx-ins-bars">
              {codeCounts.map((item, i) => {
                const max = Math.max(1, ...codeCounts.map((c) => c.count))
                const on = filter?.kind === 'code' && filter.value === item.code
                return (
                  <button
                    key={item.code}
                    type="button"
                    className={`nx-ins-bar${on ? ' nx-ins-bar-on' : ''}`}
                    onClick={() => applyFilter({ kind: 'code', value: item.code })}
                  >
                    <span className="nx-ins-bar-label">
                      <code>{item.code}</code>
                      <strong>{item.count}</strong>
                    </span>
                    <span className="nx-ins-bar-track">
                      <span
                        style={{
                          width: `${Math.max(6, (item.count / max) * 100)}%`,
                          background: CODE_PALETTE[i % CODE_PALETTE.length],
                        }}
                      />
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      </div>

      <div className="nx-split nx-animate-in" style={{ marginBottom: '1rem' }}>
        <section className="nx-panel nx-ins-card">
          <div className="nx-ins-card-head">
            <h2 className="nx-panel-title">Schedule · next 8 weeks</h2>
            <Link to="/calendar" className="nx-ins-link">
              Open calendar
            </Link>
          </div>
          <ScheduleChart weeks={load.weeks} onPick={() => navigate({ to: '/calendar' })} />
          <div className="nx-ins-upnext">
            {load.upcoming.slice(0, 4).map((e) => (
              <Link key={e.id} to="/calendar" className="nx-ins-upnext-row">
                {e.imageUrl ? <img src={e.imageUrl} alt="" /> : <span className="nx-ins-upnext-img" />}
                <span>
                  <strong>{e.title}</strong>
                  <em>
                    {e.start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                    {e.allDay ? ` · ${e.subtitle || 'All day'}` : ` · ${e.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
                  </em>
                </span>
                <span
                  className="nx-ins-pill"
                  style={{ background: CATEGORY_META[e.category].soft, color: CATEGORY_META[e.category].color }}
                >
                  {CATEGORY_META[e.category].label}
                </span>
              </Link>
            ))}
            {load.upcoming.length === 0 ? (
              <p className="nx-panel-muted" style={{ margin: 0 }}>
                Nothing upcoming. Add dates or sessions under Offerings.
              </p>
            ) : null}
          </div>
        </section>

        <section className="nx-panel nx-ins-card">
          <div className="nx-ins-card-head">
            <h2 className="nx-panel-title">Offerings & plans</h2>
            <Link to="/offerings" className="nx-ins-link">
              Manage
            </Link>
          </div>
          <div className="nx-ins-mix">
            {(Object.keys(mix.byCategory) as CalendarCategory[]).map((c) => (
              <span key={c} className="nx-ins-pill" style={{ background: CATEGORY_META[c].soft, color: CATEGORY_META[c].color }}>
                {CATEGORY_META[c].label} <strong>{mix.byCategory[c]}</strong>
              </span>
            ))}
            {mix.minPrice ? (
              <span className="nx-ins-pill" style={{ background: '#f1f5f9', color: '#334155' }}>
                Plans {mix.minPrice} – {mix.maxPrice}
              </span>
            ) : null}
          </div>
          <div className="nx-ins-offers">
            {catalog.offerings.map((o) => {
              const plans = catalog.planLinks
                .filter((l) => l.offering_id === o.id)
                .map((l) => catalog.plans.find((p) => p.id === l.plan_id))
                .filter((p): p is NonNullable<typeof p> => Boolean(p))
              const sessions = catalog.sessions.filter((s) => s.offering_id === o.id).length
              const start = o.starts_on ? parseLocalDate(o.starts_on) : null
              return (
                <div key={o.id} className="nx-ins-offer">
                  {o.image_url ? <img src={o.image_url} alt="" /> : <span className="nx-ins-upnext-img" />}
                  <div>
                    <strong>{o.title}</strong>
                    <em>
                      {start ? start.toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'No date'}
                      {sessions ? ` · ${sessions} session${sessions === 1 ? '' : 's'}` : ''}
                    </em>
                  </div>
                  <span className="nx-ins-price">
                    {plans.length
                      ? formatPlanPrice(plans.reduce((min, p) => (p.price.amount < min.price.amount ? p : min)).price)
                      : 'No plan'}
                  </span>
                </div>
              )
            })}
          </div>
        </section>
      </div>

      <section ref={rosterRef} className="nx-panel nx-animate-in" style={{ marginBottom: '1rem', scrollMarginTop: '5rem' }}>
        <div className="nx-ins-card-head">
          <h2 className="nx-panel-title">Your {people.plural}</h2>
          <Link to="/clients" className="nx-ins-link">
            Full roster
          </Link>
        </div>
        <div className="nx-filters">
          <input
            className="nx-input nx-search"
            placeholder="Search name, email or code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {filter ? (
            <button type="button" className="nx-chip nx-chip-active" onClick={() => setFilter(null)}>
              {filter.kind === 'status'
                ? STATUS_META[filter.value].label
                : filter.kind === 'code'
                  ? `Code ${filter.value}`
                  : `Joined ${filter.value.label}`}{' '}
              ×
            </button>
          ) : null}
          <span className="nx-panel-muted" style={{ margin: 0 }}>
            {roster.length} of {total}
          </span>
        </div>
        {roster.length === 0 ? (
          <p className="nx-panel-muted" style={{ marginBottom: 0 }}>
            {total === 0 ? 'No linked clients yet. Share a referral code so clients can join.' : 'No one matches this filter.'}
          </p>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Status</th>
                <th>Code</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {roster.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link to="/clients/$clientId" params={{ clientId: c.id }} className="nx-ins-person">
                      <span className="nx-ins-avatar" style={{ background: STATUS_META[statusGroup(c.status)].color }}>
                        {c.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span>
                        <strong>{c.name}</strong>
                        <em>{c.email}</em>
                      </span>
                    </Link>
                  </td>
                  <td>
                    <span className={`nx-badge ${c.status === 'active' ? 'nx-badge-active' : 'nx-badge-inactive'}`}>
                      {c.status}
                    </span>
                  </td>
                  <td>{c.code ? <code>{c.code}</code> : '—'}</td>
                  <td style={{ whiteSpace: 'nowrap', fontSize: '0.85rem' }}>
                    {new Date(c.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="nx-panel nx-animate-in-delay">
        <h2 className="nx-panel-title">Premium purchases</h2>
        {!premium?.sourceAvailable ? (
          <p className="nx-callout" style={{ marginBottom: 0 }}>
            {premium?.note || 'Premium plan rows are not readable yet (server needs SUPABASE_SERVICE_ROLE_KEY).'}
          </p>
        ) : premium.count === 0 ? (
          <p className="nx-panel-muted" style={{ marginBottom: 0 }}>
            {premium.note || 'No premium purchases attributed to your code yet.'}
          </p>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Plan</th>
                <th>Code</th>
                <th>Purchased</th>
              </tr>
            </thead>
            <tbody>
              {premium.purchases.slice(0, 8).map((p) => (
                <tr key={p.clientId}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{p.fullName || p.email}</div>
                    <div style={{ fontSize: '0.85rem', color: 'var(--nx-muted)' }}>{p.email}</div>
                  </td>
                  <td>
                    <span className="nx-badge nx-badge-active">{premiumPlanLabel(p.plan)}</span>
                  </td>
                  <td>
                    <code>{p.referralCode}</code>
                  </td>
                  <td style={{ whiteSpace: 'nowrap', fontSize: '0.85rem' }}>
                    {p.purchasedAt ? new Date(p.purchasedAt).toLocaleDateString() : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </AppShell>
  )
}

function AssistantCard() {
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, busy])

  async function send(history: ChatTurn[]) {
    setBusy(true)
    setError(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const res = await askAssistant({
        data: {
          accessToken,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          messages: history.map(({ role, content }) => ({ role, content: content.slice(0, 4000) })).slice(-20),
        },
      })
      setTurns([...history, { role: 'assistant', content: res.reply, model: res.model }])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The assistant could not answer')
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }

  function ask(text: string) {
    const q = text.trim()
    if (!q || busy) return
    const history: ChatTurn[] = [...turns, { role: 'user', content: q }]
    setTurns(history)
    setDraft('')
    void send(history)
  }

  const lastModel = [...turns].reverse().find((t) => t.model)?.model

  return (
    <section className="nx-panel nx-ai nx-animate-in" aria-label="AI assistant" aria-busy={busy}>
      <div className="nx-ai-head">
        <div>
          <h2 className="nx-panel-title" style={{ margin: 0 }}>
            Assistant
          </h2>
          <p className="nx-panel-muted" style={{ margin: 0 }}>
            Ask about your people, offerings, tasks and calendar, or get help writing messages.
          </p>
        </div>
        <div className="nx-ai-head-meta">
          {lastModel ? <span className="nx-ai-model">{lastModel}</span> : null}
          {turns.length > 0 && (
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              disabled={busy}
              onClick={() => {
                setTurns([])
                setError(null)
                inputRef.current?.focus()
              }}
            >
              New chat
            </button>
          )}
        </div>
      </div>

      <div ref={listRef} className="nx-ai-log" aria-live="polite">
        {turns.length === 0 && !busy ? (
          <div className="nx-ai-empty">
            {SUGGESTIONS.map((q) => (
              <button key={q} type="button" className="nx-ai-suggest" onClick={() => ask(q)}>
                {q}
              </button>
            ))}
          </div>
        ) : (
          turns.map((t, i) => (
            <div key={i} className={`nx-ai-msg nx-ai-${t.role}`}>
              <div className="nx-ai-bubble">{t.content}</div>
              {t.role === 'assistant' && (
                <button
                  type="button"
                  className="nx-ai-copy"
                  onClick={() => {
                    void navigator.clipboard?.writeText(t.content).then(() => {
                      setCopied(i)
                      window.setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500)
                    })
                  }}
                >
                  {copied === i ? 'Copied' : 'Copy'}
                </button>
              )}
            </div>
          ))
        )}
        {busy && (
          <div className="nx-ai-msg nx-ai-assistant">
            <div className="nx-ai-bubble nx-ai-typing" aria-label="Thinking">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
        {error && (
          <div className="nx-ai-error" role="alert">
            {error}
            <button type="button" className="nx-btn nx-btn-ghost" onClick={() => void send(turns)} disabled={busy}>
              Try again
            </button>
          </div>
        )}
      </div>

      <form
        className="nx-ai-compose"
        onSubmit={(e) => {
          e.preventDefault()
          ask(draft)
        }}
      >
        <textarea
          ref={inputRef}
          className="nx-input"
          rows={2}
          placeholder="Message the assistant…  (Enter to send, Shift+Enter for a new line)"
          aria-label="Message the assistant"
          value={draft}
          maxLength={4000}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              ask(draft)
            }
          }}
        />
        <button type="submit" className="nx-btn nx-btn-primary" disabled={busy || !draft.trim()}>
          Send
        </button>
      </form>
      <p className="nx-ai-note">
        Uses the same AI as Email and answers from your own practice data: people, offerings, plans, tasks and
        calendar. Emails and private notes are never shared.
      </p>
    </section>
  )
}

function JoinsChart({
  buckets,
  unit,
  range,
  selected,
  onPick,
  peoplePlural,
}: {
  buckets: JoinBucket[]
  unit: 'day' | 'week' | 'month'
  range: InsightsRange
  selected: string | null
  onPick: (b: JoinBucket) => void
  peoplePlural: string
}) {
  const [hover, setHover] = useState<JoinBucket | null>(null)
  const max = Math.max(1, ...buckets.map((b) => b.total))
  const shown = hover || buckets.find((b) => b.key === selected) || null
  const labelEvery = Math.ceil(buckets.length / 7)
  return (
    <section className="nx-panel nx-ins-card">
      <div className="nx-ins-card-head">
        <h2 className="nx-panel-title">New {peoplePlural}</h2>
        <span className="nx-panel-muted" style={{ margin: 0 }}>
          per {unit} · {RANGE_LABELS[range]}
        </span>
      </div>
      <div className="nx-ins-chart-tip">
        {shown ? (
          <>
            <strong>{shown.label}</strong> · {shown.total} joined
            {shown.total ? ` (${shown.active} active, ${shown.invited} invited, ${shown.inactive} inactive)` : ''}
          </>
        ) : (
          <span>Hover a bar for detail, click to filter the roster.</span>
        )}
      </div>
      <div className="nx-ins-chart" onMouseLeave={() => setHover(null)}>
        {buckets.map((b, i) => (
          <button
            key={b.key}
            type="button"
            className={`nx-ins-col${selected === b.key ? ' nx-ins-col-on' : ''}`}
            onMouseEnter={() => setHover(b)}
            onFocus={() => setHover(b)}
            onClick={() => onPick(b)}
            aria-label={`${b.label}: ${b.total} joined`}
          >
            <span className="nx-ins-stack" style={{ height: `${(b.total / max) * 100}%` }}>
              {(['inactive', 'invited', 'active'] as const).map((k) =>
                b[k] ? <span key={k} style={{ flex: b[k], background: STATUS_META[k].color }} /> : null,
              )}
            </span>
            <span className="nx-ins-col-label">{i % labelEvery === 0 ? b.label : ''}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

function ScheduleChart({
  weeks,
  onPick,
}: {
  weeks: ReturnType<typeof scheduleLoad>['weeks']
  onPick: () => void
}) {
  const max = Math.max(1, ...weeks.map((w) => w.total))
  const cats = Object.keys(CATEGORY_META) as CalendarCategory[]
  return (
    <div className="nx-ins-chart nx-ins-chart-short">
      {weeks.map((w) => (
        <button
          key={w.label}
          type="button"
          className="nx-ins-col"
          onClick={onPick}
          title={`Week of ${w.label}: ${w.total} events`}
        >
          <span className="nx-ins-col-count">{w.total || ''}</span>
          <span className="nx-ins-stack" style={{ height: `${(w.total / max) * 100}%` }}>
            {cats.map((c) =>
              w.byCategory[c] ? (
                <span key={c} style={{ flex: w.byCategory[c], background: CATEGORY_META[c].color }} />
              ) : null,
            )}
          </span>
          <span className="nx-ins-col-label">{w.label}</span>
        </button>
      ))}
    </div>
  )
}

function Donut({
  total,
  parts,
  selected,
  onPick,
}: {
  total: number
  parts: { key: string; value: number; color: string }[]
  selected: string | null
  onPick: (key: string) => void
}) {
  const r = 46
  const circ = 2 * Math.PI * r
  let offset = 0
  return (
    <svg className="nx-ins-donut" viewBox="0 0 120 120" role="img" aria-label="Roster mix">
      <circle cx="60" cy="60" r={r} fill="none" stroke="#e2e8f0" strokeWidth="16" />
      {total > 0 &&
        parts.map((p) => {
          const len = (p.value / total) * circ
          const el = (
            <circle
              key={p.key}
              cx="60"
              cy="60"
              r={r}
              fill="none"
              stroke={p.color}
              strokeWidth={selected === p.key ? 20 : 16}
              strokeDasharray={`${len} ${circ - len}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 60 60)"
              style={{ cursor: 'pointer', transition: 'stroke-width 150ms ease' } as CSSProperties}
              onClick={() => onPick(p.key)}
            />
          )
          offset += len
          return el
        })}
      <text x="60" y="58" textAnchor="middle" className="nx-ins-donut-num">
        {total}
      </text>
      <text x="60" y="74" textAnchor="middle" className="nx-ins-donut-cap">
        total
      </text>
    </svg>
  )
}
