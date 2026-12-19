import {
  addDays,
  buildCalendarEvents,
  categoryFor,
  CATEGORY_META,
  eventsInRange,
  startOfDay,
  startOfWeek,
  type CalendarCategory,
  type CalendarEvent,
} from '~/lib/calendar-events'
import { formatPlanPrice } from '~/lib/offering-format'
import type {
  ClientStatus,
  OwnerOffering,
  OwnerOfferingPlanLink,
  OwnerOfferingSession,
  OwnerPlan,
} from '~/lib/types'

export type InsightsRange = '30d' | '90d' | '12m' | 'all'

export const RANGE_LABELS: Record<InsightsRange, string> = {
  '30d': '30 days',
  '90d': '90 days',
  '12m': '12 months',
  all: 'All time',
}

export interface InsightsClient {
  id: string
  name: string
  email: string
  status: ClientStatus
  createdAt: string
  code: string | null
}

export interface InsightsCatalog {
  offerings: OwnerOffering[]
  sessions: OwnerOfferingSession[]
  plans: OwnerPlan[]
  planLinks: OwnerOfferingPlanLink[]
}

export type StatusGroup = 'active' | 'invited' | 'inactive'

export function statusGroup(s: ClientStatus): StatusGroup {
  if (s === 'active') return 'active'
  if (s === 'invited') return 'invited'
  return 'inactive'
}

export const STATUS_META: Record<StatusGroup, { label: string; color: string }> = {
  active: { label: 'Active', color: '#10b981' },
  invited: { label: 'Invited / pending', color: '#f59e0b' },
  inactive: { label: 'Inactive', color: '#f43f5e' },
}

function rangeStart(range: InsightsRange, now: Date, clients: InsightsClient[]) {
  if (range === '30d') return addDays(startOfDay(now), -29)
  if (range === '90d') return addDays(startOfDay(now), -89)
  if (range === '12m') return new Date(now.getFullYear(), now.getMonth() - 11, 1)
  const first = clients.reduce<Date | null>((min, c) => {
    const d = new Date(c.createdAt)
    return !min || d < min ? d : min
  }, null)
  return first ? startOfDay(first) : addDays(startOfDay(now), -89)
}

export interface JoinBucket {
  key: string
  label: string
  start: Date
  end: Date
  active: number
  invited: number
  inactive: number
  total: number
}

export function joinSeries(clients: InsightsClient[], range: InsightsRange, now = new Date()) {
  const from = rangeStart(range, now, clients)
  const spanDays = Math.max(1, Math.round((now.getTime() - from.getTime()) / 86400000))
  const unit: 'day' | 'week' | 'month' = spanDays <= 31 ? 'day' : spanDays <= 120 ? 'week' : 'month'
  const buckets: JoinBucket[] = []
  let cursor = unit === 'week' ? startOfWeek(from) : unit === 'month' ? new Date(from.getFullYear(), from.getMonth(), 1) : from
  while (cursor <= now) {
    const end =
      unit === 'day' ? addDays(cursor, 1) : unit === 'week' ? addDays(cursor, 7) : new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
    const label =
      unit === 'month'
        ? cursor.toLocaleDateString([], { month: 'short', year: '2-digit' })
        : cursor.toLocaleDateString([], { month: 'short', day: 'numeric' })
    buckets.push({ key: cursor.toISOString(), label, start: cursor, end, active: 0, invited: 0, inactive: 0, total: 0 })
    cursor = end
  }
  for (const c of clients) {
    const d = new Date(c.createdAt)
    const b = buckets.find((x) => d >= x.start && d < x.end)
    if (!b) continue
    b[statusGroup(c.status)]++
    b.total++
  }
  const inRange = clients.filter((c) => new Date(c.createdAt) >= from)
  const prevFrom = new Date(from.getTime() - (now.getTime() - from.getTime()))
  const prev = clients.filter((c) => {
    const d = new Date(c.createdAt)
    return d >= prevFrom && d < from
  })
  return { buckets, unit, from, joined: inRange.length, previous: prev.length }
}

export interface ScheduleWeek {
  start: Date
  label: string
  total: number
  byCategory: Partial<Record<CalendarCategory, number>>
  events: CalendarEvent[]
}

export function scheduleLoad(catalog: InsightsCatalog, weeks = 8, now = new Date()) {
  const events = buildCalendarEvents(catalog)
  const first = startOfWeek(now)
  const rows: ScheduleWeek[] = []
  for (let i = 0; i < weeks; i++) {
    const start = addDays(first, i * 7)
    const list = eventsInRange(events, start, addDays(start, 7))
    const byCategory: ScheduleWeek['byCategory'] = {}
    for (const e of list) byCategory[e.category] = (byCategory[e.category] || 0) + 1
    rows.push({
      start,
      label: start.toLocaleDateString([], { month: 'short', day: 'numeric' }),
      total: list.length,
      byCategory,
      events: list,
    })
  }
  const upcoming = events.filter((e) => e.end > now)
  return { weeks: rows, upcoming, next: upcoming[0] || null, all: events }
}

export function catalogMix(catalog: InsightsCatalog) {
  const byCategory: Partial<Record<CalendarCategory, number>> = {}
  for (const o of catalog.offerings) {
    const c = categoryFor(o)
    byCategory[c] = (byCategory[c] || 0) + 1
  }
  const linked = new Set(catalog.planLinks.map((l) => l.offering_id))
  const prices = catalog.plans.map((p) => p.price.amount)
  const currency = catalog.plans[0]?.price.currency || 'INR'
  const planUse = catalog.plans
    .map((p) => ({
      plan: p,
      label: formatPlanPrice(p.price),
      offerings: catalog.planLinks.filter((l) => l.plan_id === p.id).length,
    }))
    .sort((a, b) => b.offerings - a.offerings || a.plan.price.amount - b.plan.price.amount)
  return {
    byCategory,
    offeringCount: catalog.offerings.length,
    planCount: catalog.plans.length,
    withoutPlans: catalog.offerings.filter((o) => !linked.has(o.id)),
    withoutDates: catalog.offerings.filter((o) => !o.starts_on),
    minPrice: prices.length ? formatPlanPrice({ amount: Math.min(...prices), currency }) : null,
    maxPrice: prices.length ? formatPlanPrice({ amount: Math.max(...prices), currency }) : null,
    planUse,
  }
}

/** Aggregates only — safe to send to a model (no names or emails). */
export function briefingFacts(input: {
  clients: InsightsClient[]
  codes: { code: string; active: boolean }[]
  catalog: InsightsCatalog
  tasks: { openTasks: number; completionRate: number; assigned: number; completed: number }
  premiumPurchases: number
  range: InsightsRange
  now?: Date
}) {
  const now = input.now || new Date()
  const series = joinSeries(input.clients, input.range, now)
  const status = { active: 0, invited: 0, inactive: 0 }
  for (const c of input.clients) status[statusGroup(c.status)]++
  const byCode: Record<string, number> = {}
  for (const c of input.clients) if (c.code) byCode[c.code] = (byCode[c.code] || 0) + 1
  const load = scheduleLoad(input.catalog, 8, now)
  const mix = catalogMix(input.catalog)
  const in30 = load.upcoming.filter((e) => e.start < addDays(now, 30))
  const busiest = [...load.weeks].sort((a, b) => b.total - a.total)[0]
  return {
    today: now.toISOString().slice(0, 10),
    range: RANGE_LABELS[input.range],
    clients: {
      total: input.clients.length,
      ...status,
      joinedInRange: series.joined,
      joinedPreviousRange: series.previous,
      byReferralCode: byCode,
    },
    codes: { total: input.codes.length, active: input.codes.filter((c) => c.active).length },
    tasks: input.tasks,
    premiumPurchases: input.premiumPurchases,
    catalog: {
      offerings: input.catalog.offerings.map((o) => ({
        title: o.title,
        type: CATEGORY_META[categoryFor(o)].label,
        startsOn: o.starts_on,
        endsOn: o.ends_on,
        term: o.term,
        plans: input.catalog.planLinks
          .filter((l) => l.offering_id === o.id)
          .map((l) => input.catalog.plans.find((p) => p.id === l.plan_id))
          .filter((p): p is OwnerPlan => Boolean(p))
          .map((p) => `${p.name} ${formatPlanPrice(p.price)}`),
      })),
      priceRange: mix.minPrice && mix.maxPrice ? `${mix.minPrice}–${mix.maxPrice}` : null,
      offeringsWithoutPlans: mix.withoutPlans.map((o) => o.title),
    },
    schedule: {
      eventsNext30Days: in30.length,
      nextEvent: load.next
        ? { title: load.next.title, date: load.next.start.toISOString().slice(0, 10) }
        : null,
      busiestWeek: busiest && busiest.total ? { weekOf: busiest.start.toISOString().slice(0, 10), events: busiest.total } : null,
    },
  }
}

export type BriefingFacts = ReturnType<typeof briefingFacts>

export interface InsightCard {
  title: string
  detail: string
  tone: 'good' | 'watch' | 'idea'
}

export interface Briefing {
  headline: string
  insights: InsightCard[]
  actions: string[]
}

/** Deterministic briefing used when no model is configured or the model call fails. */
export function ruleBriefing(f: BriefingFacts): Briefing {
  const insights: InsightCard[] = []
  const actions: string[] = []
  const c = f.clients
  if (c.total === 0) {
    insights.push({
      title: 'No clients linked yet',
      detail: 'Your roster fills as people join with your referral code on NotioX.',
      tone: 'watch',
    })
    actions.push('Share your referral code in your next class and on your storefront.')
  } else {
    const delta = c.joinedInRange - c.joinedPreviousRange
    insights.push({
      title: `${c.joinedInRange} joined in the last ${f.range}`,
      detail:
        c.joinedPreviousRange === 0
          ? 'First sign-ups in this window — momentum is starting.'
          : `${delta >= 0 ? 'Up' : 'Down'} ${Math.abs(delta)} versus the previous ${f.range}.`,
      tone: delta >= 0 ? 'good' : 'watch',
    })
    const activePct = Math.round((c.active / c.total) * 100)
    insights.push({
      title: `${activePct}% of your roster is active`,
      detail: `${c.active} active, ${c.invited} still pending, ${c.inactive} inactive.`,
      tone: activePct >= 60 ? 'good' : 'watch',
    })
    if (c.invited > 0) actions.push(`Nudge the ${c.invited} pending invite${c.invited === 1 ? '' : 's'} with a short welcome email.`)
    if (c.inactive > 0) actions.push(`Win back ${c.inactive} inactive client${c.inactive === 1 ? '' : 's'} with a Focus Reset invite.`)
    const top = Object.entries(c.byReferralCode).sort((a, b) => b[1] - a[1])[0]
    if (top) {
      insights.push({
        title: `${top[0]} is your best code`,
        detail: `${top[1]} of ${c.total} clients joined with it.`,
        tone: 'good',
      })
    }
  }
  if (f.schedule.eventsNext30Days > 0) {
    insights.push({
      title: `${f.schedule.eventsNext30Days} things on the calendar in the next 30 days`,
      detail: f.schedule.nextEvent
        ? `Next up: ${f.schedule.nextEvent.title} on ${f.schedule.nextEvent.date}.`
        : 'Your schedule is filling up.',
      tone: 'idea',
    })
  } else if (f.schedule.nextEvent) {
    insights.push({
      title: 'Quiet month ahead',
      detail: `Nothing in the next 30 days; ${f.schedule.nextEvent.title} starts ${f.schedule.nextEvent.date}.`,
      tone: 'watch',
    })
    actions.push('Open early-bird spots for your next start date.')
  }
  if (f.catalog.offeringsWithoutPlans.length) {
    actions.push(`Attach a plan to ${f.catalog.offeringsWithoutPlans.slice(0, 2).join(' and ')} so it can be bought.`)
  }
  if (f.catalog.priceRange) {
    insights.push({
      title: `${f.catalog.offerings.length} offerings, ${f.catalog.priceRange}`,
      detail: 'A clear ladder from a first call to a full program.',
      tone: 'idea',
    })
  }
  if (f.tasks.assigned > 0) {
    insights.push({
      title: `${Math.round(f.tasks.completionRate * 100)}% task completion`,
      detail: `${f.tasks.completed}/${f.tasks.assigned} assignments done, ${f.tasks.openTasks} tasks open.`,
      tone: f.tasks.completionRate >= 0.6 ? 'good' : 'watch',
    })
  }
  if (!actions.length) actions.push('Post this week’s class times on your storefront.')
  const headline =
    c.total === 0
      ? `${f.catalog.offerings.length} offerings ready — time to bring in your first clients.`
      : `${c.total} clients, ${c.active} active, ${f.schedule.eventsNext30Days} sessions and starts in the next 30 days.`
  return { headline, insights: insights.slice(0, 4), actions: actions.slice(0, 3) }
}
