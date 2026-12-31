import { categoryFor } from '~/lib/calendar-events'
import { describeCounts } from '~/lib/campaign-progress'
import { bookingStatus, type Booking } from '~/lib/desk'
import type { FrontdeskFeatures } from '~/lib/frontdesk-features'
import { isShared } from '~/lib/offering-format'
import { ideaPlanName, type PriceFor } from '~/lib/offering-idea'
import type { InsightsCatalog } from '~/lib/insights-stats'
import { remindersOn, visitPlace, type IntakeForm, type PracticeSettings, type SessionNote } from '~/lib/practice'
import { isAssignmentOverdue } from '~/lib/task-progress'
import type { CampaignSummary } from '~/server/campaigns'
import type { OwnerClient, OwnerPlan, OwnerPlanPrice, OwnerTask, OwnerTaskAssignment } from '~/lib/types'

/** The rules behind the Today board: which jobs there are, and what is prepared for each. */

const DAY = 86_400_000

/** A visit this close with no reminder sent is a job. */
const VISIT_HOURS = 48
/** An invite from this morning does not need chasing. */
const INVITE_AFTER_DAYS = 2
export const QUIET_AFTER_DAYS = 30
/** One press never writes to more people than this. The rest come up next time. */
export const MAX_PEOPLE = 25

export type NoteKind = 'invite' | 'overdue' | 'quiet'

/** How long a person stays off the board after an email, and how long “Not now” lasts. */
export const NOTE_REST_DAYS: Record<NoteKind, number> = { invite: 7, overdue: 3, quiet: 30 }
export const NOT_NOW_DAYS = 7

/** One person who should get an email, with what only they see in it. `greet` is null when we have no name. */
export type NotePerson = { id: string; name: string; greet: string | null; fields: Record<string, string> }

export type TodayRequest = { id: string; name: string; offering: string; startsAt: string | null; price: OwnerPlanPrice | null; place: string; hasEmail: boolean }
export type TodayVisit = { id: string; name: string; offering: string; startsAt: string; place: string }
/** An email that did not reach everybody: the mail server said no, or the window was closed. */
export type TodayStopped = { id: string; subject: string; progress: string; reason: string }
export type TodayUnpriced = { id: string; title: string; suggestion: PriceSuggestion | null }

export type TodayJob =
  | { kind: 'requests'; key: string; rows: TodayRequest[] }
  | { kind: 'visits'; key: string; rows: TodayVisit[] }
  | { kind: 'stopped'; key: string; rows: TodayStopped[] }
  | { kind: 'prices'; key: string; rows: TodayUnpriced[] }
  | { kind: NoteKind; key: string; people: NotePerson[]; /** Without an active code nobody can join. */ needsCode?: boolean }

/** Until when a thing stays off the board: `invite:<client id>`, `visits:<booking id>` and so on. */
export type TodayQuiet = Record<string, string>

export const quietKey = (kind: TodayJob['kind'], id: string) => `${kind}:${id}`

/** What a press on “Not now” hides. */
export const jobItems = (job: TodayJob) => ('people' in job ? job.people : job.rows).map((item) => quietKey(job.kind, item.id))

export function setQuiet(quiet: TodayQuiet | undefined, keys: string[], days: number, now = Date.now()): TodayQuiet {
  const until = new Date(now + days * DAY).toISOString()
  const stillOn = Object.entries(quiet ?? {}).filter(([, end]) => Date.parse(end) > now)
  return Object.fromEntries([...stillOn, ...keys.map((key) => [key, until] as const)])
}

export type TodayRecords = {
  clients: OwnerClient[]
  tasks: OwnerTask[]
  assignments: OwnerTaskAssignment[]
  bookings: Booking[]
  notes: SessionNote[]
  intake: IntakeForm[]
  quiet?: TodayQuiet
  /** The day in the owner's time zone. */
  day: (iso: string) => string
  now: number
}

const isOff = ({ quiet, now }: Pick<TodayRecords, 'quiet' | 'now'>, kind: TodayJob['kind'], id: string) =>
  Date.parse(quiet?.[quietKey(kind, id)] ?? '') > now

/** “Asha” for “Asha Menon”, and all of “Dr. Rao”. */
export function firstName(name: string) {
  const [first = ''] = name.trim().split(/\s+/)
  return /^(dr|mr|mrs|ms|prof|sri|smt)\.?$/i.test(first) || first.length < 2 || first.endsWith('.') ? name.trim() : first
}

function personOf(client: OwnerClient, fields: Record<string, string> = {}): NotePerson {
  const name = client.full_name?.trim()
  return { id: client.id, name: name || client.email.split('@')[0] || 'Client', greet: name ? firstName(name) : null, fields }
}

const STOPPED_FOR_DAYS = 14
/** Sooner than this another window may still be sending it. */
const STILL_SENDING_MS = 600_000

/** Emails that were started and are not finished. */
export function stoppedEmails(campaigns: CampaignSummary[], records: Pick<TodayRecords, 'quiet' | 'now'>): TodayStopped[] {
  return campaigns
    .filter((c) => {
      const age = records.now - Date.parse(c.startedAt)
      return c.state !== 'done' && age < STOPPED_FOR_DAYS * DAY && (c.state === 'paused' || age > STILL_SENDING_MS) && !isOff(records, 'stopped', c.id)
    })
    .map((c) => ({ id: c.id, subject: c.subject, progress: describeCounts(c.counts), reason: c.reason ?? '' }))
}

/** People the owner invited who never typed the code. Newest invite first. */
export function waitingInvites(records: TodayRecords, activeCodes: string[]): NotePerson[] {
  const codes = new Map(activeCodes.map((code) => [code.toUpperCase(), code]))
  return records.clients
    .filter((c) => c.status === 'invited' && Date.parse(c.created_at) < records.now - INVITE_AFTER_DAYS * DAY && !isOff(records, 'invite', c.id))
    // The code they were given, when it still works.
    .map((c) => personOf(c, { code: codes.get(c.tags[0]?.toUpperCase() ?? '') ?? activeCodes[0] ?? '' }))
}

/** People with work past its date. Most late first. */
export function peopleOverdue(records: TodayRecords): NotePerson[] {
  const { assignments, now, day } = records
  const tasks = new Map(records.tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled').map((t) => [t.id, t]))
  return records.clients
    .filter((c) => c.status === 'active' && !isOff(records, 'overdue', c.id))
    .map((client) => ({
      client,
      late: assignments
        .filter((a) => a.client_id === client.id && isAssignmentOverdue(tasks.get(a.task_id), a, now))
        .map((a) => tasks.get(a.task_id)!)
        .sort((a, b) => a.due_at!.localeCompare(b.due_at!)),
    }))
    .filter(({ late }) => late.length)
    .sort((a, b) => a.late[0]!.due_at!.localeCompare(b.late[0]!.due_at!))
    .map(({ client, late }) => personOf(client, { work: late.map((t) => `${t.title} (due ${day(t.due_at!)})`).join('\n') }))
}

/**
 * Active clients with no sign of life for a month and nothing coming up. Longest quiet first.
 * People who took their consent back are not here: they asked to be left alone.
 */
export function peopleQuiet(records: TodayRecords): { person: NotePerson; lastSeen: number }[] {
  const { now } = records
  const tasks = new Map(records.tasks.map((t) => [t.id, t]))
  const late = new Set(peopleOverdue({ ...records, quiet: {} }).map((p) => p.id))
  return records.clients.flatMap((client) => {
    if (client.status !== 'active' || late.has(client.id) || isOff(records, 'quiet', client.id)) return []
    const seen = [client.created_at]
    const due: string[] = []
    for (const b of records.bookings) {
      if (b.client_id !== client.id || bookingStatus(b) === 'declined') continue
      seen.push(b.created_at, b.starts_at ?? '')
    }
    for (const a of records.assignments) {
      const task = a.client_id === client.id ? tasks.get(a.task_id) : undefined
      if (!task) continue
      seen.push(task.created_at, a.completed_at ?? '')
      if (a.status === 'pending' || a.status === 'in_progress') due.push(task.due_at ?? '')
    }
    for (const n of records.notes) if (n.client_id === client.id) seen.push(n.created_at)
    for (const f of records.intake) if (f.client_id === client.id) seen.push(f.sent_at, f.submitted_at ?? '')
    const times = seen.map((iso) => Date.parse(iso)).filter((at) => !Number.isNaN(at))
    const lastSeen = Math.max(...times)
    if (lastSeen > now - QUIET_AFTER_DAYS * DAY || due.some((iso) => Date.parse(iso) > now)) return []
    return [{ person: personOf(client), lastSeen }]
  }).sort((a, b) => a.lastSeen - b.lastSeen)
}

/** Requests, visits and prices need nothing but the owner's own records. */
export function deskJobs(input: {
  catalog: InsightsCatalog
  bookings: Booking[]
  practice?: PracticeSettings | null
  quiet?: TodayQuiet
  features: Pick<FrontdeskFeatures, 'offerings'>
  now: number
}): { requests: TodayRequest[]; visits: TodayVisit[]; prices: TodayUnpriced[] } {
  const { catalog, bookings, now } = input
  if (!input.features.offerings) return { requests: [], visits: [], prices: [] }
  const byTime = (a: Booking, b: Booking) => (a.starts_at ?? '9').localeCompare(b.starts_at ?? '9')
  const placeOf = (b: Booking) => visitPlace(catalog.offerings.find((o) => o.id === b.offering_id), catalog.sessions.find((s) => s.id === b.session_id))
  const priced = new Set(catalog.planLinks.filter((l) => catalog.plans.some((p) => p.id === l.plan_id)).map((l) => l.offering_id))
  return {
    requests: bookings
      .filter((b) => bookingStatus(b) === 'requested')
      .sort(byTime)
      .map((b) => ({
        id: b.id,
        name: b.client_name,
        offering: b.offering_title,
        startsAt: b.starts_at,
        price: b.amount > 0 ? { amount: b.amount, currency: b.currency } : null,
        place: placeOf(b),
        hasEmail: Boolean(b.client_email),
      })),
    visits: !remindersOn(input.practice)
      ? []
      : bookings
          .filter((b) => {
            const at = Date.parse(b.starts_at ?? '')
            const soon = at > now && at < now + VISIT_HOURS * 3_600_000
            return soon && bookingStatus(b) === 'confirmed' && !b.reminder_sent_at && b.client_email && !isOff(input, 'visits', b.id)
          })
          .sort(byTime)
          .map((b) => ({
            id: b.id,
            name: b.client_name,
            offering: b.offering_title,
            startsAt: b.starts_at!,
            place: placeOf(b),
          })),
    prices: catalog.offerings
      .filter((o) => !priced.has(o.id) && !isOff(input, 'prices', o.id))
      // What visitors can already see comes first.
      .sort((a, b) => Number(isShared(b)) - Number(isShared(a)))
      .map((o) => ({ id: o.id, title: o.title, suggestion: suggestPrice(o.id, catalog) })),
  }
}

export type PriceSuggestion = {
  price: OwnerPlanPrice
  /** The offering this price comes from. */
  like: string
  /** A plan that several offerings share already. Otherwise a new one with the same price is made. */
  planId: string | null
  newPlan: { name: string; price: OwnerPlanPrice } | null
}

/** What the owner's most recent offering of the same kind costs. Nothing is made up. */
export function suggestPrice(offeringId: string, catalog: InsightsCatalog): PriceSuggestion | null {
  const offering = catalog.offerings.find((o) => o.id === offeringId)!
  const plansOf = (id: string) =>
    catalog.planLinks.flatMap((l) => (l.offering_id === id ? catalog.plans.filter((p) => p.id === l.plan_id) : []))
  const alike = catalog.offerings
    .filter((o) => o.id !== offeringId && categoryFor(o) === categoryFor(offering) && plansOf(o.id).length)
    // A price for a whole course says nothing about a monthly class.
    .filter((o) => !o.term || !offering.term || o.term === offering.term)
    .sort((a, b) => Number(b.term === offering.term) - Number(a.term === offering.term) || b.updated_at.localeCompare(a.updated_at))[0]
  if (!alike) return null
  const plan: OwnerPlan = plansOf(alike.id)[0]!
  const shared = catalog.planLinks.filter((l) => l.plan_id === plan.id).length > 1
  const priceFor: PriceFor = offering.term === 'monthly' ? 'month' : categoryFor(offering) === 'one_to_one' ? 'session' : 'whole'
  return {
    price: plan.price,
    like: alike.title,
    planId: shared ? plan.id : null,
    newPlan: shared ? null : { name: ideaPlanName({ title: offering.title, priceFor }), price: plan.price },
  }
}

/** “Imran, Nisha and Pooja”, or “Imran, Nisha and 4 others”. Full names only where first names clash. */
export function nameList(names: string[]) {
  const first = names.map(firstName)
  const short = first.map((name, i) => (first.indexOf(name) === first.lastIndexOf(name) ? name : names[i]!))
  const shown = short.length > 3 ? [...short.slice(0, 2), `${short.length - 2} others`] : short
  return shown.length < 2 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}

/** The email that is ready for each kind. The owner can change the words before it goes. */
export function readyNote(kind: NoteKind, brand: string): { subject: string; message: string } {
  if (kind === 'invite') {
    return {
      subject: `Your invite from ${brand} is still open`,
      message: 'Your invite to join me on NotioX is still open. It takes about a minute, and then we can work together there.',
    }
  }
  if (kind === 'overdue') {
    return {
      subject: `A small reminder from ${brand}`,
      message: 'Just a gentle reminder about the work below. Even ten minutes on it counts.\n\nIf you are stuck or need more time, reply to this email and we will sort it out.',
    }
  }
  return {
    subject: 'How are things going?',
    message: 'It has been a little while, so I wanted to check in. How are things going?\n\nIf you would like to pick up again, or if something has changed, just reply to this email.',
  }
}

/** The part under the message that the app fills in for each person: how to join, or what is late. */
export function noteFacts(kind: NoteKind, fields: Record<string, string>, clientUrl: string): string[] {
  if (kind === 'invite') {
    return [
      `1. Sign in at ${clientUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')} with this email address.`,
      '2. Open “You” and find “Refer owner / teacher / doctor”.',
      `3. Type the code ${fields.code} and press Save.`,
    ]
  }
  return kind === 'overdue' ? fields.work!.split('\n') : []
}

type Week = { start: Date; label: string; total: number }

/** At most half as full as the fullest week. */
export function quietWeeks(weeks: Pick<Week, 'total'>[]) {
  const max = Math.max(0, ...weeks.map((w) => w.total))
  return weeks.map((w) => w.total <= max / 2)
}

/** The chart's title: what the next weeks look like, in one line. */
export function weekStory(weeks: Week[]) {
  const total = weeks.reduce((sum, w) => sum + w.total, 0)
  const span = `the next ${weeks.length} weeks`
  if (!total) return `Nothing is planned in ${span}`
  if (total <= 3) return total === 1 ? `Only 1 date is planned in ${span}` : `Only ${total} dates are planned in ${span}`
  const quiet = quietWeeks(weeks)
  const count = quiet.filter(Boolean).length
  const first = quiet.indexOf(true)
  const last = quiet.lastIndexOf(true)
  if (!count) {
    const top = Math.max(...weeks.map((w) => w.total))
    const even = top - Math.min(...weeks.map((w) => w.total)) <= 1
    return even ? `${span[0]!.toUpperCase()}${span.slice(1)} are steady` : `The week of ${weeks.find((w) => w.total === top)!.label} is the busiest`
  }
  if (last === weeks.length - 1 && last - first + 1 === count) {
    const after = weeks.slice(first).every((w) => !w.total) ? 'then nothing is planned' : 'then it thins out'
    return first === 1 ? `This week is busy, ${after} from ${weeks[1]!.label}` : `The next ${first} weeks are steady, ${after} from ${weeks[first]!.label}`
  }
  if (!first && last - first + 1 === count) return `It is quiet now, then it picks up from ${weeks[count]!.label}`
  if (count === 1) return `Steady, with one quiet week from ${weeks[first]!.label}`
  return `${count} of ${span} are quiet`
}
