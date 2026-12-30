import type { BinView } from '~/lib/bin'
import { audienceLabels } from '~/lib/audience'
import { buildCalendarEvents, categoryFor, CATEGORY_META } from '~/lib/calendar-events'
import { formatPlanPrice } from '~/lib/offering-format'
import { buildProgressBoard, signalLabel } from '~/lib/task-progress'
import type {
  OwnerAudience,
  OwnerClient,
  OwnerCode,
  OwnerOffering,
  OwnerOfferingPlanLink,
  OwnerOfferingSession,
  OwnerPlan,
  OwnerTask,
  OwnerTaskAssignment,
  OwnerTopic,
} from '~/lib/types'

export type PracticeData = {
  practice: string | null
  ownerName: string | null
  bio?: string | null
  audience?: OwnerAudience | null
  clients: OwnerClient[]
  codes: Pick<OwnerCode, 'code' | 'label' | 'active'>[]
  topics: OwnerTopic[]
  tasks: OwnerTask[]
  assignments: OwnerTaskAssignment[]
  offerings: OwnerOffering[]
  sessions: OwnerOfferingSession[]
  plans: OwnerPlan[]
  planLinks: OwnerOfferingPlanLink[]
  premiumPurchases: number
  /** Deleted things that can still be brought back. */
  binned?: Pick<BinView, 'title' | 'detail'>[]
}

// Groq's free tier caps a request at roughly 6–8k tokens, prompt included.
export const DATASET_CHAR_LIMIT = 15000
const MAX_CLIENTS = 80
const MAX_TASKS = 40
const MAX_EVENTS = 30

const clip = (s: string | null | undefined, n: number) => {
  const t = (s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '')

function safeTimeZone(tz: string | undefined) {
  if (!tz) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return 'UTC'
  }
}

/**
 * The owner's own practice as compact text for the assistant. Client names are included so the
 * owner can ask about specific people; emails and private notes are left out.
 */
export function practiceDataset(
  data: PracticeData,
  opts: { now?: Date; timeZone?: string; charLimit?: number } = {},
) {
  const limit = opts.charLimit ?? DATASET_CHAR_LIMIT
  const now = opts.now || new Date()
  const tz = safeTimeZone(opts.timeZone)
  const when = (d: Date, allDay: boolean) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      ...(allDay ? {} : { hour: '2-digit', minute: '2-digit', hour12: false }),
    }).format(d)
  const people = audienceLabels(data.audience)
  const clientName = (c: OwnerClient) => c.full_name?.trim() || c.email.split('@')[0] || 'Unnamed'

  const board = buildProgressBoard({
    assignments: data.assignments,
    tasks: data.tasks,
    clients: data.clients,
    topics: data.topics,
    now: now.getTime(),
  })
  const personById = new Map(board.people.map((p) => [p.clientId, p]))
  const openByClient = new Map<string, string[]>()
  for (const r of board.rows) {
    if (r.status !== 'pending' && r.status !== 'in_progress') continue
    const list = openByClient.get(r.clientId) || []
    list.push(`${clip(r.taskTitle, 40)}${r.overdue ? ' (overdue)' : r.dueAt ? ` (due ${day(r.dueAt)})` : ''}`)
    openByClient.set(r.clientId, list)
  }

  const planById = new Map(data.plans.map((p) => [p.id, p]))
  const offeringById = new Map(data.offerings.map((o) => [o.id, o]))
  const topicById = new Map(data.topics.map((t) => [t.id, t]))
  const plansFor = (offeringId: string) =>
    data.planLinks
      .filter((l) => l.offering_id === offeringId)
      .map((l) => planById.get(l.plan_id))
      .filter((p): p is OwnerPlan => Boolean(p))

  const events = buildCalendarEvents({
    offerings: data.offerings,
    sessions: data.sessions,
    plans: data.plans,
    planLinks: data.planLinks,
  })
  const upcoming = events.filter((e) => e.end > now)
  const past30 = events.filter((e) => e.end <= now && e.start.getTime() > now.getTime() - 30 * 86_400_000)

  const sections: string[] = []

  const counts = { active: 0, invited: 0, inactive: 0, churned: 0 }
  for (const c of data.clients) counts[c.status]++
  sections.push(
    [
      'PRACTICE',
      `Name: ${data.practice || 'not set'}${data.ownerName ? ` · Owner: ${data.ownerName}` : ''}`,
      `Calls the people it serves: ${people.plural}`,
      data.bio ? `About: ${clip(data.bio, 400)}` : null,
      `Today: ${when(now, true)} (times below are ${tz})`,
      `${people.titlePlural}: ${data.clients.length} total · ${counts.active} active · ${counts.invited} invited · ${counts.inactive} inactive${counts.churned ? ` · ${counts.churned} churned` : ''}`,
      `Assigned work: ${board.totals.assigned} assignments · ${board.totals.completed} completed · ${board.totals.inProgress} in progress · ${board.totals.pending} not started · ${board.totals.overdue} overdue · avg completion ${Math.round(board.totals.avgCompletionRate * 100)}%`,
      `Premium purchases via referral codes: ${data.premiumPurchases}`,
    ]
      .filter(Boolean)
      .join('\n'),
  )

  const clients = [...data.clients].sort((a, b) => b.created_at.localeCompare(a.created_at))
  sections.push(
    [
      `${people.titlePlural.toUpperCase()} (name | status | joined | last active | referral code | work done/assigned | signal | open work)`,
      ...clients.slice(0, MAX_CLIENTS).map((c) => {
        const p = personById.get(c.id)
        const open = openByClient.get(c.id) || []
        return [
          clientName(c),
          c.status,
          day(c.created_at),
          day(c.last_active_at) || '-',
          c.tags[0] || '-',
          p ? `${p.completed}/${p.assigned}` : '0/0',
          p && p.assigned ? signalLabel(p.computedSignal) : '-',
          open.length ? `${open.slice(0, 3).join('; ')}${open.length > 3 ? `; +${open.length - 3} more` : ''}` : '-',
        ].join(' | ')
      }),
      clients.length > MAX_CLIENTS ? `…and ${clients.length - MAX_CLIENTS} more ${people.plural} not listed` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  )

  sections.push(
    [
      'OFFERINGS (title | code | type | format | dates | plans | who can see it)',
      ...data.offerings.map((o) => {
        const plans = plansFor(o.id)
        const format = o.mode === 'online' ? 'online' : `onsite${o.place ? ` at ${clip(o.place, 40)}` : ''}`
        const dates = o.starts_on
          ? `${o.starts_on}${o.ends_on ? ` to ${o.ends_on}` : ''}${o.term ? ` (${o.term})` : ''}`
          : o.term || '-'
        const head = [
          o.title,
          o.offering_code || '-',
          CATEGORY_META[categoryFor(o)]?.label || o.kind,
          format,
          dates,
          plans.length ? plans.map((p) => `${p.name} ${formatPlanPrice(p.price)}`).join(', ') : 'no plan attached',
          o.visibility ?? 'public',
        ].join(' | ')
        return o.description ? `${head}\n  ${clip(o.description, 160)}` : head
      }),
      data.offerings.length ? null : '(none yet)',
    ]
      .filter(Boolean)
      .join('\n'),
  )

  if (data.binned?.length) {
    sections.push(['BIN (deleted, can still be brought back)', ...data.binned.slice(0, 30).map((b) => `${b.title} | ${b.detail}`)].join('\n'))
  }

  sections.push(
    [
      'PLANS (name | price | used by)',
      ...data.plans.map((p) => {
        const used = data.planLinks
          .filter((l) => l.plan_id === p.id)
          .map((l) => offeringById.get(l.offering_id)?.title)
          .filter(Boolean)
        return `${p.name} | ${formatPlanPrice(p.price)} | ${used.length ? used.join(', ') : 'not attached'}`
      }),
      data.plans.length ? null : '(none yet)',
    ]
      .filter(Boolean)
      .join('\n'),
  )

  const overdue = board.rows.filter((r) => r.overdue)
  const overdueByClient = new Map<string, string[]>()
  for (const r of overdue) {
    const list = overdueByClient.get(r.clientName) || []
    list.push(`${clip(r.taskTitle, 50)}${r.dueAt ? ` (was due ${day(r.dueAt)})` : ''}`)
    overdueByClient.set(r.clientName, list)
  }
  sections.push(
    [
      `OVERDUE: ${overdue.length} open assignments past their due date. Only these are overdue.`,
      ...[...overdueByClient].map(([name, items]) => `${name}: ${items.join('; ')}`),
      overdue.length ? null : '(nobody is overdue)',
    ]
      .filter(Boolean)
      .join('\n'),
  )

  const rowsByTask = new Map<string, typeof board.rows>()
  for (const r of board.rows) rowsByTask.set(r.taskId, [...(rowsByTask.get(r.taskId) || []), r])
  const tasks = [...data.tasks]
    .filter((t) => t.status !== 'cancelled')
    .sort((a, b) => (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0) || b.created_at.localeCompare(a.created_at))
  sections.push(
    [
      'TASKS (title | subject | priority | due | status | done/assigned | still waiting on)',
      ...tasks.slice(0, MAX_TASKS).map((t) => {
        const rows = rowsByTask.get(t.id) || []
        const waiting = rows.filter((r) => r.status === 'pending' || r.status === 'in_progress').map((r) => r.clientName)
        return [
          clip(t.title, 60),
          (t.topic_id && topicById.get(t.topic_id)?.title) || '-',
          t.priority,
          day(t.due_at) || '-',
          t.status,
          `${rows.filter((r) => r.status === 'completed').length}/${rows.length}`,
          waiting.length ? `${waiting.slice(0, 6).join(', ')}${waiting.length > 6 ? ` +${waiting.length - 6}` : ''}` : '-',
        ].join(' | ')
      }),
      tasks.length > MAX_TASKS ? `…and ${tasks.length - MAX_TASKS} older tasks not listed` : null,
      tasks.length ? null : '(none yet)',
    ]
      .filter(Boolean)
      .join('\n'),
  )

  sections.push(
    [
      `CALENDAR: ${upcoming.length} upcoming, ${past30.length} in the last 30 days (date | event | type | where)`,
      ...upcoming
        .slice(0, MAX_EVENTS)
        .map((e) =>
          [
            when(e.start, e.allDay),
            e.title,
            CATEGORY_META[e.category].label,
            e.online ? 'online' : e.place ? clip(e.place, 40) : '-',
          ].join(' | '),
        ),
      upcoming.length > MAX_EVENTS ? `…and ${upcoming.length - MAX_EVENTS} later events not listed` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  )

  sections.push(
    [
      `REFERRAL CODES (code | label | active | ${people.plural} joined with it)`,
      ...data.codes.map(
        (c) =>
          `${c.code} | ${c.label || '-'} | ${c.active ? 'active' : 'off'} | ${data.clients.filter((x) => x.tags[0]?.toLowerCase() === c.code.toLowerCase()).length}`,
      ),
      data.codes.length ? null : '(none yet)',
    ]
      .filter(Boolean)
      .join('\n'),
  )

  const text = sections.join('\n\n')
  return text.length > limit ? `${text.slice(0, limit)}\n…(data truncated)` : text
}
