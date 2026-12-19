export type CalendarView = 'month' | 'week' | 'day'

export type CalendarEventSource = 'session' | 'google'

export interface CalendarEvent {
  id: string
  title: string
  subtitle?: string
  startsAt: Date
  endsAt: Date | null
  source: CalendarEventSource
  kind?: string
  offeringId?: string
}

export function startOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

export function endOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(23, 59, 59, 999)
  return x
}

export function addDays(d: Date, n: number) {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

export function startOfWeek(d: Date) {
  const x = startOfDay(d)
  const day = x.getDay() // 0 Sunday
  x.setDate(x.getDate() - day)
  return x
}

export function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

export function endOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999)
}

/** 6×7 grid covering the visible month (Sunday-first). */
export function monthCells(anchor: Date): Date[] {
  const first = startOfMonth(anchor)
  const gridStart = startOfWeek(first)
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
}

export function weekDays(anchor: Date): Date[] {
  const start = startOfWeek(anchor)
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

export function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export function isToday(d: Date) {
  return sameDay(d, new Date())
}

export function inSameMonth(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()
}

export function eventsOnDay(events: CalendarEvent[], day: Date) {
  const start = startOfDay(day).getTime()
  const end = endOfDay(day).getTime()
  return events
    .filter((e) => {
      const t = e.startsAt.getTime()
      return t >= start && t <= end
    })
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}

export function shiftAnchor(anchor: Date, view: CalendarView, dir: -1 | 1) {
  const next = new Date(anchor)
  if (view === 'month') next.setMonth(next.getMonth() + dir)
  else if (view === 'week') next.setDate(next.getDate() + 7 * dir)
  else next.setDate(next.getDate() + dir)
  return next
}

export function formatRangeLabel(anchor: Date, view: CalendarView) {
  if (view === 'day') {
    return anchor.toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    })
  }
  if (view === 'week') {
    const days = weekDays(anchor)
    const a = days[0]!
    const b = days[6]!
    const sameMonth = a.getMonth() === b.getMonth()
    const left = a.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    const right = b.toLocaleDateString(undefined, {
      month: sameMonth ? undefined : 'short',
      day: 'numeric',
      year: 'numeric',
    })
    return `${left} – ${right}`
  }
  return anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

export function formatTime(d: Date) {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function kindLabel(kind?: string) {
  switch (kind) {
    case 'session':
      return '1:1'
    case 'class':
      return 'Class'
    case 'meeting':
      return 'Meeting'
    case 'program':
      return 'Program'
    default:
      return kind || 'Session'
  }
}
