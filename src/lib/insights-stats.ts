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

export const donePercent = (done: number, total: number) => `${total ? Math.round((done / total) * 100) : 0}%`

export const STATUS_META: Record<StatusGroup, { label: string; color: string }> = {
  active: { label: 'Active', color: '#10b981' },
  invited: { label: 'Invited / pending', color: '#f59e0b' },
  inactive: { label: 'Inactive', color: '#f43f5e' },
}

type Joined = Pick<InsightsClient, 'status' | 'createdAt'>

function rangeStart(range: InsightsRange, now: Date, clients: Joined[]) {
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

export function joinSeries(clients: Joined[], range: InsightsRange, now = new Date()) {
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
