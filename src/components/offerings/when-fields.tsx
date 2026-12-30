import type { ReactNode } from 'react'
import { addDays, DAYS, dayOf, lengthWords, sessionDates, todayIn, whenWords, type Day, type OfferingIdea } from '~/lib/offering-idea'

type When = Pick<OfferingIdea, 'startsOn' | 'endsOn' | 'times' | 'minutes'>

const DAY_LABELS: Record<Day, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' }
const LENGTHS = [15, 30, 45, 60, 75, 90, 120, 180, 240]

/** First and last day, and for a new offering the weekdays and times its sessions are made from. */
export function WhenFields(props: {
  idPrefix: string
  value: When
  onChange: (change: Partial<When>) => void
  /** Off for a saved offering: its sessions are changed one by one. */
  sessions?: boolean
  googleConnected?: boolean
  marks?: { start?: ReactNode; times?: ReactNode; length?: ReactNode }
}) {
  const { value, onChange, idPrefix: id, sessions = true, marks } = props
  const { times, startsOn, endsOn, minutes } = value
  const made = sessionDates(value).length
  const oneTime = new Set(times.map((t) => t.at)).size <= 1

  function toggle(day: Day) {
    if (times.some((t) => t.day === day)) return onChange({ times: times.filter((t) => t.day !== day) })
    const next = [...times, { day, at: times[0]?.at ?? '10:00' }].sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day))
    const tomorrow = addDays(todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone), 1)
    const first = Array.from({ length: 7 }, (_, i) => addDays(tomorrow, i)).find((d) => dayOf(d) === day)
    onChange({ times: next, ...(startsOn ? {} : { startsOn: first }) })
  }

  return (
    <div className="nx-when">
      <div className="nx-when-row">
        <div>
          <label className="nx-label" htmlFor={`${id}Starts`}>
            First day {marks?.start}
          </label>
          <input id={`${id}Starts`} className="nx-input" type="date" value={startsOn} onChange={(e) => onChange({ startsOn: e.target.value })} />
        </div>
        <div>
          <label className="nx-label" htmlFor={`${id}Ends`}>
            Last day
          </label>
          <input
            id={`${id}Ends`}
            className="nx-input"
            type="date"
            min={startsOn || undefined}
            value={endsOn}
            onChange={(e) => onChange({ endsOn: e.target.value })}
          />
        </div>
      </div>
      {sessions ? (
        <>
          <div role="group" aria-labelledby={`${id}Days`}>
            <span className="nx-label" id={`${id}Days`}>
              Happens every {marks?.times}
            </span>
            <div className="nx-when-days">
              {DAYS.map((day) => {
                const on = times.some((t) => t.day === day)
                return (
                  <button key={day} type="button" aria-pressed={on} className={`nx-chip${on ? ' nx-chip-active' : ''}`} onClick={() => toggle(day)}>
                    {DAY_LABELS[day]}
                  </button>
                )
              })}
            </div>
          </div>
          {times.length ? (
            <div className="nx-when-row">
              {(oneTime ? times.slice(0, 1) : times).map((time) => (
                <div key={time.day}>
                  <label className="nx-label" htmlFor={`${id}At-${time.day}`}>
                    {oneTime ? 'Starts at' : `${DAY_LABELS[time.day]} at`}
                  </label>
                  <input
                    id={`${id}At-${time.day}`}
                    className="nx-input"
                    type="time"
                    value={time.at}
                    onChange={(e) => {
                      const at = e.target.value
                      if (at) onChange({ times: times.map((t) => (oneTime || t.day === time.day ? { ...t, at } : t)) })
                    }}
                  />
                </div>
              ))}
              <div>
                <label className="nx-label" htmlFor={`${id}Length`}>
                  Each one lasts {marks?.length}
                </label>
                <select id={`${id}Length`} className="nx-select" value={minutes} onChange={(e) => onChange({ minutes: Number(e.target.value) })}>
                  {[...new Set([...LENGTHS, minutes])]
                    .sort((a, b) => a - b)
                    .map((m) => (
                      <option key={m} value={m}>
                        {lengthWords(m)}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          ) : null}
          <p className="nx-panel-muted nx-when-sum" role="status">
            {made
              ? [
                  `${whenWords(value)}.`,
                  made > 1 && !endsOn ? 'These are the first 4 weeks. Set a last day to add them all.' : '',
                  made === 1 ? 'It goes on your calendar.' : 'They go on your calendar.',
                  props.googleConnected ? 'Google Calendar stays as it is.' : '',
                ]
                  .filter(Boolean)
                  .join(' ')
              : times.length
                ? startsOn
                  ? 'None of these days are between the first and the last day.'
                  : 'Set the first day to put the sessions on your calendar.'
                : 'No session times yet. You can also add them later.'}
          </p>
        </>
      ) : null}
    </div>
  )
}
