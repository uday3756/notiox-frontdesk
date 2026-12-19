import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useMemo } from 'react'
import { AppShell } from '~/components/AppShell'
import { CalendarBoard } from '~/components/CalendarBoard'
import { FeatureGate } from '~/components/FeatureGate'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { buildCalendarEvents } from '~/lib/calendar-events'
import { listCalendarBoard } from '~/server/catalog'

export const Route = createFileRoute('/calendar')({
  component: () => (
    <FeatureGate feature="calendar">
      <CalendarPage />
    </FeatureGate>
  ),
})

function CalendarPage() {
  const fetch = useCallback(
    (accessToken: string | undefined) => listCalendarBoard({ data: { accessToken } }),
    [],
  )
  const state = useOwnerQuery(fetch, { requireAuth: true })
  const events = useMemo(
    () => (state.status === 'ready' ? buildCalendarEvents(state.data) : []),
    [state],
  )

  return (
    <AppShell>
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Calendar</h1>
          <p>Classes, 1:1s, programs and workshops from your offerings, on the dates they run.</p>
        </div>
      </header>
      {state.status === 'loading' ? (
        <p style={{ color: 'var(--nx-muted)' }}>Loading calendar…</p>
      ) : state.status === 'error' ? (
        <div className="nx-callout">{state.message}</div>
      ) : (
        <CalendarBoard events={events} />
      )}
    </AppShell>
  )
}
