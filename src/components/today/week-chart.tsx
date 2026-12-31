import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import type { ScheduleWeek } from '~/lib/insights-stats'
import { quietWeeks, weekStory } from '~/lib/today'

/** The next weeks as glasses of water. The title says what to see in them. */
export function WeekChart({ weeks, calendar }: { weeks: ScheduleWeek[]; calendar: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  // The fullest glass still has a little air at the top.
  const max = Math.max(1, ...weeks.map((w) => w.total))
  const quiet = quietWeeks(weeks)
  const shown = open === null ? null : weeks[open]!
  const names = new Map<string, number>()
  for (const e of shown?.events ?? []) names.set(e.title, (names.get(e.title) ?? 0) + 1)
  const list = [...names].map(([title, n]) => (n > 1 ? `${title} (${n} times)` : title))
  return (
    <section className="nx-today-weeks" aria-labelledby="weeks">
      <h2 id="weeks">{weekStory(weeks)}</h2>
      <div className="nx-today-bars">
        {weeks.map((w, i) => (
          <button
            key={w.label}
            type="button"
            aria-pressed={open === i}
            aria-label={`Week of ${w.label}: ${w.total} ${w.total === 1 ? 'date' : 'dates'}${quiet[i] ? ', quiet' : ''}`}
            data-quiet={quiet[i] ? '' : undefined}
            onClick={() => setOpen(open === i ? null : i)}
            onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(i)}
          >
            <b>{w.total}</b>
            <span className="nx-today-glass">
              <i style={{ height: `${(w.total / max) * 90}%` }} />
            </span>
            <span>{w.label}</span>
          </button>
        ))}
      </div>
      <div className="nx-today-under">
        <p role="status">
          {shown
            ? `Week of ${shown.label}: ${list.length ? `${list.slice(0, 4).join(', ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}` : 'nothing planned'}.`
            : 'Dates from your offerings, week by week. Press a week to see what is in it.'}
        </p>
        {quiet.some(Boolean) ? (
          <span className="nx-today-key">
            <i /> Quiet week
          </span>
        ) : null}
        {calendar ? <Link to="/calendar">Open calendar</Link> : null}
      </div>
    </section>
  )
}
