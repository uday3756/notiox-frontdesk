import { useMemo, useState } from 'react'
import {
  type CalendarEvent,
  type CalendarView,
  eventsOnDay,
  formatRangeLabel,
  formatTime,
  inSameMonth,
  isToday,
  kindLabel,
  monthCells,
  shiftAnchor,
  startOfDay,
  weekDays,
} from '~/lib/calendar-grid'

const VIEWS: { id: CalendarView; label: string }[] = [
  { id: 'month', label: 'Month' },
  { id: 'week', label: 'Week' },
  { id: 'day', label: 'Day' },
]

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const HOURS = Array.from({ length: 15 }, (_, i) => i + 6) // 6am–8pm

type Props = {
  events: CalendarEvent[]
  filterSource?: 'all' | 'session' | 'google'
}

export function CalendarBoard({ events, filterSource = 'all' }: Props) {
  const [view, setView] = useState<CalendarView>('month')
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()))
  const [selected, setSelected] = useState<CalendarEvent | null>(null)

  const visible = useMemo(() => {
    if (filterSource === 'all') return events
    return events.filter((e) => e.source === filterSource)
  }, [events, filterSource])

  const dayEvents = useMemo(() => eventsOnDay(visible, anchor), [visible, anchor])

  return (
    <div className="nx-cal">
      <div className="nx-cal-toolbar">
        <div className="nx-cal-toolbar-left">
          <button
            type="button"
            className="nx-btn nx-btn-ghost nx-cal-nav-btn"
            aria-label="Previous"
            onClick={() => setAnchor((a) => shiftAnchor(a, view, -1))}
          >
            ‹
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-ghost nx-cal-nav-btn"
            aria-label="Next"
            onClick={() => setAnchor((a) => shiftAnchor(a, view, 1))}
          >
            ›
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            onClick={() => setAnchor(startOfDay(new Date()))}
          >
            Today
          </button>
          <h2 className="nx-cal-range font-display">{formatRangeLabel(anchor, view)}</h2>
        </div>
        <div className="nx-cal-view-toggle" role="tablist" aria-label="Calendar view">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              className={`nx-cal-view-btn${view === v.id ? ' is-active' : ''}`}
              onClick={() => setView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {view === 'month' && (
        <MonthView
          anchor={anchor}
          events={visible}
          onSelectDay={(d) => {
            setAnchor(startOfDay(d))
            setView('day')
          }}
          onSelectEvent={setSelected}
        />
      )}
      {view === 'week' && (
        <WeekView
          anchor={anchor}
          events={visible}
          onSelectDay={(d) => {
            setAnchor(startOfDay(d))
            setView('day')
          }}
          onSelectEvent={setSelected}
        />
      )}
      {view === 'day' && (
        <DayView events={dayEvents} onSelectEvent={setSelected} />
      )}

      {selected && (
        <dialog className="nx-cal-dialog" open onClose={() => setSelected(null)}>
          <form method="dialog" className="nx-cal-dialog-card">
            <header>
              <p className="nx-cal-event-kind">
                {selected.source === 'google' ? 'Google' : kindLabel(selected.kind)}
              </p>
              <h3 className="font-display">{selected.title}</h3>
              {selected.subtitle && <p className="nx-panel-muted">{selected.subtitle}</p>}
            </header>
            <p>
              {selected.startsAt.toLocaleString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
              {selected.endsAt
                ? ` – ${formatTime(selected.endsAt)}`
                : null}
            </p>
            <button type="submit" className="nx-btn nx-btn-primary">
              Close
            </button>
          </form>
          <button
            type="button"
            className="nx-cal-dialog-backdrop"
            aria-label="Dismiss"
            onClick={() => setSelected(null)}
          />
        </dialog>
      )}
    </div>
  )
}

function MonthView({
  anchor,
  events,
  onSelectDay,
  onSelectEvent,
}: {
  anchor: Date
  events: CalendarEvent[]
  onSelectDay: (d: Date) => void
  onSelectEvent: (e: CalendarEvent) => void
}) {
  const cells = monthCells(anchor)
  return (
    <div className="nx-cal-month">
      <div className="nx-cal-weekdays">
        {WEEKDAY_LABELS.map((d) => (
          <div key={d} className="nx-cal-weekday">
            {d}
          </div>
        ))}
      </div>
      <div className="nx-cal-month-grid">
        {cells.map((day) => {
          const list = eventsOnDay(events, day)
          const outside = !inSameMonth(day, anchor)
          return (
            <div
              key={day.toISOString()}
              className={`nx-cal-cell${outside ? ' is-outside' : ''}${isToday(day) ? ' is-today' : ''}`}
            >
              <button
                type="button"
                className="nx-cal-cell-num"
                onClick={() => onSelectDay(day)}
                aria-label={day.toLocaleDateString()}
              >
                {day.getDate()}
              </button>
              <ul className="nx-cal-cell-events">
                {list.slice(0, 3).map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      className={`nx-cal-pill nx-cal-pill-${e.source}${e.kind ? ` nx-cal-pill-${e.kind}` : ''}`}
                      onClick={() => onSelectEvent(e)}
                    >
                      <em>{formatTime(e.startsAt)}</em> {e.title}
                    </button>
                  </li>
                ))}
                {list.length > 3 && (
                  <li>
                    <button type="button" className="nx-cal-more" onClick={() => onSelectDay(day)}>
                      +{list.length - 3} more
                    </button>
                  </li>
                )}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function WeekView({
  anchor,
  events,
  onSelectDay,
  onSelectEvent,
}: {
  anchor: Date
  events: CalendarEvent[]
  onSelectDay: (d: Date) => void
  onSelectEvent: (e: CalendarEvent) => void
}) {
  const days = weekDays(anchor)
  return (
    <div className="nx-cal-week">
      <div className="nx-cal-week-head">
        <div className="nx-cal-gutter" />
        {days.map((d) => (
          <button
            key={d.toISOString()}
            type="button"
            className={`nx-cal-week-dayhead${isToday(d) ? ' is-today' : ''}`}
            onClick={() => onSelectDay(d)}
          >
            <span>{WEEKDAY_LABELS[d.getDay()]}</span>
            <strong>{d.getDate()}</strong>
          </button>
        ))}
      </div>
      <div className="nx-cal-week-body">
        <div className="nx-cal-hours">
          {HOURS.map((h) => (
            <div key={h} className="nx-cal-hour-label">
              {formatHour(h)}
            </div>
          ))}
        </div>
        {days.map((d) => {
          const list = eventsOnDay(events, d)
          return (
            <div key={d.toISOString()} className="nx-cal-week-col">
              {HOURS.map((h) => (
                <div key={h} className="nx-cal-hour-slot" />
              ))}
              {list.map((e) => {
                const top = timeOffsetPercent(e.startsAt)
                const height = Math.max(
                  4,
                  durationPercent(e.startsAt, e.endsAt || addHour(e.startsAt, 1)),
                )
                return (
                  <button
                    key={e.id}
                    type="button"
                    className={`nx-cal-block nx-cal-pill-${e.source}${e.kind ? ` nx-cal-pill-${e.kind}` : ''}`}
                    style={{ top: `${top}%`, height: `${height}%` }}
                    onClick={() => onSelectEvent(e)}
                    title={e.title}
                  >
                    <strong>{e.title}</strong>
                    <span>{formatTime(e.startsAt)}</span>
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

function DayView({
  events,
  onSelectEvent,
}: {
  events: CalendarEvent[]
  onSelectEvent: (e: CalendarEvent) => void
}) {
  if (events.length === 0) {
    return (
      <div className="nx-cal-day-empty">
        <p className="nx-panel-muted">No sessions or events on this day.</p>
      </div>
    )
  }
  return (
    <div className="nx-cal-day-list">
      {events.map((e) => (
        <button
          key={e.id}
          type="button"
          className="nx-cal-day-row"
          onClick={() => onSelectEvent(e)}
        >
          <time dateTime={e.startsAt.toISOString()}>{formatTime(e.startsAt)}</time>
          <div>
            <strong>{e.title}</strong>
            <p className="nx-panel-muted">
              {e.source === 'google' ? 'Google Calendar' : kindLabel(e.kind)}
              {e.subtitle ? ` · ${e.subtitle}` : ''}
              {e.endsAt ? ` · ends ${formatTime(e.endsAt)}` : ''}
            </p>
          </div>
          <span className={`nx-cal-badge nx-cal-pill-${e.source}`}>
            {e.source === 'google' ? 'Google' : kindLabel(e.kind)}
          </span>
        </button>
      ))}
    </div>
  )
}

function formatHour(h: number) {
  const ampm = h >= 12 ? 'PM' : 'AM'
  const hr = ((h + 11) % 12) + 1
  return `${hr} ${ampm}`
}

function addHour(d: Date, n: number) {
  const x = new Date(d)
  x.setHours(x.getHours() + n)
  return x
}

/** Position within the 6am–9pm (15h) grid as a percent. */
function timeOffsetPercent(d: Date) {
  const minutes = (d.getHours() - 6) * 60 + d.getMinutes()
  const clamped = Math.max(0, Math.min(15 * 60, minutes))
  return (clamped / (15 * 60)) * 100
}

function durationPercent(start: Date, end: Date) {
  const mins = Math.max(15, (end.getTime() - start.getTime()) / 60000)
  return (mins / (15 * 60)) * 100
}
