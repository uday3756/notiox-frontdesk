import { formatPlanPrice } from '~/lib/offering-format'
import type {
  OfferingKind,
  OwnerOffering,
  OwnerOfferingPlanLink,
  OwnerOfferingSession,
  OwnerPlan,
} from '~/lib/types'

export type CalendarEventKind = 'session' | 'single' | 'span' | 'start'

export type CalendarCategory = 'class' | 'one_to_one' | 'program' | 'workshop' | 'google'

export interface CalendarEvent {
  id: string
  kind: CalendarEventKind
  category: CalendarCategory
  title: string
  subtitle: string | null
  start: Date
  /** Exclusive for all-day events (midnight after the last day). */
  end: Date
  allDay: boolean
  imageUrl: string | null
  offeringId: string | null
  plans: { name: string; price: string }[]
  place: string | null
  online: boolean
}

export const CATEGORY_META: Record<CalendarCategory, { label: string; color: string; soft: string }> = {
  class: { label: 'Classes', color: '#0d9488', soft: '#ccfbf1' },
  one_to_one: { label: '1:1 sessions', color: '#7c3aed', soft: '#ede9fe' },
  program: { label: 'Programs', color: '#ea580c', soft: '#ffedd5' },
  workshop: { label: 'Workshops & meetings', color: '#db2777', soft: '#fce7f3' },
  google: { label: 'Google Calendar', color: '#2563eb', soft: '#dbeafe' },
}

export function categoryFor(offering: Pick<OwnerOffering, 'kind' | 'is_one_to_one'>): CalendarCategory {
  if (offering.is_one_to_one || offering.kind === 'session') return 'one_to_one'
  const byKind: Record<OfferingKind, CalendarCategory> = {
    class: 'class',
    session: 'one_to_one',
    meeting: 'workshop',
    program: 'program',
    other: 'class',
  }
  return byKind[offering.kind]
}

/** YYYY-MM-DD → local midnight. Offering dates carry no time zone. */
export function parseLocalDate(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

export function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function addDays(d: Date, n: number) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes())
}

export function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  )
}

/** Monday-start week. */
export function startOfWeek(d: Date) {
  const day = startOfDay(d)
  const offset = (day.getDay() + 6) % 7
  return addDays(day, -offset)
}

export function dayKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function buildCalendarEvents(input: {
  offerings: OwnerOffering[]
  sessions: OwnerOfferingSession[]
  plans: OwnerPlan[]
  planLinks: OwnerOfferingPlanLink[]
  googleEvents?: { id: string; summary: string; start: string | null; end?: string | null }[]
}): CalendarEvent[] {
  const planById = new Map(input.plans.map((p) => [p.id, p]))
  const plansFor = (offeringId: string) =>
    input.planLinks
      .filter((l) => l.offering_id === offeringId)
      .map((l) => planById.get(l.plan_id))
      .filter((p): p is OwnerPlan => Boolean(p))
      .map((p) => ({ name: p.name, price: formatPlanPrice(p.price) }))

  const events: CalendarEvent[] = []
  const offeringById = new Map(input.offerings.map((o) => [o.id, o]))

  for (const s of input.sessions) {
    const offering = offeringById.get(s.offering_id)
    const start = new Date(s.starts_at)
    if (Number.isNaN(start.getTime())) continue
    const parsedEnd = s.ends_at ? new Date(s.ends_at) : null
    const end =
      parsedEnd && !Number.isNaN(parsedEnd.getTime()) && parsedEnd > start
        ? parsedEnd
        : new Date(start.getTime() + 60 * 60000)
    events.push({
      id: `session:${s.id}`,
      kind: 'session',
      category: offering ? categoryFor(offering) : 'class',
      title: offering?.title || s.title,
      subtitle: offering && s.title !== offering.title ? s.title : null,
      start,
      end,
      allDay: false,
      imageUrl: offering?.image_url || null,
      offeringId: s.offering_id,
      plans: plansFor(s.offering_id),
      place: s.location || offering?.place || null,
      online: Boolean(s.meeting_url || offering?.mode === 'online'),
    })
  }

  for (const o of input.offerings) {
    const startDay = o.starts_on ? parseLocalDate(o.starts_on) : null
    if (!startDay) continue
    const endDay = o.ends_on ? parseLocalDate(o.ends_on) : null
    const base = {
      category: categoryFor(o),
      title: o.title,
      imageUrl: o.image_url,
      offeringId: o.id,
      plans: plansFor(o.id),
      place: o.place,
      online: o.mode === 'online',
      allDay: true,
    }
    if (endDay && endDay > startDay) {
      events.push({
        ...base,
        id: `span:${o.id}`,
        kind: 'span',
        subtitle: o.term === 'fixed' ? 'Fixed-term program' : 'Runs these dates',
        start: startDay,
        end: addDays(endDay, 1),
      })
    } else if (endDay) {
      events.push({
        ...base,
        id: `single:${o.id}`,
        kind: 'single',
        subtitle: 'One-day event',
        start: startDay,
        end: addDays(startDay, 1),
      })
    } else {
      events.push({
        ...base,
        id: `start:${o.id}`,
        kind: 'start',
        subtitle: o.term === 'monthly' ? 'Starts · monthly plan' : 'Starts',
        start: startDay,
        end: addDays(startDay, 1),
      })
    }
  }

  for (const g of input.googleEvents || []) {
    if (!g.start) continue
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(g.start)
    const start = dateOnly ? parseLocalDate(g.start) : new Date(g.start)
    if (!start || Number.isNaN(start.getTime())) continue
    const rawEnd = g.end ? (dateOnly ? parseLocalDate(g.end) : new Date(g.end)) : null
    const end =
      rawEnd && rawEnd > start ? rawEnd : dateOnly ? addDays(start, 1) : new Date(start.getTime() + 3600000)
    events.push({
      id: `google:${g.id}`,
      kind: dateOnly ? 'single' : 'session',
      category: 'google',
      title: g.summary,
      subtitle: 'Google Calendar',
      start,
      end,
      allDay: dateOnly,
      imageUrl: null,
      offeringId: null,
      plans: [],
      place: null,
      online: false,
    })
  }

  return events.sort((a, b) => a.start.getTime() - b.start.getTime())
}

/** Events touching [from, to). */
export function eventsInRange(events: CalendarEvent[], from: Date, to: Date) {
  return events.filter((e) => e.start < to && e.end > from)
}

export function eventsOnDay(events: CalendarEvent[], day: Date) {
  const from = startOfDay(day)
  return eventsInRange(events, from, addDays(from, 1))
}
