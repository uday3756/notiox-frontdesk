import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
  addDays,
  CATEGORY_META,
  dayKey,
  eventsInRange,
  eventsOnDay,
  sameDay,
  startOfDay,
  startOfWeek,
  type CalendarCategory,
  type CalendarEvent,
} from '~/lib/calendar-events'

export type CalendarView = 'month' | 'week' | 'day'

const HOUR_PX = 52
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function timeLabel(d: Date) {
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function rangeFor(view: CalendarView, cursor: Date) {
  if (view === 'day') {
    const from = startOfDay(cursor)
    return { from, to: addDays(from, 1) }
  }
  if (view === 'week') {
    const from = startOfWeek(cursor)
    return { from, to: addDays(from, 7) }
  }
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
  const from = startOfWeek(first)
  const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0)
  const to = addDays(startOfWeek(last), 7)
  return { from, to }
}

function titleFor(view: CalendarView, cursor: Date) {
  if (view === 'month') return cursor.toLocaleDateString([], { month: 'long', year: 'numeric' })
  if (view === 'day')
    return cursor.toLocaleDateString([], {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    })
  const from = startOfWeek(cursor)
  const to = addDays(from, 6)
  const sameMonth = from.getMonth() === to.getMonth()
  const left = from.toLocaleDateString([], { month: 'short', day: 'numeric' })
  const right = to.toLocaleDateString([], sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })
  return `${left} – ${right}, ${to.getFullYear()}`
}

function shift(view: CalendarView, cursor: Date, dir: 1 | -1) {
  if (view === 'day') return addDays(cursor, dir)
  if (view === 'week') return addDays(cursor, 7 * dir)
  return new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1)
}

function initialCursor(events: CalendarEvent[]) {
  const today = startOfDay(new Date())
  const { from, to } = rangeFor('month', today)
  if (eventsInRange(events, from, to).length) return today
  const next = events.find((e) => e.end > today)
  return next ? startOfDay(next.start) : today
}

function Thumb({ event, size }: { event: CalendarEvent; size: number }) {
  const meta = CATEGORY_META[event.category]
  const style: CSSProperties = { width: size, height: size, flex: `0 0 ${size}px` }
  if (event.imageUrl) {
    return <img className="nx-cal-thumb" src={event.imageUrl} alt="" loading="lazy" style={style} />
  }
  return (
    <span className="nx-cal-thumb nx-cal-thumb-empty" style={{ ...style, background: meta.color }} aria-hidden>
      {event.title.slice(0, 1).toUpperCase()}
    </span>
  )
}

function eventStyle(event: CalendarEvent): CSSProperties {
  const meta = CATEGORY_META[event.category]
  return { '--cal-color': meta.color, '--cal-soft': meta.soft } as CSSProperties
}

/** All-day / month-cell chip. Multi-day spans show the image + title on their first visible day only. */
function EventChip({
  event,
  day,
  onOpen,
}: {
  event: CalendarEvent
  day: Date
  onOpen: (e: CalendarEvent) => void
}) {
  const isFirst = sameDay(event.start, day) || day.getDay() === 1
  const continuing = event.kind === 'span' && !isFirst
  return (
    <button
      type="button"
      className={`nx-cal-chip${continuing ? ' nx-cal-chip-cont' : ''}`}
      style={eventStyle(event)}
      onClick={(ev) => {
        ev.stopPropagation()
        onOpen(event)
      }}
      title={event.title}
      aria-label={event.title}
    >
      {continuing ? (
        <span className="nx-cal-chip-cont-label">{event.title}</span>
      ) : (
        <>
          <Thumb event={event} size={20} />
          <span className="nx-cal-chip-title">
            {!event.allDay ? <em>{timeLabel(event.start)}</em> : null}
            {event.title}
          </span>
        </>
      )}
    </button>
  )
}

function MonthView({
  cursor,
  events,
  onOpen,
  onDay,
}: {
  cursor: Date
  events: CalendarEvent[]
  onOpen: (e: CalendarEvent) => void
  onDay: (d: Date) => void
}) {
  const { from, to } = rangeFor('month', cursor)
  const days: Date[] = []
  for (let d = from; d < to; d = addDays(d, 1)) days.push(d)
  const today = new Date()
  return (
    <div className="nx-cal-month">
      {WEEKDAYS.map((w) => (
        <div key={w} className="nx-cal-month-head">
          {w}
        </div>
      ))}
      {days.map((day) => {
        const list = eventsOnDay(events, day).sort(
          (a, b) => Number(b.kind === 'span') - Number(a.kind === 'span') || a.start.getTime() - b.start.getTime(),
        )
        const shown = list.slice(0, 3)
        const outside = day.getMonth() !== cursor.getMonth()
        return (
          <div
            key={dayKey(day)}
            className={`nx-cal-cell${outside ? ' nx-cal-cell-out' : ''}${sameDay(day, today) ? ' nx-cal-cell-today' : ''}`}
          >
            <button type="button" className="nx-cal-daynum" onClick={() => onDay(day)}>
              {day.getDate()}
            </button>
            <div className="nx-cal-cell-events">
              {shown.map((e) => (
                <EventChip key={e.id} event={e} day={day} onOpen={onOpen} />
              ))}
              {list.length > shown.length ? (
                <button type="button" className="nx-cal-more" onClick={() => onDay(day)}>
                  +{list.length - shown.length} more
                </button>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Greedy lane assignment so overlapping timed events sit side by side. */
function layoutTimed(list: CalendarEvent[]) {
  const sorted = [...list].sort((a, b) => a.start.getTime() - b.start.getTime())
  const placed: { event: CalendarEvent; lane: number; lanes: number }[] = []
  let cluster: typeof placed = []
  let clusterEnd = 0
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1))
    for (const c of cluster) c.lanes = lanes
    placed.push(...cluster)
    cluster = []
  }
  for (const event of sorted) {
    if (cluster.length && event.start.getTime() >= clusterEnd) flush()
    const used = new Set(
      cluster.filter((c) => c.event.end.getTime() > event.start.getTime()).map((c) => c.lane),
    )
    let lane = 0
    while (used.has(lane)) lane++
    cluster.push({ event, lane, lanes: 1 })
    clusterEnd = Math.max(clusterEnd, event.end.getTime())
  }
  if (cluster.length) flush()
  return placed
}

function TimeGrid({
  days,
  events,
  onOpen,
  onDay,
  large,
}: {
  days: Date[]
  events: CalendarEvent[]
  onOpen: (e: CalendarEvent) => void
  onDay: (d: Date) => void
  large?: boolean
}) {
  const today = new Date()
  const timed = events.filter((e) => !e.allDay)
  let startHour = 7
  let endHour = 21
  for (const e of timed) {
    startHour = Math.min(startHour, e.start.getHours())
    endHour = Math.max(endHour, Math.min(24, e.end.getHours() + (e.end.getMinutes() ? 1 : 0)))
  }
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i)
  const cols = { gridTemplateColumns: `3.4rem repeat(${days.length}, minmax(0, 1fr))` }

  return (
    <div className={`nx-cal-tg${large ? ' nx-cal-tg-day' : ''}`}>
      <div className="nx-cal-tg-head" style={cols}>
        <div />
        {days.map((d) => (
          <button
            key={dayKey(d)}
            type="button"
            className={`nx-cal-tg-dayhead${sameDay(d, today) ? ' nx-cal-tg-today' : ''}`}
            onClick={() => onDay(d)}
          >
            <span>{d.toLocaleDateString([], { weekday: 'short' })}</span>
            <strong>{d.getDate()}</strong>
          </button>
        ))}
      </div>
      <div className="nx-cal-tg-allday" style={cols}>
        <div className="nx-cal-tg-label">All day</div>
        {days.map((d) => {
          const list = eventsOnDay(events, d).filter((e) => e.allDay)
          return (
            <div key={dayKey(d)} className="nx-cal-tg-allday-cell">
              {large
                ? list.map((e) => <DayCard key={e.id} event={e} onOpen={onOpen} />)
                : list.map((e) => <EventChip key={e.id} event={e} day={d} onOpen={onOpen} />)}
            </div>
          )
        })}
      </div>
      <div className="nx-cal-tg-body" style={cols}>
        <div className="nx-cal-tg-hours">
          {hours.map((h) => (
            <div key={h} className="nx-cal-tg-hour" style={{ height: HOUR_PX }}>
              {new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })}
            </div>
          ))}
        </div>
        {days.map((d) => {
          const dayStart = startOfDay(d)
          const list = layoutTimed(eventsOnDay(timed, d))
          return (
            <div
              key={dayKey(d)}
              className="nx-cal-tg-col"
              style={{ height: hours.length * HOUR_PX }}
            >
              {hours.map((h) => (
                <div key={h} className="nx-cal-tg-line" style={{ top: (h - startHour) * HOUR_PX }} />
              ))}
              {list.map(({ event, lane, lanes }) => {
                const s = Math.max(event.start.getTime(), dayStart.getTime())
                const e = Math.min(event.end.getTime(), addDays(dayStart, 1).getTime())
                const top = ((s - dayStart.getTime()) / 3600000 - startHour) * HOUR_PX
                const height = Math.max(28, ((e - s) / 3600000) * HOUR_PX - 3)
                return (
                  <button
                    key={event.id}
                    type="button"
                    className="nx-cal-block"
                    style={{
                      ...eventStyle(event),
                      top,
                      height,
                      left: `calc(${(lane / lanes) * 100}% + 2px)`,
                      width: `calc(${100 / lanes}% - 4px)`,
                    }}
                    onClick={() => onOpen(event)}
                    title={event.title}
                  >
                    <Thumb event={event} size={large ? 40 : 26} />
                    <span className="nx-cal-block-text">
                      <strong>{event.title}</strong>
                      <em>
                        {timeLabel(event.start)} – {timeLabel(event.end)}
                      </em>
                      {large && (event.subtitle || event.place) ? (
                        <span>{[event.subtitle, event.place].filter(Boolean).join(' · ')}</span>
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function DayCard({ event, onOpen }: { event: CalendarEvent; onOpen: (e: CalendarEvent) => void }) {
  return (
    <button type="button" className="nx-cal-daycard" style={eventStyle(event)} onClick={() => onOpen(event)}>
      <Thumb event={event} size={44} />
      <span className="nx-cal-daycard-text">
        <strong>{event.title}</strong>
        <em>
          {CATEGORY_META[event.category].label}
          {event.subtitle ? ` · ${event.subtitle}` : ''}
          {event.kind === 'span' ? ` · until ${addDays(event.end, -1).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ''}
        </em>
      </span>
      {event.plans[0] ? <span className="nx-cal-price">{event.plans[0].price}</span> : null}
    </button>
  )
}

function EventDetail({ event, onClose }: { event: CalendarEvent; onClose: () => void }) {
  const meta = CATEGORY_META[event.category]
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const lastDay = addDays(event.end, -1)
  const when = event.allDay
    ? event.kind === 'span'
      ? `${event.start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} – ${lastDay.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}`
      : event.start.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    : `${event.start.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })} · ${timeLabel(event.start)} – ${timeLabel(event.end)}`

  return (
    <div className="nx-cal-detail-backdrop" onClick={onClose} role="presentation">
      <aside
        className="nx-cal-detail"
        role="dialog"
        aria-label={event.title}
        onClick={(e) => e.stopPropagation()}
        style={eventStyle(event)}
      >
        {event.imageUrl ? (
          <img className="nx-cal-detail-img" src={event.imageUrl} alt="" />
        ) : (
          <div className="nx-cal-detail-img nx-cal-detail-img-empty" />
        )}
        <button type="button" className="nx-cal-detail-close" onClick={onClose} aria-label="Close">
          ×
        </button>
        <div className="nx-cal-detail-body">
          <span className="nx-cal-detail-cat">{meta.label}</span>
          <h3 className="font-display">{event.title}</h3>
          {event.subtitle ? <p className="nx-cal-detail-sub">{event.subtitle}</p> : null}
          <p className="nx-cal-detail-when">{when}</p>
          {event.place || event.online ? (
            <p className="nx-cal-detail-where">{event.online ? 'Online' : event.place}</p>
          ) : null}
          {event.plans.length ? (
            <div className="nx-cal-detail-plans">
              {event.plans.map((p) => (
                <span key={p.name} className="nx-cal-plan">
                  {p.name} <strong>{p.price}</strong>
                </span>
              ))}
            </div>
          ) : null}
          {event.offeringId ? (
            <Link to="/offerings" className="nx-btn nx-btn-ghost" style={{ marginTop: '0.4rem' }}>
              Open in Offerings
            </Link>
          ) : null}
        </div>
      </aside>
    </div>
  )
}

export function CalendarBoard({ events }: { events: CalendarEvent[] }) {
  const [view, setView] = useState<CalendarView>('month')
  const [cursor, setCursor] = useState(() => initialCursor(events))
  const [hidden, setHidden] = useState<Set<CalendarCategory>>(new Set())
  const [selected, setSelected] = useState<CalendarEvent | null>(null)

  const categories = useMemo(
    () => (Object.keys(CATEGORY_META) as CalendarCategory[]).filter((c) => events.some((e) => e.category === c)),
    [events],
  )
  const visible = useMemo(() => events.filter((e) => !hidden.has(e.category)), [events, hidden])
  const { from, to } = rangeFor(view, cursor)
  const inRange = eventsInRange(visible, from, to)
  const next = visible.find((e) => e.start >= to)

  const openDay = (d: Date) => {
    setCursor(startOfDay(d))
    setView('day')
  }

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i))

  return (
    <section className="nx-cal nx-animate-in">
      <div className="nx-cal-toolbar">
        <div className="nx-cal-nav">
          <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setCursor(startOfDay(new Date()))}>
            Today
          </button>
          <button
            type="button"
            className="nx-cal-arrow"
            aria-label="Previous"
            onClick={() => setCursor((c) => shift(view, c, -1))}
          >
            ‹
          </button>
          <button
            type="button"
            className="nx-cal-arrow"
            aria-label="Next"
            onClick={() => setCursor((c) => shift(view, c, 1))}
          >
            ›
          </button>
          <h2 className="nx-cal-title font-display">{titleFor(view, cursor)}</h2>
        </div>
        <div className="nx-cal-views" role="tablist" aria-label="Calendar view">
          {(['day', 'week', 'month'] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              className={view === v ? 'nx-cal-view-active' : ''}
              onClick={() => setView(v)}
            >
              {v[0]!.toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {categories.length ? (
        <div className="nx-cal-legend">
          {categories.map((c) => {
            const meta = CATEGORY_META[c]
            const off = hidden.has(c)
            return (
              <button
                key={c}
                type="button"
                className={`nx-cal-legend-item${off ? ' nx-cal-legend-off' : ''}`}
                style={{ '--cal-color': meta.color, '--cal-soft': meta.soft } as CSSProperties}
                aria-pressed={!off}
                onClick={() =>
                  setHidden((prev) => {
                    const nextSet = new Set(prev)
                    if (nextSet.has(c)) nextSet.delete(c)
                    else nextSet.add(c)
                    return nextSet
                  })
                }
              >
                <span className="nx-cal-dot" />
                {meta.label}
                <strong>{events.filter((e) => e.category === c).length}</strong>
              </button>
            )
          })}
        </div>
      ) : null}

      {inRange.length === 0 ? (
        <div className="nx-cal-empty">
          {events.length === 0 ? (
            <span>
              Nothing scheduled yet. Add dates or sessions to an offering and they appear here.{' '}
              <Link to="/offerings" style={{ fontWeight: 650, color: 'var(--nx-accent-deep)' }}>
                Open Offerings
              </Link>
            </span>
          ) : next ? (
            <>
              <span>
                Nothing in this {view}. Next up: <strong>{next.title}</strong> on{' '}
                {next.start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
              </span>
              <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setCursor(startOfDay(next.start))}>
                Jump to it
              </button>
            </>
          ) : (
            <span>Nothing in this {view}.</span>
          )}
        </div>
      ) : null}

      <div className="nx-cal-surface">
        {view === 'month' ? (
          <MonthView cursor={cursor} events={visible} onOpen={setSelected} onDay={openDay} />
        ) : view === 'week' ? (
          <TimeGrid days={weekDays} events={visible} onOpen={setSelected} onDay={openDay} />
        ) : (
          <TimeGrid days={[startOfDay(cursor)]} events={visible} onOpen={setSelected} onDay={openDay} large />
        )}
      </div>

      {selected ? <EventDetail event={selected} onClose={() => setSelected(null)} /> : null}
    </section>
  )
}
