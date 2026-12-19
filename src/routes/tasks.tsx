import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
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

const STATUS_LABELS: Record<AssignmentStatus, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  completed: 'Completed',
  skipped: 'Skipped',
}

function clientLabel(c: OwnerClient | undefined, fallbackId: string) {
  return c?.full_name || c?.email || fallbackId.slice(0, 8)
}

function TasksPage() {
  const fetchTasks = useCallback(
    (accessToken: string | undefined) => listTasks({ data: { accessToken } }),
    [],
  )
  const state = useOwnerQuery(fetchTasks, { requireAuth: true })
  const [tab, setTab] = useState<Tab>('assign')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [lastTaskId, setLastTaskId] = useState<string | null>(null)

  const [filterClient, setFilterClient] = useState('')
  const [filterStatus, setFilterStatus] = useState<'all' | AssignmentStatus>('all')
  const [filterFor, setFilterFor] = useState('')
  const [filterSignal, setFilterSignal] = useState<'all' | WorkSignal>('all')
  const [filterQuery, setFilterQuery] = useState('')

  const lastData = useRef<TasksData | null>(null)
  if (state.status === 'ready') lastData.current = state.data
  // Keep the wizard mounted (and its success screen visible) while a save reloads the list.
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
      if (filterStatus !== 'all' && row.status !== filterStatus) return false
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
  const offeringTopics = topics.filter((t) => topicOffering.has(t.id))
  const plainTopics = topics.filter((t) => !topicOffering.has(t.id))
  const offeringsWithWork = offerings.filter((o) => offeringTopics.some((t) => t.offering_id === o.id))

  return (
    <AppShell peopleLabel={people.titlePlural}>
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Assignments</h1>
          <p>
            Give your {people.plural} work for an offering or subject, set a due date, then track who
            finished it.
            {storage === 'notes'
              ? ' (Waiting on fd_* migration — saved on your doctor profile until SQL is applied.)'
              : ''}
          </p>
        </div>
      </header>

      <div className="nx-filters nx-animate-in" style={{ marginBottom: '1rem' }} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'assign'}
          className={tab === 'assign' ? 'nx-chip nx-chip-active' : 'nx-chip'}
          onClick={() => setTab('assign')}
        >
          Assign
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'progress'}
          className={tab === 'progress' ? 'nx-chip nx-chip-active' : 'nx-chip'}
          onClick={() => setTab('progress')}
        >
          Progress · {progress.totals.assigned}
        </button>
      </div>

      {msg && <div className="nx-callout" style={{ marginBottom: '1rem' }}>{msg}</div>}

      {tab === 'assign' ? (
        <div className="nx-split">
          <AssignWizard
            offerings={offerings}
            topics={topics}
            clients={clients}
            people={people}
            onAssigned={async (taskId) => {
              setLastTaskId(taskId)
              await state.reload()
            }}
            onViewProgress={(taskTitle) => {
              setFilterQuery(taskTitle)
              setFilterClient('')
              setFilterStatus('all')
              setFilterFor('')
              setFilterSignal('all')
              setTab('progress')
            }}
          />
          <AssignedWork
            tasks={tasks}
            assignments={assignments}
            clients={clients}
            topics={topics}
            offerings={offerings}
            highlightTaskId={lastTaskId}
          />
        </div>
      ) : (
        <div className="nx-animate-in" style={{ display: 'grid', gap: '1rem' }}>
          <div className="nx-grid-stats">
            <div className="nx-panel nx-stat">
              <span>Assigned</span>
              <strong>{progress.totals.assigned}</strong>
            </div>
            <div className="nx-panel nx-stat">
              <span>Completed</span>
              <strong>{progress.totals.completed}</strong>
            </div>
            <div className="nx-panel nx-stat">
              <span>Overdue</span>
              <strong>{progress.totals.overdue}</strong>
            </div>
            <div className="nx-panel nx-stat">
              <span>Avg completion</span>
              <strong>{Math.round(progress.totals.avgCompletionRate * 100)}%</strong>
            </div>
          </div>

          <div className="nx-filters nx-filters-inline">
            <input
              className="nx-input nx-search"
              type="search"
              placeholder="Search task or name"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
            />
            <select
              className="nx-select"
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
              className="nx-select"
              aria-label="Filter by status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
            >
              <option value="all">All statuses</option>
              {(Object.keys(STATUS_LABELS) as AssignmentStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
            <select
              className="nx-select"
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
              className="nx-select"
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

          <div className="nx-panel">
            <h2 className="nx-panel-title">Assignment progress</h2>
            {progress.rows.length === 0 ? (
              <p className="nx-panel-muted" style={{ marginBottom: 0 }}>
                No assignments yet. Use the Assign tab to give a {people.singular} some work.
              </p>
            ) : filteredRows.length === 0 ? (
              <p className="nx-panel-muted" style={{ marginBottom: 0 }}>
                No rows match these filters.
              </p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="nx-table">
                  <thead>
                    <tr>
                      <th>{people.titleSingular}</th>
                      <th>Task</th>
                      <th>For</th>
                      <th>Status</th>
                      <th>Due</th>
                      <th>Signal</th>
                      <th>Owner note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((row) => {
                      const offering = row.topicId ? topicOffering.get(row.topicId) : undefined
                      return (
                        <tr key={row.assignmentId}>
                          <td style={{ fontWeight: 600 }}>{row.clientName}</td>
                          <td>
                            {row.taskTitle}
                            {row.overdue ? (
                              <span className="nx-badge nx-badge-inactive" style={{ marginLeft: 6 }}>
                                overdue
                              </span>
                            ) : null}
                          </td>
                          <td>{offering ? offering.title : row.topicTitle || 'General'}</td>
                          <td>
                            <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                              <select
                                className="nx-select"
                                style={{ minWidth: 120 }}
                                aria-label={`Status for ${row.clientName}`}
                                value={row.status}
                                disabled={busy}
                                onChange={(e) =>
                                  patchAssignment({
                                    assignmentId: row.assignmentId,
                                    status: e.target.value as AssignmentStatus,
                                  })
                                }
                              >
                                {(Object.keys(STATUS_LABELS) as AssignmentStatus[]).map((s) => (
                                  <option key={s} value={s}>
                                    {STATUS_LABELS[s]}
                                  </option>
                                ))}
                              </select>
                              {row.status !== 'completed' && (
                                <button
                                  type="button"
                                  className="nx-btn nx-btn-ghost"
                                  disabled={busy}
                                  onClick={() =>
                                    patchAssignment({ assignmentId: row.assignmentId, status: 'completed' })
                                  }
                                >
                                  Mark done
                                </button>
                              )}
                            </div>
                          </td>
                          <td>{row.dueAt ? new Date(row.dueAt).toLocaleDateString() : '—'}</td>
                          <td>{signalLabel(row.effectiveSignal)}</td>
                          <td>
                            <select
                              className="nx-select"
                              style={{ minWidth: 140 }}
                              aria-label={`Owner note for ${row.clientName}`}
                              value={row.ownerSignal || ''}
                              disabled={busy}
                              onChange={(e) => {
                                const v = e.target.value
                                if (!v) {
                                  patchAssignment({ assignmentId: row.assignmentId, clearOwnerSignal: true })
                                } else {
                                  patchAssignment({ assignmentId: row.assignmentId, ownerSignal: v as WorkSignal })
                                }
                              }}
                            >
                              <option value="">Auto</option>
                              <option value="on_track">On track</option>
                              <option value="needs_attention">Needs attention</option>
                              <option value="at_risk">At risk</option>
                            </select>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="nx-panel">
            <h2 className="nx-panel-title">By {people.singular}</h2>
            {progress.people.length === 0 ? (
              <p className="nx-panel-muted" style={{ marginBottom: 0 }}>
                Productivity appears here once work is assigned.
              </p>
            ) : (
              <table className="nx-table">
                <thead>
                  <tr>
                    <th>{people.titleSingular}</th>
                    <th>Assigned</th>
                    <th>Done</th>
                    <th>Overdue</th>
                    <th>Rate</th>
                    <th>Working</th>
                  </tr>
                </thead>
                <tbody>
                  {progress.people.map((p) => (
                    <tr key={p.clientId}>
                      <td style={{ fontWeight: 600 }}>{p.clientName}</td>
                      <td>{p.assigned}</td>
                      <td>{p.completed}</td>
                      <td>{p.overdue}</td>
                      <td>{Math.round(p.completionRate * 100)}%</td>
                      <td>{signalLabel(p.computedSignal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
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
  due: string
  names: string[]
}

function AssignWizard(props: {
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
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [selected, setSelected] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [due, setDue] = useState(addDays(7))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<AssignedSummary | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (done) bodyRef.current?.parentElement?.scrollIntoView({ block: 'nearest' })
    bodyRef.current?.parentElement
      ?.querySelector<HTMLElement>('[data-autofocus]')
      ?.focus({ preventScroll: Boolean(done) })
  }, [step, done])

  const assignable = clients.filter((c) => c.status !== 'inactive')
  const offering = offerings.find((o) => o.id === offeringId)
  const topic = subjectTopics.find((t) => t.id === topicId)
  const forLabel =
    target === 'offering'
      ? offering?.title || '—'
      : target === 'subject'
        ? newTopic.trim()
          ? `${newTopic.trim()} (new subject)`
          : topic?.title || '—'
        : 'General (no subject)'

  const stepError: Partial<Record<AssignStep, string | null>> = {
    For:
      target === 'offering' && !offeringId
        ? 'Choose the offering this work is for.'
        : target === 'subject' && !topicId && !newTopic.trim()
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
    setDue(addDays(7))
    setError(null)
    setDone(null)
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
      const result = await createTask({
        data: {
          accessToken,
          title: title.trim(),
          description: description.trim() || undefined,
          priority,
          dueAt: dueDateToIso(due),
          offeringId: target === 'offering' ? offeringId : undefined,
          topicId: target === 'subject' && !newTopic.trim() ? topicId : undefined,
          newTopicTitle: target === 'subject' && newTopic.trim() ? newTopic.trim() : undefined,
          clientIds: selected,
        },
      })
      const names = selected.map((id) => clientLabel(clients.find((c) => c.id === id), id))
      setDone({
        taskId: result.task.id,
        title: result.task.title,
        forLabel: target === 'subject' ? forLabel.replace(' (new subject)', '') : forLabel,
        due: formatDueDate(result.task.due_at),
        names,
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
    if (step === 'Review') void assign()
    else goTo(ASSIGN_STEPS[stepIndex + 1]!)
  }

  if (done) {
    return (
      <section className="nx-panel nx-wizard nx-animate-in" aria-label="Assignment created">
        <div ref={bodyRef} className="nx-wizard-body" style={{ minHeight: 0 }}>
          <div>
            <p className="nx-wizard-count">Assigned</p>
            <h3 className="nx-wizard-question">“{done.title}” is in their app inbox</h3>
            <p className="nx-panel-muted" style={{ margin: 0 }}>
              Sent to {done.names.length} {done.names.length === 1 ? people.singular : people.plural}. Track
              completion on the Progress tab.
            </p>
          </div>
          <dl className="nx-wizard-review" style={{ gridTemplateColumns: 'auto 1fr' }}>
            <dt className="nx-label" style={{ margin: 0 }}>For</dt>
            <dd style={{ margin: 0 }}>{done.forLabel}</dd>
            <dt className="nx-label" style={{ margin: 0 }}>Due</dt>
            <dd style={{ margin: 0 }}>{done.due}</dd>
            <dt className="nx-label" style={{ margin: 0 }}>{people.titlePlural}</dt>
            <dd style={{ margin: 0 }}>{done.names.join(', ')}</dd>
          </dl>
        </div>
        <div className="nx-wizard-nav">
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
  const visibleClients = clients.filter(
    (c) => !q || `${c.full_name || ''} ${c.email}`.toLowerCase().includes(q),
  )
  const prompts: Record<AssignStep, { question: string; hint: string }> = {
    For: {
      question: 'What is this assignment for?',
      hint: 'File it under an offering so it shows up with that program, or under a subject of your own.',
    },
    Task: {
      question: 'What should they do?',
      hint: `This is what your ${people.plural} see in their app.`,
    },
    Recipients: {
      question: `Who gets it?`,
      hint: `Pick the ${people.plural} to assign it to. Each one gets their own copy to complete.`,
    },
    'Due date': {
      question: 'When is it due?',
      hint: 'Work left open past the due date is flagged as overdue on the Progress tab.',
    },
    Review: {
      question: 'Review and assign',
      hint: 'Check the details, then assign.',
    },
  }
  const prompt = prompts[step]

  return (
    <form className="nx-panel nx-wizard nx-animate-in" aria-label="New assignment" onSubmit={onSubmit} noValidate>
      <div className="nx-wizard-head">
        <h2 className="nx-panel-title" style={{ margin: 0 }}>
          New assignment
        </h2>
      </div>
      <ol className="nx-wizard-steps" aria-label="Steps">
        {ASSIGN_STEPS.map((s, i) => {
          const st = s === step ? 'current' : i <= furthest ? 'done' : 'todo'
          return (
            <li key={s}>
              <button
                type="button"
                className={`nx-wizard-step nx-wizard-step-${st}`}
                aria-current={s === step ? 'step' : undefined}
                disabled={i > furthest || busy}
                onClick={() => goTo(s)}
              >
                <span className="nx-wizard-dot">{st === 'done' ? '✓' : i + 1}</span>
                <span className="nx-wizard-step-label">{s}</span>
              </button>
            </li>
          )
        })}
      </ol>
      <div className="nx-wizard-bar" aria-hidden>
        <span style={{ width: `${((stepIndex + 1) / ASSIGN_STEPS.length) * 100}%` }} />
      </div>

      <div className="nx-wizard-body" ref={bodyRef}>
        <div>
          <p className="nx-wizard-count">
            Step {stepIndex + 1} of {ASSIGN_STEPS.length}
          </p>
          <h3 className="nx-wizard-question">{prompt.question}</h3>
          <p className="nx-panel-muted" style={{ margin: 0 }}>
            {prompt.hint}
          </p>
        </div>

        {step === 'For' && (
          <>
            <div style={{ display: 'grid', gap: '0.4rem' }}>
              {(
                [
                  ['offering', 'An offering', 'e.g. pre-work for a program or class'],
                  ['subject', 'A subject', 'Your own grouping, e.g. “Week 3: sleep & focus”'],
                  ['general', 'General', 'Not filed under anything'],
                ] as const
              ).map(([value, label, sub]) => (
                <button
                  key={value}
                  type="button"
                  className="nx-wizard-choice"
                  aria-pressed={target === value}
                  data-autofocus={target === value ? true : undefined}
                  onClick={() => setTarget(value)}
                >
                  <strong>{label}</strong>
                  <small>{sub}</small>
                </button>
              ))}
            </div>
            {target === 'offering' &&
              (offerings.length === 0 ? (
                <p className="nx-panel-muted" style={{ margin: 0 }}>
                  No offerings yet. Create one on the Offerings page, or use a subject.
                </p>
              ) : (
                <div>
                  <label className="nx-label" htmlFor="asgOffering">
                    Offering
                  </label>
                  <select
                    id="asgOffering"
                    className="nx-select"
                    value={offeringId}
                    onChange={(e) => setOfferingId(e.target.value)}
                  >
                    <option value="">Choose an offering…</option>
                    {offerings.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            {target === 'subject' && (
              <>
                {subjectTopics.length > 0 && (
                  <div>
                    <label className="nx-label" htmlFor="asgTopic">
                      Existing subject
                    </label>
                    <select
                      id="asgTopic"
                      className="nx-select"
                      value={topicId}
                      disabled={Boolean(newTopic.trim())}
                      onChange={(e) => setTopicId(e.target.value)}
                    >
                      <option value="">Choose a subject…</option>
                      {subjectTopics.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="nx-label" htmlFor="asgNewTopic">
                    {subjectTopics.length ? 'Or create a new subject' : 'New subject'}
                  </label>
                  <input
                    id="asgNewTopic"
                    className="nx-input"
                    placeholder="e.g. Week 3: sleep & focus"
                    value={newTopic}
                    onChange={(e) => setNewTopic(e.target.value)}
                  />
                </div>
              </>
            )}
          </>
        )}

        {step === 'Task' && (
          <>
            <div>
              <label className="nx-label" htmlFor="asgTitle">
                Task title
              </label>
              <input
                id="asgTitle"
                className="nx-input"
                data-autofocus
                placeholder="e.g. Fill in the weekly focus log"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div>
              <label className="nx-label" htmlFor="asgDesc">
                Instructions
              </label>
              <textarea
                id="asgDesc"
                className="nx-textarea"
                placeholder="Optional. What to do and how to mark it done."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div>
              <span className="nx-label">Priority</span>
              <div className="nx-filters" style={{ marginBottom: 0 }}>
                {PRIORITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={priority === p}
                    className={`nx-chip${priority === p ? ' nx-chip-active' : ''}`}
                    onClick={() => setPriority(p)}
                  >
                    {p[0]!.toUpperCase() + p.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {step === 'Recipients' && (
          <>
            {clients.length === 0 ? (
              <p className="nx-panel-muted" style={{ margin: 0 }}>
                No linked {people.plural} yet. Share a referral code so they can join.
              </p>
            ) : (
              <>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    className="nx-input nx-search"
                    type="search"
                    data-autofocus
                    aria-label={`Search ${people.plural}`}
                    placeholder={`Search ${people.plural}`}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <button
                    type="button"
                    className="nx-btn nx-btn-ghost"
                    onClick={() =>
                      setSelected((prev) => [
                        ...new Set([...prev, ...visibleClients.filter((c) => c.status !== 'inactive').map((c) => c.id)]),
                      ])
                    }
                  >
                    Select all{q ? ' shown' : ''}
                  </button>
                  {selected.length > 0 && (
                    <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setSelected([])}>
                      Clear
                    </button>
                  )}
                </div>
                <p className="nx-panel-muted" style={{ margin: 0 }}>
                  {selected.length} of {assignable.length} selected
                </p>
                <div className="nx-wizard-people">
                  {visibleClients.map((c) => {
                    const off = c.status === 'inactive'
                    const on = selected.includes(c.id)
                    return (
                      <label
                        key={c.id}
                        className={`nx-wizard-person${on ? ' nx-wizard-person-on' : ''}${off ? ' nx-wizard-person-off' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={off}
                          onChange={() =>
                            setSelected((prev) => (on ? prev.filter((x) => x !== c.id) : [...prev, c.id]))
                          }
                        />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          {c.full_name || c.email}
                          {c.full_name && (
                            <span className="nx-panel-muted" style={{ marginLeft: 6, fontSize: '0.8rem' }}>
                              {c.email}
                            </span>
                          )}
                        </span>
                        {c.status === 'invited' && <span className="nx-badge">invite pending</span>}
                        {off && <span className="nx-badge nx-badge-inactive">access revoked</span>}
                      </label>
                    )
                  })}
                </div>
              </>
            )}
          </>
        )}

        {step === 'Due date' && (
          <>
            <div className="nx-filters" style={{ marginBottom: 0 }}>
              {DUE_PRESETS.map((p) => {
                const value = addDays(p.days)
                return (
                  <button
                    key={p.label}
                    type="button"
                    aria-pressed={due === value}
                    className={`nx-chip${due === value ? ' nx-chip-active' : ''}`}
                    onClick={() => setDue(value)}
                  >
                    {p.label}
                  </button>
                )
              })}
              <button
                type="button"
                aria-pressed={!due}
                className={`nx-chip${!due ? ' nx-chip-active' : ''}`}
                onClick={() => setDue('')}
              >
                No due date
              </button>
            </div>
            <div style={{ maxWidth: 220 }}>
              <label className="nx-label" htmlFor="asgDue">
                Due date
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
            </div>
            <p className="nx-panel-muted" style={{ margin: 0 }}>
              {due ? `Due ${formatDueDate(dueDateToIso(due))}, end of day.` : 'No due date. It never shows as overdue.'}
            </p>
          </>
        )}

        {step === 'Review' && (
          <dl className="nx-wizard-review">
            <AssignReviewRow label="For" onEdit={() => goTo('For')}>
              {forLabel}
            </AssignReviewRow>
            <AssignReviewRow label="Task" onEdit={() => goTo('Task')}>
              <strong>{title}</strong> · {priority} priority
              {description.trim() ? <div className="nx-panel-muted">{description.trim()}</div> : null}
            </AssignReviewRow>
            <AssignReviewRow label={people.titlePlural} onEdit={() => goTo('Recipients')}>
              {selected.map((id) => clientLabel(clients.find((c) => c.id === id), id)).join(', ')}
            </AssignReviewRow>
            <AssignReviewRow label="Due" onEdit={() => goTo('Due date')}>
              {due ? formatDueDate(dueDateToIso(due)) : 'No due date'}
            </AssignReviewRow>
          </dl>
        )}
      </div>

      {error && <div className="nx-callout">{error}</div>}

      <div className="nx-wizard-nav">
        <button
          type="button"
          className="nx-btn nx-btn-ghost"
          disabled={stepIndex === 0 || busy}
          onClick={() => goTo(ASSIGN_STEPS[stepIndex - 1]!)}
        >
          ← Back
        </button>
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

function AssignReviewRow(props: { label: string; onEdit: () => void; children: React.ReactNode }) {
  return (
    <>
      <dt className="nx-label" style={{ margin: 0 }}>
        {props.label}
      </dt>
      <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{props.children}</dd>
      <dd style={{ margin: 0 }}>
        <button type="button" className="nx-wizard-edit" onClick={props.onEdit}>
          Edit
        </button>
      </dd>
    </>
  )
}

function AssignedWork(props: {
  tasks: OwnerTask[]
  assignments: OwnerTaskAssignment[]
  clients: OwnerClient[]
  topics: OwnerTopic[]
  offerings: OfferingRef[]
  highlightTaskId: string | null
}) {
  const { tasks, assignments, clients, topics, offerings } = props
  const clientById = new Map(clients.map((c) => [c.id, c]))
  const offeringById = new Map(offerings.map((o) => [o.id, o]))
  const topicById = new Map(topics.map((t) => [t.id, t]))

  const groups = new Map<string, { label: string; kind: 'Offering' | 'Subject' | ''; tasks: OwnerTask[] }>()
  for (const task of tasks) {
    const topic = task.topic_id ? topicById.get(task.topic_id) : undefined
    const offering = topic?.offering_id ? offeringById.get(topic.offering_id) : undefined
    const key = offering ? `o:${offering.id}` : topic ? `t:${topic.id}` : 'none'
    const label = offering ? offering.title : topic ? topic.title : 'General'
    const kind = offering ? 'Offering' : topic ? 'Subject' : ''
    const group = groups.get(key) || { label, kind, tasks: [] }
    group.tasks.push(task)
    groups.set(key, group)
  }
  const ordered = [...groups.values()].sort((a, b) => {
    const rank = (k: string) => (k === 'Offering' ? 0 : k === 'Subject' ? 1 : 2)
    return rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label)
  })

  return (
    <section className="nx-panel nx-animate-in-delay" style={{ alignSelf: 'start' }} aria-label="Assigned work">
      <h2 className="nx-panel-title">Assigned work</h2>
      {tasks.length === 0 ? (
        <p className="nx-panel-muted" style={{ marginBottom: 0 }}>
          Nothing assigned yet. Your assignments appear here, grouped by offering.
        </p>
      ) : (
        <div style={{ display: 'grid', gap: '1.1rem' }}>
          {ordered.map((group) => (
            <section key={group.kind + group.label}>
              <h3 style={{ margin: '0 0 0.45rem', fontSize: '0.95rem', display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                {group.label}
                {group.kind && <span className="nx-badge">{group.kind}</span>}
              </h3>
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '0.5rem' }}>
                {group.tasks.map((t) => {
                  const assigned = assignments.filter((a) => a.task_id === t.id)
                  const doneCount = assigned.filter((a) => a.status === 'completed').length
                  const overdue = assigned.filter((a) => isAssignmentOverdue(t, a)).length
                  const names = assigned.map((a) => clientLabel(clientById.get(a.client_id), a.client_id))
                  const pct = assigned.length ? Math.round((doneCount / assigned.length) * 100) : 0
                  const highlight = t.id === props.highlightTaskId
                  return (
                    <li
                      key={t.id}
                      style={{
                        display: 'grid',
                        gap: '0.3rem',
                        padding: '0.55rem 0.7rem',
                        borderRadius: '0.4rem',
                        border: `1px solid ${highlight ? 'var(--nx-accent)' : 'var(--nx-line)'}`,
                        background: highlight ? 'var(--nx-accent-soft)' : undefined,
                      }}
                    >
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        <strong>{t.title}</strong>
                        {highlight && <span className="nx-badge nx-badge-active">just assigned</span>}
                        <span className="nx-badge">{t.priority}</span>
                        {overdue > 0 && <span className="nx-badge nx-badge-inactive">{overdue} overdue</span>}
                      </div>
                      <div className="nx-panel-muted" style={{ fontSize: '0.84rem' }}>
                        {t.due_at ? `Due ${formatDueDate(t.due_at)}` : 'No due date'} · {doneCount}/
                        {assigned.length} done
                      </div>
                      {assigned.length > 0 && (
                        <div className="nx-wizard-bar" aria-label={`${pct}% complete`}>
                          <span style={{ width: `${pct}%` }} />
                        </div>
                      )}
                      <div style={{ fontSize: '0.84rem', overflowWrap: 'anywhere' }}>
                        {names.length
                          ? names.length > 4
                            ? `${names.slice(0, 4).join(', ')} +${names.length - 4} more`
                            : names.join(', ')
                          : 'Not assigned to anyone'}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  )
}
