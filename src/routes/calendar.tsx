import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useMemo, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { CalendarBoard } from '~/components/CalendarBoard'
import { FeatureGate } from '~/components/FeatureGate'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import type { CalendarEvent } from '~/lib/calendar-grid'
import { listCalendarBoard } from '~/server/catalog'

export const Route = createFileRoute('/calendar')({
  component: () => (
    <FeatureGate feature="calendar">
      <CalendarPage />
    </FeatureGate>
  ),
})

type SourceFilter = 'all' | 'session' | 'google'

function CalendarPage() {
  const fetch = useCallback(
    (accessToken: string | undefined) => listCalendarBoard({ data: { accessToken } }),
    [],
  )
  const state = useOwnerQuery(fetch, { requireAuth: true })
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all')

  const events = useMemo((): CalendarEvent[] => {
    if (state.status !== 'ready') return []
    const { sessions, offerings, googleEvents } = state.data
    const offeringById = new Map(offerings.map((o) => [o.id, o]))
    const sessionEvents: CalendarEvent[] = sessions.map((s) => {
      const offering = offeringById.get(s.offering_id)
      return {
        id: `session-${s.id}`,
        title: s.title,
        subtitle: offering?.title,
        startsAt: new Date(s.starts_at),
        endsAt: s.ends_at ? new Date(s.ends_at) : null,
        source: 'session',
        kind: offering?.kind || 'class',
        offeringId: s.offering_id,
      }
    })
    const gEvents: CalendarEvent[] = googleEvents.map((e) => ({
      id: `google-${e.id}`,
      title: e.summary,
      startsAt: e.start ? new Date(e.start) : new Date(),
      endsAt: null,
      source: 'google',
    }))
    return [...sessionEvents, ...gEvents]
  }, [state])

  if (state.status === 'loading') {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>Loading Notio X Calendar…</p>
      </AppShell>
    )
  }
  if (state.status === 'error') {
    return (
      <AppShell>
        <div className="nx-callout">{state.message}</div>
      </AppShell>
    )
  }

  const { sessions, google } = state.data
  const sessionCount = sessions.length

  return (
    <AppShell>
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Notio X Calendar</h1>
          <p>
            Classes, 1:1 sessions, and recurring offerings by date and time
            {google.connected
              ? google.email
                ? ` · synced with Google (${google.email})`
                : ' · synced with Google Calendar'
              : ''}
            .
          </p>
        </div>
        <div className="nx-page-actions">
          <Link to="/offerings" className="nx-btn nx-btn-ghost">
            Offerings
          </Link>
          <Link to="/settings" className="nx-btn nx-btn-ghost">
            {google.connected ? 'Google sync' : 'Connect Google'}
          </Link>
        </div>
      </header>

      <div className="nx-cal-filters nx-animate-in">
        <div className="nx-cal-filter-group" role="group" aria-label="Event source">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'session', label: 'Front Desk' },
              { id: 'google', label: 'Google' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              className={`nx-cal-filter-btn${sourceFilter === f.id ? ' is-active' : ''}`}
              onClick={() => setSourceFilter(f.id)}
              disabled={f.id === 'google' && !google.connected}
            >
              {f.label}
            </button>
          ))}
        </div>
        <p className="nx-panel-muted" style={{ margin: 0 }}>
          {sessionCount === 0
            ? 'No scheduled sessions yet — add them under Offerings.'
            : `${sessionCount} Front Desk session${sessionCount === 1 ? '' : 's'}`}
          {!google.connected && (
            <>
              {' '}
              ·{' '}
              <Link to="/settings" style={{ color: 'var(--nx-accent-deep)' }}>
                Sync Google Calendar in Settings
              </Link>
            </>
          )}
        </p>
      </div>

      {google.error && (
        <div className="nx-callout" style={{ marginBottom: '0.75rem' }}>
          Google Calendar: {google.error}
        </div>
      )}

      <section className="nx-panel nx-cal-panel nx-animate-in">
        <CalendarBoard events={events} filterSource={sourceFilter} />
      </section>
    </AppShell>
  )
}
