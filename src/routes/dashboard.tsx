import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { MissingKeysBanner } from '~/components/MissingKeysBanner'
import { PricesCard, RequestsCard, VisitsCard } from '~/components/today/desk-cards'
import { DoneMark, needToken } from '~/components/today/job-card'
import { NoteCard, StoppedCard, type NoteSetting } from '~/components/today/note-card'
import { WeekChart } from '~/components/today/week-chart'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { audienceLabels } from '~/lib/audience'
import { addDays } from '~/lib/calendar-events'
import { isInHand } from '~/lib/campaign-send'
import { donePercent, joinSeries, scheduleLoad, statusGroup } from '~/lib/insights-stats'
import { dropStopped, openToday, useTodayStore } from '~/lib/today-store'
import { getBootstrap } from '~/server/data'
import { getToday } from '~/server/today'

export const Route = createFileRoute('/dashboard')({
  component: () => (
    <FeatureGate feature="dashboard">
      <TodayPage />
    </FeatureGate>
  ),
})

type Board = Awaited<ReturnType<typeof getToday>>
type Boot = Awaited<ReturnType<typeof getBootstrap>>

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

function TodayPage() {
  const fetchAll = useCallback(async (accessToken: string | undefined) => {
    if (!accessToken) throw new Error('Sign in required')
    const [boot, board] = await Promise.all([
      getBootstrap({ data: { accessToken } }),
      getToday({ data: { accessToken, timeZone: timeZone() } }),
    ])
    openToday(board.ownerId)
    return { boot, board }
  }, [])
  const state = useOwnerQuery(fetchAll, { requireAuth: true })

  if (state.status === 'ready') return <TodayView boot={state.data.boot} first={state.data.board} />
  return (
    <AppShell>
      {state.status === 'error' ? (
        <div className="nx-callout">{state.message}</div>
      ) : (
        <p style={{ color: 'var(--nx-muted)' }}>Looking for what needs you today…</p>
      )}
    </AppShell>
  )
}

function TodayView({ boot, first }: { boot: Boot; first: Board }) {
  const [board, setBoard] = useState(first)
  const { done, going } = useTodayStore()
  const people = audienceLabels(boot.audience)

  const refresh = useCallback(async () => {
    setBoard(await getToday({ data: { accessToken: await needToken(), timeZone: timeZone() } }))
  }, [])
  useEffect(() => {
    // The assistant or the Bin may have changed an offering meanwhile.
    const again = () => void refresh().catch(() => undefined)
    window.addEventListener('nx-offerings-changed', again)
    return () => window.removeEventListener('nx-offerings-changed', again)
  }, [refresh])

  const isNew = !board.clients.length && !board.catalog.offerings.length
  // Finished on an earlier visit to this screen, so the board does not list it any more.
  const earlier = Object.entries(done).filter(([key, d]) => !d.later && !board.jobs.some((job) => job.key === key))
  // Started here, then looked at another screen: still going, or stopped half way.
  const away = Object.entries(going).filter(([key]) => !board.jobs.some((job) => job.key === key))
  const jobs = board.jobs.filter((job) => job.kind !== 'stopped' || done[job.key] || going[job.key] || !isInHand(job.rows[0]!.id))
  const left = jobs.filter((job) => !done[job.key]).length + away.length
  const stopped = away.some(([, g]) => g.is === 'stuck')
  useEffect(() => {
    if (stopped) void refresh().then(dropStopped, () => undefined)
  }, [stopped, refresh])
  const setting: NoteSetting = {
    brand: board.brand,
    signOff: board.signOff,
    replyTo: board.replyTo,
    clientUrl: board.clientUrl,
    ai: board.ai,
    people: { singular: people.singular, plural: people.plural },
    timeZone: timeZone(),
  }

  return (
    <AppShell peopleLabel={people.titlePlural}>
      <MissingKeysBanner keys={boot.missingKeys} />
      <header className="nx-today-top nx-animate-in">
        <div>
          <h1 className="font-display">
            {left ? `${left} ${left === 1 ? 'thing is' : 'things are'} ready for you` : isNew ? 'Welcome. Start with one thing' : board.peopleChecked ? 'All done for today' : 'Nothing else is waiting'}
          </h1>
          <p>
            {left
              ? 'Each one is prepared. Approve it, or read it first.'
              : isNew
                ? 'After that, this page tells you what needs you each day.'
                : 'New jobs appear here when something needs you.'}
          </p>
          {isNew && !left ? (
            <div className="nx-today-start">
              {board.features.offerings ? (
                <Link to="/offerings" className="nx-btn nx-btn-primary">
                  Create your first offering
                </Link>
              ) : null}
              {board.features.codes ? (
                <Link to="/codes" className="nx-btn nx-btn-ghost">
                  Invite your first {people.singular}
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
        {left || !board.peopleChecked ? null : <img src="/dolphin/happy.webp" alt="" width={112} height={170} />}
      </header>

      <div className="nx-today-jobs nx-animate-in">
        {jobs.map((job) => {
          if (job.kind === 'requests') return <RequestsCard key={job.key} job={job} brand={board.brand} timeZone={setting.timeZone} />
          if (job.kind === 'visits') return <VisitsCard key={job.key} job={job} brand={board.brand} timeZone={setting.timeZone} />
          if (job.kind === 'stopped') return <StoppedCard key={job.key} job={job} />
          if (job.kind === 'prices') return <PricesCard key={job.key} job={job} plans={board.catalog.plans} />
          return <NoteCard key={`${job.key}${job.needsCode}`} job={job} setting={setting} onChanged={refresh} />
        })}
        {away.map(([key, g]) => (
          <div key={key} className="nx-panel nx-today-job">
            <div className="nx-today-over">
              <p role="status">{g.is === 'soon' ? 'Sending in a few seconds…' : g.said}</p>
            </div>
          </div>
        ))}
        {earlier.map(([key, d]) => (
          <div key={key} className="nx-panel nx-today-job" data-done>
            <div className="nx-today-over">
              <DoneMark />
              <p>{d.said}</p>
            </div>
          </div>
        ))}
      </div>

      {board.peopleChecked ? null : <p className="nx-callout">I could not check who needs an email from you. Open this page again in a minute.</p>}
      {isNew ? null : <Numbers board={board} people={people.plural} />}
      <Weeks board={board} />
    </AppShell>
  )
}

function Numbers({ board, people }: { board: Board; people: string }) {
  const { clients, assignments, catalog, features } = board
  const total = clients.length
  const active = clients.filter((c) => statusGroup(c.status) === 'active').length
  const joined = useMemo(() => joinSeries(clients, '90d').joined, [clients])
  const dates = useMemo(() => {
    const until = addDays(new Date(), 30)
    return scheduleLoad(catalog).upcoming.filter((e) => e.start < until).length
  }, [catalog])
  return (
    <ul className="nx-today-numbers" aria-label="Your numbers">
      <li>
        <Link to="/insights">
          <strong>{total}</strong>
          <span>
            {people}, {joined} new in 90 days
          </span>
        </Link>
      </li>
      <li>
        <Link to="/insights">
          <strong>{active}</strong>
          <span>active, {donePercent(active, total)} of the list</span>
        </Link>
      </li>
      {features.tasks ? (
        <li>
          <Link to="/tasks">
            <strong>{assignments.total ? donePercent(assignments.done, assignments.total) : 0}</strong>
            <span>{assignments.total ? 'of assignments done' : 'assignments so far'}</span>
          </Link>
        </li>
      ) : null}
      {features.calendar ? (
        <li>
          <Link to="/calendar">
            <strong>{dates}</strong>
            <span>{dates === 1 ? 'date' : 'dates'} in the next 30 days</span>
          </Link>
        </li>
      ) : null}
    </ul>
  )
}

function Weeks({ board }: { board: Board }) {
  const weeks = useMemo(() => scheduleLoad(board.catalog, 8).weeks, [board.catalog])
  return board.catalog.offerings.length ? <WeekChart weeks={weeks} calendar={board.features.calendar} /> : null
}
