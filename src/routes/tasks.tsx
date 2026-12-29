import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { useDesk } from '~/components/DeskProvider'
import { FeatureGate } from '~/components/FeatureGate'
import { MoreToggle } from '~/components/MoreToggle'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { dueDateToIso, formatDueDate, isoToDueDate } from '~/lib/assignments'
import { audienceLabels } from '~/lib/audience'
import { getAccessToken } from '~/lib/session'
import { isAssignmentOverdue, signalLabel } from '~/lib/task-progress'
import type {
  AssignmentStatus,
  OwnerClient,
  OwnerTask,
  OwnerTaskAssignment,
  OwnerTopic,
  TaskPriority,
  WorkSignal,
} from '~/lib/types'
import { createTask, listTasks, updateAssignment } from '~/server/data'

export const Route = createFileRoute('/tasks')({
  component: () => (
    <FeatureGate feature="tasks">
      <TasksPage />
    </FeatureGate>
  ),
})

type Tab = 'assign' | 'progress'
type TasksData = Awaited<ReturnType<typeof listTasks>>
type OfferingRef = TasksData['offerings'][number]
type People = ReturnType<typeof audienceLabels>
type StatusFilter = 'all' | AssignmentStatus | 'overdue'

const STATUS_LABELS: Record<AssignmentStatus, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  completed: 'Completed',
  skipped: 'Skipped',
}

const PRIORITY_LABELS: Record<TaskPriority, string> = { low: 'Low', medium: 'Medium', high: 'High' }

const AVATAR_TONES = ['teal', 'blue', 'violet', 'amber', 'rose', 'emerald'] as const

function clientLabel(c: OwnerClient | undefined, fallbackId: string) {
  return c?.full_name || c?.email || fallbackId.slice(0, 8)
}

function toneFor(id: string) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return AVATAR_TONES[h % AVATAR_TONES.length]!
}

function initials(name: string) {
  const words = name.replace(/\(.*?\)|@.*/g, '').trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] || '?') + (words[1]?.[0] || '')).toUpperCase()
}

function daysUntil(iso: string) {
  const due = new Date(iso)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  due.setHours(0, 0, 0, 0)
  return Math.round((due.getTime() - today.getTime()) / 86_400_000)
}

function Avatar(props: { id: string; name: string; ring?: string; size?: 'sm' | 'md' }) {
  return (
    <span
      className={`nx-asg-avatar nx-asg-tone-${toneFor(props.id)}${props.size === 'sm' ? ' nx-asg-avatar-sm' : ''}${props.ring ? ` nx-asg-ring-${props.ring}` : ''}`}
      title={props.name}
      aria-hidden
    >
      {initials(props.name)}
    </span>
  )
}

function ProgressRing(props: { done: number; total: number; size?: number }) {
  const size = props.size ?? 44
  const r = (size - 6) / 2
  const c = 2 * Math.PI * r
  const pct = props.total ? props.done / props.total : 0
  return (
    <span className="nx-asg-ring" style={{ width: size, height: size }} aria-label={`${props.done} of ${props.total} done`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="nx-asg-ring-track" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className={`nx-asg-ring-fill${pct >= 1 ? ' nx-asg-ring-full' : ''}`}
          strokeDasharray={`${c * pct} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="nx-asg-ring-label">
        {props.done}/{props.total}
      </span>
    </span>
  )
}

function DueChip(props: { dueAt: string | null; done?: boolean }) {
  if (!props.dueAt) return <span className="nx-asg-due">No due date</span>
  const d = daysUntil(props.dueAt)
  const label = new Date(props.dueAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  if (props.done) return <span className="nx-asg-due">Due {label}</span>
  if (d < 0) return <span className="nx-asg-due nx-asg-due-late">Overdue · {label}</span>
  if (d === 0) return <span className="nx-asg-due nx-asg-due-soon">Due today</span>
  if (d === 1) return <span className="nx-asg-due nx-asg-due-soon">Due tomorrow</span>
  return <span className="nx-asg-due">Due {label}</span>
}

function PriorityDot(props: { priority: TaskPriority }) {
  return (
    <span className={`nx-asg-prio nx-asg-prio-${props.priority}`}>
      <i aria-hidden />
      {PRIORITY_LABELS[props.priority]}
    </span>
  )
}

function SignalChip(props: { signal: WorkSignal }) {
  return <span className={`nx-asg-signal nx-asg-signal-${props.signal}`}>{signalLabel(props.signal)}</span>
}

function Icon(props: { name: 'offering' | 'subject' | 'general' | 'search' | 'check' | 'plus' | 'calendar' }) {
  const paths: Record<typeof props.name, string> = {
    offering: 'M4 7l8-4 8 4-8 4-8-4zm0 5l8 4 8-4M4 17l8 4 8-4',
    subject: 'M5 4h10l4 4v12H5zM15 4v4h4M8 12h8M8 16h5',
    general: 'M12 3v18M3 12h18',
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16l-4.3-4.3',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    plus: 'M12 5v14M5 12h14',
    calendar: 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4',
  }
  return (
    <svg className="nx-asg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={paths[props.name]} />
    </svg>
  )
}

function TasksPage() {
  const fetchTasks = useCallback(
    (accessToken: string | undefined) => listTasks({ data: { accessToken } }),
    [],
  )
  const state = useOwnerQuery(fetchTasks, { requireAuth: true })
  const [tab, setTab] = useState<Tab>('assign')
  const [moreOpen, setMoreOpen] = useState(false)
  // Front Desk reads and updates assignments; only Admin creates them.
  const { isDesk } = useDesk()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [lastTaskId, setLastTaskId] = useState<string | null>(null)

  const [filterClient, setFilterClient] = useState('')
  const [filterStatus, setFilterStatus] = useState<StatusFilter>('all')
  const [filterFor, setFilterFor] = useState('')
  const [filterSignal, setFilterSignal] = useState<'all' | WorkSignal>('all')
  const [filterQuery, setFilterQuery] = useState('')

  const lastData = useRef<TasksData | null>(null)
  if (state.status === 'ready') lastData.current = state.data
  // Keep the composer mounted (and its success screen visible) while a save reloads the list.
  const data = state.status === 'ready' ? state.data : lastData.current

  const people = audienceLabels(data?.audience)

  async function patchAssignment(input: {
    assignmentId: string
    status?: AssignmentStatus
    ownerSignal?: WorkSignal | null
    clearOwnerSignal?: boolean
  }) {
    setBusy(true)
    setMsg(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      await updateAssignment({ data: { accessToken, ...input } })
      await state.reload()
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Update failed')
    } finally {
      setBusy(false)
    }
  }

  const topicOffering = useMemo(() => {
    const map = new Map<string, OfferingRef>()
    if (!data) return map
    const byId = new Map(data.offerings.map((o) => [o.id, o]))
    for (const t of data.topics) {
      const o = t.offering_id ? byId.get(t.offering_id) : undefined
      if (o) map.set(t.id, o)
    }
    return map
  }, [data])

  const filteredRows = useMemo(() => {
    if (!data) return []
    const q = filterQuery.trim().toLowerCase()
    return data.progress.rows.filter((row) => {
      if (filterClient && row.clientId !== filterClient) return false
      if (filterStatus === 'overdue' && !row.overdue) return false
      if (filterStatus !== 'all' && filterStatus !== 'overdue' && row.status !== filterStatus) return false
      if (filterFor) {
        const [kind, id] = filterFor.split(':')
        if (kind === 'o' && topicOffering.get(row.topicId || '')?.id !== id) return false
        if (kind === 't' && row.topicId !== id) return false
        if (kind === 'none' && row.topicId) return false
      }
      if (filterSignal !== 'all' && row.effectiveSignal !== filterSignal) return false
      if (!q) return true
      const hay = `${row.taskTitle} ${row.clientName} ${row.clientEmail} ${row.topicTitle || ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [data, filterClient, filterStatus, filterFor, filterSignal, filterQuery, topicOffering])

  if (!data && state.status === 'loading') {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>Loading assignments…</p>
      </AppShell>
    )
  }
  if (state.status === 'error' || !data) {
    return (
      <AppShell>
        <div className="nx-callout">{state.status === 'error' ? state.message : 'Failed to load'}</div>
      </AppShell>
    )
  }

  const { tasks, assignments, clients, topics, offerings, storage, progress } = data
  const plainTopics = topics.filter((t) => !topicOffering.has(t.id))
  const offeringsWithWork = offerings.filter((o) => topics.some((t) => t.offering_id === o.id))
  const openTasks = progress.totals.openTasks

  function showProgress(status: StatusFilter) {
    setFilterQuery('')
    setFilterClient('')
    setFilterFor('')
    setFilterSignal('all')
    setFilterStatus(status)
    setTab('progress')
    setMoreOpen(true)
  }

  const tiles: { key: string; label: string; value: string; hint: string; tone: string; status: StatusFilter }[] = [
    { key: 'assigned', label: 'Assigned', value: String(progress.totals.assigned), hint: `${openTasks} open tasks`, tone: 'blue', status: 'all' },
    { key: 'completed', label: 'Completed', value: String(progress.totals.completed), hint: 'Marked done', tone: 'teal', status: 'completed' },
    { key: 'overdue', label: 'Overdue', value: String(progress.totals.overdue), hint: 'Past due, still open', tone: 'rose', status: 'overdue' },
    {
      key: 'rate',
      label: 'Avg completion',
      value: `${Math.round(progress.totals.avgCompletionRate * 100)}%`,
      hint: `Across ${progress.people.length} ${progress.people.length === 1 ? people.singular : people.plural}`,
      tone: 'violet',
      status: 'all',
    },
  ]

  return (
    <AppShell peopleLabel={people.titlePlural}>
      <header className="nx-asg-hero nx-animate-in">
        <div>
          <span className="nx-asg-kicker">Front Desk · Assignments</span>
          <h1 className="font-display">
            {isDesk ? 'What’s been assigned' : 'Give work'}
          </h1>
          <p>
            {isDesk
              ? `See what each of your ${people.plural} was given and mark work done.`
              : `Send a task to your ${people.plural}, then check the list below.`}
            {!isDesk && storage === 'notes' ? ' (Waiting on fd_* migration — saved on your doctor profile until SQL is applied.)' : ''}
          </p>
        </div>
        <MoreToggle
          open={moreOpen}
          controls="assignments-more"
          label="More"
          hideLabel="Hide more"
          onToggle={() => setMoreOpen((v) => !v)}
        />
      </header>

      {msg && <div className="nx-callout" style={{ marginBottom: '1rem' }}>{msg}</div>}

      <div id="assignments-more" hidden={!moreOpen} className="nx-more-panel nx-animate-in">
        <div className="nx-asg-switch" role="tablist" aria-label="Assignments view">
          <button type="button" role="tab" aria-selected={tab === 'assign'} onClick={() => setTab('assign')}>
            {isDesk ? 'Assigned' : 'Assign'}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'progress'} onClick={() => setTab('progress')}>
            Progress <span className="nx-asg-switch-count">{progress.totals.assigned}</span>
          </button>
        </div>

        <div className="nx-asg-tiles">
          {tiles.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`nx-panel nx-stat nx-insight nx-insight-${t.tone} nx-tile nx-asg-tile`}
              onClick={() => showProgress(t.status)}
            >
              <span>{t.label}</span>
              <strong>{t.value}</strong>
              <em>{t.hint}</em>
            </button>
          ))}
        </div>
      </div>

      {tab === 'assign' || !moreOpen ? (
        <div className={isDesk ? undefined : 'nx-asg-layout'}>
          {isDesk ? null : (
            <AssignComposer
              offerings={offerings}
              topics={topics}
              clients={clients}
              people={people}
              onAssigned={async (taskId) => {
                setLastTaskId(taskId)
                await state.reload()
              }}
              onViewProgress={(taskTitle) => {
                showProgress('all')
                setFilterQuery(taskTitle)
              }}
            />
          )}
          <AssignedBoard
            tasks={tasks}
            assignments={assignments}
            clients={clients}
            topics={topics}
            offerings={offerings}
            highlightTaskId={lastTaskId}
            showFilters={moreOpen}
          />
        </div>
      ) : (
        <div className="nx-animate-in" style={{ display: 'grid', gap: '1rem' }}>
          <section className="nx-panel nx-asg-toolbar" aria-label="Filters">
            <label className="nx-asg-search">
              <Icon name="search" />
              <input
                type="search"
                placeholder="Search task or name"
                aria-label="Search task or name"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
              />
            </label>
            <div className="nx-asg-seg" role="group" aria-label="Filter by status">
              {(['all', 'pending', 'in_progress', 'completed', 'overdue'] as const).map((s) => (
                <button key={s} type="button" aria-pressed={filterStatus === s} onClick={() => setFilterStatus(s)}>
                  {s === 'all' ? 'All' : s === 'overdue' ? 'Overdue' : STATUS_LABELS[s]}
                </button>
              ))}
            </div>
            <div className="nx-asg-selects">
              <select
                className="nx-asg-select"
                value={filterClient}
                onChange={(e) => setFilterClient(e.target.value)}
                aria-label={`Filter by ${people.singular}`}
              >
                <option value="">All {people.plural}</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {clientLabel(c, c.id)}
                  </option>
                ))}
              </select>
              <select
                className="nx-asg-select"
                aria-label="Filter by offering or subject"
                value={filterFor}
                onChange={(e) => setFilterFor(e.target.value)}
              >
                <option value="">All offerings & subjects</option>
                {offeringsWithWork.length > 0 && (
                  <optgroup label="Offerings">
                    {offeringsWithWork.map((o) => (
                      <option key={o.id} value={`o:${o.id}`}>
                        {o.title}
                      </option>
                    ))}
                  </optgroup>
                )}
                {plainTopics.length > 0 && (
                  <optgroup label="Subjects">
                    {plainTopics.map((t) => (
                      <option key={t.id} value={`t:${t.id}`}>
                        {t.title}
                      </option>
                    ))}
                  </optgroup>
                )}
                <option value="none:">General (no subject)</option>
              </select>
              <select
                className="nx-asg-select"
                aria-label="Filter by signal"
                value={filterSignal}
                onChange={(e) => setFilterSignal(e.target.value as typeof filterSignal)}
              >
                <option value="all">All signals</option>
                <option value="on_track">On track</option>
                <option value="needs_attention">Needs attention</option>
                <option value="at_risk">At risk</option>
              </select>
            </div>
          </section>

          <section className="nx-panel nx-asg-progress" aria-label="Assignment progress">
            <div className="nx-asg-section-head">
              <h2 className="nx-panel-title" style={{ margin: 0 }}>
                Assignment progress
              </h2>
              <span className="nx-asg-muted">
                {filteredRows.length} of {progress.rows.length}
              </span>
            </div>
            {progress.rows.length === 0 ? (
              <p className="nx-asg-empty">No assignments yet. Use Assign to give a {people.singular} some work.</p>
            ) : filteredRows.length === 0 ? (
              <p className="nx-asg-empty">No assignments match these filters.</p>
            ) : (
              <ul className="nx-asg-rows">
                {filteredRows.map((row) => {
                  const offering = row.topicId ? topicOffering.get(row.topicId) : undefined
                  const forLabel = offering ? offering.title : row.topicTitle || 'General'
                  return (
                    <li key={row.assignmentId} className="nx-asg-row" data-testid="progress-row">
                      <div className="nx-asg-row-who">
                        <Avatar id={row.clientId} name={row.clientName} />
                        <div>
                          <strong>{row.clientName}</strong>
                          <span className="nx-asg-muted">{row.clientEmail}</span>
                        </div>
                      </div>
                      <div className="nx-asg-row-task">
                        <strong>{row.taskTitle}</strong>
                        <span className={`nx-asg-for${offering ? ' nx-asg-for-offering' : ''}`}>{forLabel}</span>
                      </div>
                      <div className="nx-asg-row-meta">
                        <DueChip dueAt={row.dueAt} done={row.status === 'completed' || row.status === 'skipped'} />
                        <SignalChip signal={row.effectiveSignal} />
                      </div>
                      <div className="nx-asg-row-actions">
                        <select
                          className={`nx-asg-status nx-asg-status-${row.status}`}
                          aria-label={`Status for ${row.clientName}`}
                          value={row.status}
                          disabled={busy}
                          onChange={(e) =>
                            patchAssignment({ assignmentId: row.assignmentId, status: e.target.value as AssignmentStatus })
                          }
                        >
                          {(Object.keys(STATUS_LABELS) as AssignmentStatus[]).map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABELS[s]}
                            </option>
                          ))}
                        </select>
                        {row.status !== 'completed' ? (
                          <button
                            type="button"
                            className="nx-asg-done-btn"
                            disabled={busy}
                            onClick={() => patchAssignment({ assignmentId: row.assignmentId, status: 'completed' })}
                          >
                            <Icon name="check" /> Mark done
                          </button>
                        ) : (
                          <span className="nx-asg-done-mark">
                            <Icon name="check" /> Done
                          </span>
                        )}
                        {isDesk ? null : (
                          <select
                            className="nx-asg-select nx-asg-note"
                            aria-label={`Owner note for ${row.clientName}`}
                            title="Owner note"
                            value={row.ownerSignal || ''}
                            disabled={busy}
                            onChange={(e) => {
                              const v = e.target.value
                              if (!v) patchAssignment({ assignmentId: row.assignmentId, clearOwnerSignal: true })
                              else patchAssignment({ assignmentId: row.assignmentId, ownerSignal: v as WorkSignal })
                            }}
                          >
                            <option value="">Note: auto</option>
                            <option value="on_track">Note: on track</option>
                            <option value="needs_attention">Note: needs attention</option>
                            <option value="at_risk">Note: at risk</option>
                          </select>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="nx-panel" aria-label={`By ${people.singular}`}>
            <div className="nx-asg-section-head">
              <h2 className="nx-panel-title" style={{ margin: 0 }}>
                By {people.singular}
              </h2>
              <span className="nx-asg-muted">Tap a card to filter</span>
            </div>
            {progress.people.length === 0 ? (
              <p className="nx-asg-empty">Productivity appears here once work is assigned.</p>
            ) : (
              <div className="nx-asg-people">
                {progress.people.map((p) => (
                  <button
                    key={p.clientId}
                    type="button"
                    className={`nx-asg-person-card${filterClient === p.clientId ? ' nx-asg-person-card-on' : ''}`}
                    onClick={() => setFilterClient((cur) => (cur === p.clientId ? '' : p.clientId))}
                  >
                    <Avatar id={p.clientId} name={p.clientName} />
                    <div className="nx-asg-person-card-body">
                      <strong>{p.clientName}</strong>
                      <span className="nx-asg-muted">
                        {p.completed}/{p.assigned} done{p.overdue ? ` · ${p.overdue} overdue` : ''}
                      </span>
                      <SignalChip signal={p.computedSignal} />
                    </div>
                    <ProgressRing done={p.completed} total={p.assigned} size={46} />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </AppShell>
  )
}

const ASSIGN_STEPS = ['For', 'Task', 'Recipients', 'Due date', 'Review'] as const
type AssignStep = (typeof ASSIGN_STEPS)[number]
type Target = 'offering' | 'subject' | 'general'

const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high']

function addDays(days: number) {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return isoToDueDate(d.toISOString())
}

const DUE_PRESETS = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'In 1 week', days: 7 },
  { label: 'In 2 weeks', days: 14 },
]

type AssignedSummary = {
  taskId: string
  title: string
  forLabel: string
  dueAt: string | null
  recipients: { id: string; name: string }[]
}

const TARGETS: { value: Target; label: string; sub: string; icon: 'offering' | 'subject' | 'general' }[] = [
  { value: 'offering', label: 'Offering', sub: 'Pre-work or homework for a program', icon: 'offering' },
  { value: 'subject', label: 'Subject', sub: 'Your own grouping, like a week or theme', icon: 'subject' },
  { value: 'general', label: 'General', sub: 'A one-off, not filed anywhere', icon: 'general' },
]

function AssignComposer(props: {
  offerings: OfferingRef[]
  topics: OwnerTopic[]
  clients: OwnerClient[]
  people: People
  onAssigned: (taskId: string) => Promise<void>
  onViewProgress: (taskTitle: string) => void
}) {
  const { offerings, topics, clients, people } = props
  const subjectTopics = topics.filter((t) => !t.offering_id)
  const [step, setStep] = useState<AssignStep>('For')
  const [furthest, setFurthest] = useState(0)
  const [target, setTarget] = useState<Target>(offerings.length ? 'offering' : 'subject')
  const [offeringId, setOfferingId] = useState('')
  const [topicId, setTopicId] = useState('')
  const [newTopic, setNewTopic] = useState('')
  const [newTopicDraft, setNewTopicDraft] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [selected, setSelected] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [due, setDue] = useState(addDays(7))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<AssignedSummary | null>(null)
  const rootRef = useRef<HTMLElement>(null)

  const mounted = useRef(false)

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    const root = rootRef.current
    if (!root) return
    if (root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' })
    root.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
  }, [step, done])

  const assignable = clients.filter((c) => c.status !== 'inactive')
  const offering = offerings.find((o) => o.id === offeringId)
  const topic = subjectTopics.find((t) => t.id === topicId)
  const pendingTopic = newTopic.trim() || (!topicId ? newTopicDraft.trim() : '')
  const forLabel =
    target === 'offering'
      ? offering?.title || 'Choose an offering'
      : target === 'subject'
        ? pendingTopic || topic?.title || 'Choose a subject'
        : 'General'
  const forKind = target === 'offering' ? 'Offering' : target === 'subject' ? (pendingTopic ? 'New subject' : 'Subject') : 'No subject'

  const stepError: Partial<Record<AssignStep, string | null>> = {
    For:
      target === 'offering' && !offeringId
        ? 'Choose the offering this work is for.'
        : target === 'subject' && !topicId && !pendingTopic
          ? 'Pick a subject or name a new one.'
          : null,
    Task: title.trim() ? null : 'Give the task a title.',
    Recipients: selected.length ? null : `Choose at least one ${people.singular}.`,
  }
  const stepIndex = ASSIGN_STEPS.indexOf(step)

  function goTo(next: AssignStep) {
    const nextIndex = ASSIGN_STEPS.indexOf(next)
    if (nextIndex > stepIndex) {
      const blocking = ASSIGN_STEPS.slice(0, nextIndex).find((s) => stepError[s])
      if (blocking) {
        setStep(blocking)
        setError(stepError[blocking] ?? null)
        return
      }
    }
    setError(null)
    setStep(next)
    setFurthest((f) => Math.max(f, nextIndex))
  }

  function reset() {
    setStep('For')
    setFurthest(0)
    setTitle('')
    setDescription('')
    setPriority('medium')
    setSelected([])
    setSearch('')
    setNewTopic('')
    setNewTopicDraft('')
    setDue(addDays(7))
    setError(null)
    setDone(null)
  }

  function addSubject() {
    const name = newTopicDraft.trim()
    if (!name) return
    const existing = subjectTopics.find((t) => t.title.toLowerCase() === name.toLowerCase())
    if (existing) {
      setTopicId(existing.id)
      setNewTopic('')
    } else {
      setNewTopic(name)
      setTopicId('')
    }
    setNewTopicDraft('')
    setError(null)
  }

  async function assign() {
    const blocking = ASSIGN_STEPS.find((s) => stepError[s])
    if (blocking) {
      setStep(blocking)
      setError(stepError[blocking] ?? null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const newSubject = target === 'subject' ? pendingTopic : ''
      const result = await createTask({
        data: {
          accessToken,
          title: title.trim(),
          description: description.trim() || undefined,
          priority,
          dueAt: dueDateToIso(due),
          offeringId: target === 'offering' ? offeringId : undefined,
          topicId: target === 'subject' && !newSubject && topicId ? topicId : undefined,
          newTopicTitle: newSubject || undefined,
          clientIds: selected,
        },
      })
      setDone({
        taskId: result.task.id,
        title: result.task.title,
        forLabel: target === 'general' ? 'General' : forLabel,
        dueAt: result.task.due_at,
        recipients: selected.map((id) => ({ id, name: clientLabel(clients.find((c) => c.id === id), id) })),
      })
      await props.onAssigned(result.task.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not assign the task')
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (step === 'For' && target === 'subject' && newTopicDraft.trim() && !topicId) {
      addSubject()
    }
    if (step === 'Review') void assign()
    else goTo(ASSIGN_STEPS[stepIndex + 1]!)
  }

  if (done) {
    return (
      <section ref={rootRef} className="nx-panel nx-asg-composer nx-asg-success nx-animate-in" aria-label="Assignment created">
        <div className="nx-asg-success-badge" aria-hidden>
          <Icon name="check" />
        </div>
        <span className="nx-asg-kicker">Assigned</span>
        <h3 className="nx-asg-success-title">“{done.title}” is in their app inbox</h3>
        <p className="nx-asg-muted" style={{ margin: 0 }}>
          Sent to {done.recipients.length} {done.recipients.length === 1 ? people.singular : people.plural}. Open More to
          track progress.
        </p>
        <div className="nx-asg-success-facts">
          <div>
            <span>For</span>
            <strong>{done.forLabel}</strong>
          </div>
          <div>
            <span>Due</span>
            <strong>{formatDueDate(done.dueAt)}</strong>
          </div>
          <div>
            <span>{people.titlePlural}</span>
            <span className="nx-asg-stack">
              {done.recipients.slice(0, 5).map((r) => (
                <Avatar key={r.id} id={r.id} name={r.name} size="sm" />
              ))}
              <strong style={{ marginLeft: '0.4rem' }}>{done.recipients.map((r) => r.name).join(', ')}</strong>
            </span>
          </div>
        </div>
        <div className="nx-asg-nav">
          <button type="button" className="nx-btn nx-btn-ghost" onClick={() => props.onViewProgress(done.title)}>
            See progress
          </button>
          <button type="button" className="nx-btn nx-btn-primary" data-autofocus onClick={reset}>
            Assign another
          </button>
        </div>
      </section>
    )
  }

  const q = search.trim().toLowerCase()
  const visibleClients = clients.filter((c) => !q || `${c.full_name || ''} ${c.email}`.toLowerCase().includes(q))
  const prompts: Record<AssignStep, { question: string; hint: string }> = {
    For: { question: 'What is this for?', hint: 'Filing it under an offering keeps the work next to that program.' },
    Task: { question: 'What should they do?', hint: `This is what your ${people.plural} see in their app.` },
    Recipients: { question: 'Who gets it?', hint: 'Each person gets their own copy to complete.' },
    'Due date': { question: 'When is it due?', hint: 'Open work past this date shows as overdue.' },
    Review: { question: 'Ready to send', hint: `This is how it will look to your ${people.plural}.` },
  }
  const prompt = prompts[step]
  const selectedClients = selected.map((id) => ({ id, name: clientLabel(clients.find((c) => c.id === id), id) }))

  return (
    <form
      ref={rootRef as React.RefObject<HTMLFormElement>}
      className="nx-panel nx-asg-composer nx-animate-in"
      aria-label="New assignment"
      onSubmit={onSubmit}
      noValidate
    >
      <div className="nx-asg-composer-head">
        <span className="nx-asg-kicker">New assignment</span>
        <ol className="nx-asg-steps" aria-label="Steps">
          {ASSIGN_STEPS.map((s, i) => {
            const st = s === step ? 'current' : i <= furthest ? 'done' : 'todo'
            return (
              <li key={s} className={`nx-asg-step nx-asg-step-${st}`}>
                <button
                  type="button"
                  aria-current={s === step ? 'step' : undefined}
                  disabled={i > furthest || busy}
                  onClick={() => goTo(s)}
                >
                  <span className="nx-asg-step-dot">{st === 'done' ? <Icon name="check" /> : i + 1}</span>
                  <span className="nx-asg-step-label">{s}</span>
                </button>
              </li>
            )
          })}
        </ol>
      </div>

      <div className="nx-asg-composer-body">
        <div>
          <h3 className="nx-asg-question">{prompt.question}</h3>
          <p className="nx-asg-muted" style={{ margin: 0 }}>
            {prompt.hint}
          </p>
        </div>

        {step === 'For' && (
          <>
            <div className="nx-asg-targets" role="radiogroup" aria-label="Assignment type">
              {TARGETS.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  role="radio"
                  aria-checked={target === t.value}
                  className={`nx-asg-target nx-asg-target-${t.value}`}
                  data-autofocus={target === t.value ? true : undefined}
                  onClick={() => setTarget(t.value)}
                >
                  <span className="nx-asg-target-icon">
                    <Icon name={t.icon} />
                  </span>
                  <strong>{t.label}</strong>
                  <small>{t.sub}</small>
                </button>
              ))}
            </div>

            {target === 'offering' &&
              (offerings.length === 0 ? (
                <p className="nx-asg-empty">No offerings yet. Create one on the Offerings page, or use a subject.</p>
              ) : (
                <div className="nx-asg-offerings" role="radiogroup" aria-label="Offering">
                  {offerings.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={offeringId === o.id}
                      className="nx-asg-offering"
                      onClick={() => setOfferingId(o.id)}
                    >
                      {o.image_url ? (
                        <img src={o.image_url} alt="" />
                      ) : (
                        <span className={`nx-asg-offering-ph nx-asg-tone-${toneFor(o.id)}`}>{initials(o.title)}</span>
                      )}
                      <span className="nx-asg-offering-text">
                        <strong>{o.title}</strong>
                        <small>{o.kind}</small>
                      </span>
                      {offeringId === o.id && (
                        <span className="nx-asg-check" aria-hidden>
                          <Icon name="check" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ))}

            {target === 'subject' && (
              <div className="nx-asg-subjects">
                <div className="nx-asg-chips" role="radiogroup" aria-label="Subject">
                  {newTopic && (
                    <span className="nx-asg-chip nx-asg-chip-on nx-asg-chip-new" role="radio" aria-checked>
                      <Icon name="plus" /> {newTopic}
                      <em>new</em>
                      <button type="button" aria-label={`Remove new subject ${newTopic}`} onClick={() => setNewTopic('')}>
                        ×
                      </button>
                    </span>
                  )}
                  {subjectTopics.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={!newTopic && topicId === t.id}
                      className={`nx-asg-chip${!newTopic && topicId === t.id ? ' nx-asg-chip-on' : ''}`}
                      onClick={() => {
                        setTopicId(t.id)
                        setNewTopic('')
                      }}
                    >
                      {t.title}
                    </button>
                  ))}
                  {subjectTopics.length === 0 && !newTopic && (
                    <span className="nx-asg-muted">No subjects yet. Create your first one below.</span>
                  )}
                </div>
                <div className="nx-asg-newsubject">
                  <label htmlFor="asgNewTopic" className="nx-asg-label">
                    Create a subject
                  </label>
                  <div className="nx-asg-inline">
                    <input
                      id="asgNewTopic"
                      className="nx-input"
                      placeholder="e.g. Week 3: sleep & focus"
                      value={newTopicDraft}
                      onChange={(e) => setNewTopicDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="nx-btn nx-btn-ghost"
                      disabled={!newTopicDraft.trim()}
                      onClick={addSubject}
                    >
                      <Icon name="plus" /> Add
                    </button>
                  </div>
                  <span className="nx-asg-muted" style={{ fontSize: '0.8rem' }}>
                    Saved when you assign.
                  </span>
                </div>
              </div>
            )}

            {target === 'general' && (
              <p className="nx-asg-empty">General assignments are not filed under an offering or subject.</p>
            )}
          </>
        )}

        {step === 'Task' && (
          <div className="nx-asg-fields">
            <input
              id="asgTitle"
              className="nx-asg-title-input"
              data-autofocus
              aria-label="Task title"
              placeholder="Task title, e.g. Fill in the weekly focus log"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <textarea
              id="asgDesc"
              className="nx-textarea nx-asg-textarea"
              aria-label="Instructions"
              placeholder="Instructions (optional). What to do and how to mark it done."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div>
              <span className="nx-asg-label">Priority</span>
              <div className="nx-asg-seg nx-asg-seg-prio" role="radiogroup" aria-label="Priority">
                {PRIORITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={priority === p}
                    aria-pressed={priority === p}
                    className={`nx-asg-prio-${p}`}
                    onClick={() => setPriority(p)}
                  >
                    <i aria-hidden />
                    {PRIORITY_LABELS[p]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {step === 'Recipients' &&
          (clients.length === 0 ? (
            <p className="nx-asg-empty">No linked {people.plural} yet. Share a referral code so they can join.</p>
          ) : (
            <>
              <div className="nx-asg-picker-bar">
                <label className="nx-asg-search">
                  <Icon name="search" />
                  <input
                    type="search"
                    data-autofocus
                    aria-label={`Search ${people.plural}`}
                    placeholder={`Search ${people.plural}`}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="nx-asg-link"
                  onClick={() =>
                    setSelected((prev) => [
                      ...new Set([...prev, ...visibleClients.filter((c) => c.status !== 'inactive').map((c) => c.id)]),
                    ])
                  }
                >
                  Select all{q ? ' shown' : ''}
                </button>
                {selected.length > 0 && (
                  <button type="button" className="nx-asg-link" onClick={() => setSelected([])}>
                    Clear
                  </button>
                )}
              </div>
              <div className="nx-asg-selected-line">
                <span className="nx-asg-stack">
                  {selectedClients.slice(0, 6).map((c) => (
                    <Avatar key={c.id} id={c.id} name={c.name} size="sm" />
                  ))}
                </span>
                <span className="nx-asg-muted">
                  {selected.length} of {assignable.length} selected
                </span>
              </div>
              <div className="nx-asg-people-pick">
                {visibleClients.map((c) => {
                  const off = c.status === 'inactive'
                  const on = selected.includes(c.id)
                  const name = c.full_name || c.email
                  return (
                    <label
                      key={c.id}
                      className={`nx-asg-pick${on ? ' nx-asg-pick-on' : ''}${off ? ' nx-asg-pick-off' : ''}`}
                    >
                      <input
                        type="checkbox"
                        className="nx-asg-sr"
                        checked={on}
                        disabled={off}
                        onChange={() => setSelected((prev) => (on ? prev.filter((x) => x !== c.id) : [...prev, c.id]))}
                      />
                      <Avatar id={c.id} name={name} />
                      <span className="nx-asg-pick-text">
                        <strong>{name}</strong>
                        <small>
                          {off ? 'Access revoked' : c.status === 'invited' ? 'Invite pending' : c.full_name ? c.email : 'Linked'}
                        </small>
                      </span>
                      <span className="nx-asg-pick-box" aria-hidden>
                        {on && <Icon name="check" />}
                      </span>
                    </label>
                  )
                })}
              </div>
            </>
          ))}

        {step === 'Due date' && (
          <div className="nx-asg-due-step">
            <div className="nx-asg-due-presets">
              {DUE_PRESETS.map((p) => {
                const value = addDays(p.days)
                return (
                  <button
                    key={p.label}
                    type="button"
                    aria-pressed={due === value}
                    className="nx-asg-chip"
                    onClick={() => setDue(value)}
                  >
                    {p.label}
                  </button>
                )
              })}
              <button type="button" aria-pressed={!due} className="nx-asg-chip" onClick={() => setDue('')}>
                No due date
              </button>
            </div>
            <div className="nx-asg-due-card">
              <div className="nx-asg-cal" aria-hidden>
                {due ? (
                  <>
                    <span>{new Date(dueDateToIso(due)!).toLocaleDateString(undefined, { month: 'short' })}</span>
                    <strong>{new Date(dueDateToIso(due)!).getDate()}</strong>
                    <em>{new Date(dueDateToIso(due)!).toLocaleDateString(undefined, { weekday: 'short' })}</em>
                  </>
                ) : (
                  <Icon name="calendar" />
                )}
              </div>
              <div style={{ display: 'grid', gap: '0.3rem' }}>
                <label className="nx-asg-label" htmlFor="asgDue">
                  Or pick a date
                </label>
                <input
                  id="asgDue"
                  className="nx-input"
                  type="date"
                  data-autofocus
                  min={addDays(0)}
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                />
                <span className="nx-asg-muted" style={{ fontSize: '0.82rem' }}>
                  {due ? `Due ${formatDueDate(dueDateToIso(due))}, end of day` : 'Never shows as overdue'}
                </span>
              </div>
            </div>
          </div>
        )}

        {step === 'Review' && (
          <div className="nx-asg-ticket" aria-label="Preview">
            <div className={`nx-asg-ticket-head nx-asg-ticket-${target}`}>
              <span className="nx-asg-ticket-kind">{forKind}</span>
              <strong>{forLabel}</strong>
              <button type="button" className="nx-asg-edit" onClick={() => goTo('For')}>
                Edit
              </button>
            </div>
            <div className="nx-asg-ticket-body">
              <div className="nx-asg-ticket-title">
                <h4>{title}</h4>
                <button type="button" className="nx-asg-edit" onClick={() => goTo('Task')}>
                  Edit
                </button>
              </div>
              {description.trim() && <p>{description.trim()}</p>}
              <div className="nx-asg-ticket-meta">
                <PriorityDot priority={priority} />
                <span className="nx-asg-due">
                  <Icon name="calendar" /> {due ? formatDueDate(dueDateToIso(due)) : 'No due date'}
                </span>
                <button type="button" className="nx-asg-edit" onClick={() => goTo('Due date')}>
                  Edit
                </button>
              </div>
              <div className="nx-asg-ticket-people">
                <span className="nx-asg-stack">
                  {selectedClients.slice(0, 6).map((c) => (
                    <Avatar key={c.id} id={c.id} name={c.name} size="sm" />
                  ))}
                </span>
                <span>{selectedClients.map((c) => c.name).join(', ')}</span>
                <button type="button" className="nx-asg-edit" onClick={() => goTo('Recipients')}>
                  Edit
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {error && <div className="nx-callout">{error}</div>}

      <div className="nx-asg-nav">
        <button
          type="button"
          className="nx-btn nx-btn-ghost"
          disabled={stepIndex === 0 || busy}
          onClick={() => goTo(ASSIGN_STEPS[stepIndex - 1]!)}
        >
          ← Back
        </button>
        <span className="nx-asg-muted nx-asg-nav-count">
          {stepIndex + 1} / {ASSIGN_STEPS.length}
        </span>
        <button type="submit" className="nx-btn nx-btn-primary" disabled={busy}>
          {step === 'Review'
            ? busy
              ? 'Assigning…'
              : `Assign to ${selected.length} ${selected.length === 1 ? people.singular : people.plural}`
            : 'Next →'}
        </button>
      </div>
    </form>
  )
}

type BoardFilter = 'all' | 'open' | 'done'

function AssignedBoard(props: {
  tasks: OwnerTask[]
  assignments: OwnerTaskAssignment[]
  clients: OwnerClient[]
  topics: OwnerTopic[]
  offerings: OfferingRef[]
  highlightTaskId: string | null
  showFilters: boolean
}) {
  const { tasks, assignments, clients, topics, offerings } = props
  const [filter, setFilter] = useState<BoardFilter>('open')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const clientById = new Map(clients.map((c) => [c.id, c]))
  const offeringById = new Map(offerings.map((o) => [o.id, o]))
  const topicById = new Map(topics.map((t) => [t.id, t]))
  const q = query.trim().toLowerCase()

  type Group = { key: string; label: string; kind: 'Offering' | 'Subject' | ''; image: string | null; tasks: OwnerTask[] }
  const groups = new Map<string, Group>()
  for (const task of tasks) {
    const assigned = assignments.filter((a) => a.task_id === task.id)
    const allDone = assigned.length > 0 && assigned.every((a) => a.status === 'completed' || a.status === 'skipped')
    const boardFilter = props.showFilters ? filter : 'open'
    const boardQuery = props.showFilters ? q : ''
    if (boardFilter === 'open' && allDone && task.id !== props.highlightTaskId) continue
    if (boardFilter === 'done' && !allDone) continue
    if (boardQuery && !task.title.toLowerCase().includes(boardQuery)) continue
    const topic = task.topic_id ? topicById.get(task.topic_id) : undefined
    const offering = topic?.offering_id ? offeringById.get(topic.offering_id) : undefined
    const key = offering ? `o:${offering.id}` : topic ? `t:${topic.id}` : 'none'
    const group = groups.get(key) || {
      key,
      label: offering ? offering.title : topic ? topic.title : 'General',
      kind: offering ? 'Offering' : topic ? 'Subject' : '',
      image: offering?.image_url ?? null,
      tasks: [],
    }
    group.tasks.push(task)
    groups.set(key, group)
  }
  const rank = (k: string) => (k === 'Offering' ? 0 : k === 'Subject' ? 1 : 2)
  const ordered = [...groups.values()].sort((a, b) => {
    const hl = (g: Group) => (g.tasks.some((t) => t.id === props.highlightTaskId) ? 0 : 1)
    return hl(a) - hl(b) || rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label)
  })

  return (
    <section className="nx-panel nx-asg-board nx-animate-in-delay" aria-label="Assigned work">
      <div className="nx-asg-section-head">
        <h2 className="nx-panel-title" style={{ margin: 0 }}>
          Assigned work
        </h2>
        {props.showFilters ? (
          <div className="nx-asg-seg nx-asg-seg-sm" role="group" aria-label="Show">
            {(['open', 'done', 'all'] as const).map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'open' ? 'Open' : f === 'done' ? 'Done' : 'All'}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {props.showFilters ? (
        <label className="nx-asg-search" style={{ marginBottom: '0.9rem' }}>
          <Icon name="search" />
          <input type="search" placeholder="Search tasks" aria-label="Search tasks" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      ) : null}

      {tasks.length === 0 ? (
        <p className="nx-asg-empty">Nothing assigned yet. Your assignments appear here, grouped by offering.</p>
      ) : ordered.length === 0 ? (
        <p className="nx-asg-empty">Nothing here for this filter.</p>
      ) : (
        <div className="nx-asg-groups">
          {ordered.map((group) => {
            const groupAssignments = assignments.filter((a) => group.tasks.some((t) => t.id === a.task_id))
            const groupDone = groupAssignments.filter((a) => a.status === 'completed').length
            const open = expanded[group.key]
            const shown = open ? group.tasks : group.tasks.slice(0, 3)
            return (
              <section key={group.key} className="nx-asg-group">
                <header className="nx-asg-group-head">
                  {group.image ? (
                    <img src={group.image} alt="" />
                  ) : (
                    <span className={`nx-asg-group-ph nx-asg-tone-${group.kind ? toneFor(group.key) : 'slate'}`}>
                      <Icon name={group.kind === 'Offering' ? 'offering' : group.kind === 'Subject' ? 'subject' : 'general'} />
                    </span>
                  )}
                  <div className="nx-asg-group-title">
                    <strong>{group.label}</strong>
                    <span className="nx-asg-muted">
                      {group.kind || 'No subject'} · {group.tasks.length} task{group.tasks.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="nx-asg-group-bar" aria-label={`${groupDone} of ${groupAssignments.length} done`}>
                    <span style={{ width: `${groupAssignments.length ? (groupDone / groupAssignments.length) * 100 : 0}%` }} />
                  </div>
                </header>
                <ul className="nx-asg-cards">
                  {shown.map((t) => {
                    const assigned = assignments.filter((a) => a.task_id === t.id)
                    const doneCount = assigned.filter((a) => a.status === 'completed').length
                    const overdue = assigned.filter((a) => isAssignmentOverdue(t, a)).length
                    const allDone = assigned.length > 0 && doneCount === assigned.length
                    const highlight = t.id === props.highlightTaskId
                    return (
                      <li key={t.id} className={`nx-asg-card${highlight ? ' nx-asg-card-new' : ''}`}>
                        <ProgressRing done={doneCount} total={assigned.length} />
                        <div className="nx-asg-card-main">
                          <div className="nx-asg-card-top">
                            <strong>{t.title}</strong>
                            {highlight && <span className="nx-asg-new-tag">Just assigned</span>}
                          </div>
                          <div className="nx-asg-card-meta">
                            <PriorityDot priority={t.priority} />
                            <DueChip dueAt={t.due_at} done={allDone} />
                            {overdue > 0 && <span className="nx-asg-due nx-asg-due-late">{overdue} overdue</span>}
                          </div>
                        </div>
                        <span className="nx-asg-stack nx-asg-card-people">
                          {assigned.slice(0, 4).map((a) => {
                            const name = clientLabel(clientById.get(a.client_id), a.client_id)
                            const ring = a.status === 'completed' ? 'done' : isAssignmentOverdue(t, a) ? 'late' : a.status === 'in_progress' ? 'busy' : 'todo'
                            return <Avatar key={a.id} id={a.client_id} name={`${name} · ${STATUS_LABELS[a.status]}`} ring={ring} size="sm" />
                          })}
                          {assigned.length > 4 && <span className="nx-asg-more">+{assigned.length - 4}</span>}
                        </span>
                      </li>
                    )
                  })}
                </ul>
                {group.tasks.length > 3 && (
                  <button
                    type="button"
                    className="nx-asg-link"
                    onClick={() => setExpanded((e) => ({ ...e, [group.key]: !open }))}
                  >
                    {open ? 'Show less' : `Show ${group.tasks.length - 3} more`}
                  </button>
                )}
              </section>
            )
          })}
        </div>
      )}
    </section>
  )
}
