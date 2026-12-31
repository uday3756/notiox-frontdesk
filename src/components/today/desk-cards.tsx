import { useState, type ReactNode } from 'react'
import { PriceFields } from '~/components/offerings/price-fields'
import { JobCard, needToken, SendButton, wordsOf } from '~/components/today/job-card'
import { formatPlanPrice } from '~/lib/offering-format'
import { ideaPlanName, type OfferingIdea } from '~/lib/offering-idea'
import { visitMail } from '~/lib/practice'
import { finishJob, reopenJob } from '~/lib/today-store'
import { firstName, jobItems, nameList, type TodayJob } from '~/lib/today'
import type { OwnerPlan } from '~/lib/types'
import { decideBookingRequest } from '~/server/bookings'
import { sendVisitReminder } from '~/server/practice'
import { setOfferingPrice, undoOfferingPrice } from '~/server/today'

type Job<K extends TodayJob['kind']> = Extract<TodayJob, { kind: K }>

const when = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

const SHOWN = 5

/** An email exactly as it will arrive. */
function Letter({ to, lines }: { to?: string; lines: string[] }) {
  return (
    <div className="nx-today-letter">
      {to ? <strong>To {to}</strong> : null}
      <p>
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </p>
    </div>
  )
}

/** One line of a job, with its own buttons and its own answer. */
function Row(props: { title: string; sub: string; problem?: string; buttons: ReactNode; children?: ReactNode }) {
  return (
    <li className="nx-today-row">
      <div>
        <strong>{props.title}</strong>
        <p role="status">{props.sub}</p>
        {props.problem ? <p className="nx-today-bad">{props.problem}</p> : null}
      </div>
      <div className="nx-today-btns">{props.buttons}</div>
      {props.children}
    </li>
  )
}

/** Remembers what was done to each line, and tells the board when none is left. */
function useRows<T>(jobKey: string, ids: string[], finishedWords: () => string) {
  const [done, setDone] = useState<Record<string, T>>({})
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState<Record<string, string>>({})
  const set = (change: Record<string, T | undefined>) => {
    const next = Object.fromEntries(Object.entries({ ...done, ...change }).filter(([, v]) => v !== undefined)) as Record<string, T>
    setDone(next)
    if (ids.every((id) => next[id] !== undefined)) finishJob(jobKey, { said: finishedWords() })
    else reopenJob(jobKey)
  }
  const run = async (id: string, work: (accessToken: string) => Promise<void>) => {
    if (busy) return
    setBusy(id)
    setProblem({})
    try {
      await work(await needToken())
    } catch (e) {
      setProblem({ [id]: wordsOf(e) })
    } finally {
      setBusy('')
    }
  }
  return { done, set, busy, run, problem }
}

/** People who asked for a place on the website. */
export function RequestsCard({ job, brand, timeZone }: { job: Job<'requests'>; brand: string; timeZone: string }) {
  type Answer = { is: 'confirm' | 'decline'; told?: boolean }
  const { rows } = job
  const { done, set, busy, run, problem } = useRows<Answer>(job.key, rows.map((r) => r.id), () =>
    rows.length === 1 ? 'The request is answered.' : 'All requests are answered.',
  )
  const decide = (id: string, decision: 'confirm' | 'decline' | 'undo') =>
    run(id, async (accessToken) => {
      await decideBookingRequest({ data: { accessToken, bookingId: id, decision } })
      set({ [id]: decision === 'undo' ? undefined : { is: decision } })
    })
  return (
    <JobCard
      jobKey={job.key}
      title={rows.length === 1 ? `${firstName(rows[0]!.name)} asked for a place` : `${rows.length} people asked for a place`}
      sub={<p>They are waiting for your answer.</p>}
    >
      <ul className="nx-today-rows">
        {rows.map((r) => {
          const answer = done[r.id]
          const who = firstName(r.name)
          const about = [r.offering, r.startsAt ? when(r.startsAt) : 'no time chosen', r.price ? formatPlanPrice(r.price) : ''].filter(Boolean).join(' · ')
          const mailAbout = answer?.is === 'decline' ? 'declined' : 'confirmed'
          const word = mailAbout === 'declined' ? 'Declined' : 'Confirmed'
          const said = !answer
            ? about
            : answer.told
              ? `${word}. ${who} knows it by email.`
              : r.hasEmail
                ? `${word}. ${who} does not know yet. This email is ready:`
                : `${word}. There is no email address, so please tell ${who} yourself.`
          const wait = busy === r.id
          return (
            <Row
              key={r.id}
              title={r.name}
              sub={said}
              problem={problem[r.id]}
              buttons={
                answer ? (
                  answer.told ? null : (
                    <>
                      {r.hasEmail ? (
                        <button
                          type="button"
                          className="nx-btn nx-btn-primary"
                          aria-disabled={wait || undefined}
                          onClick={() =>
                            void run(r.id, async (accessToken) => {
                              await sendVisitReminder({ data: { accessToken, bookingId: r.id, about: mailAbout, timeZone } })
                              set({ [r.id]: { ...answer, told: true } })
                            })
                          }
                        >
                          {wait ? 'Sending…' : `Email ${who}`}
                        </button>
                      ) : null}
                      <button type="button" className="nx-today-link" aria-disabled={wait || undefined} onClick={() => void decide(r.id, 'undo')}>
                        Undo
                      </button>
                    </>
                  )
                ) : (
                  <>
                    <button type="button" className="nx-btn nx-btn-primary" aria-disabled={wait || undefined} onClick={() => void decide(r.id, 'confirm')}>
                      Confirm
                    </button>
                    <button type="button" className="nx-btn nx-btn-ghost" aria-disabled={wait || undefined} onClick={() => void decide(r.id, 'decline')}>
                      Decline
                    </button>
                  </>
                )
              }
            >
              {answer && !answer.told && r.hasEmail ? (
                <Letter lines={visitMail(mailAbout, { brand, offering: r.offering, startsAt: r.startsAt, place: r.place, timeZone }).lines} />
              ) : null}
            </Row>
          )
        })}
      </ul>
    </JobCard>
  )
}

/** Visits in the next two days whose person has had no reminder. */
export function VisitsCard({ job, brand, timeZone }: { job: Job<'visits'>; brand: string; timeZone: string }) {
  const { rows } = job
  const n = rows.length
  const send = async (say: (said: string) => void) => {
    let sent = 0
    for (const row of rows) {
      try {
        // Asking twice for the same visit sends one reminder.
        await sendVisitReminder({ data: { accessToken: await needToken(), bookingId: row.id, timeZone, once: true } })
      } catch (e) {
        throw new Error(`${sent} of ${n} sent. ${wordsOf(e)}`)
      }
      sent += 1
      say(`${sent} of ${n} sent`)
    }
    return `Sent to ${nameList(rows.map((r) => r.name))}.`
  }
  return (
    <JobCard
      jobKey={job.key}
      title={n === 1 ? 'A visit is coming up' : `${n} visits are coming up`}
      items={jobItems(job)}
      sub={<p>{n === 1 ? `${firstName(rows[0]!.name)}, ${when(rows[0]!.startsAt)}` : nameList(rows.map((r) => r.name))}. No reminder has gone out yet. {n === 1 ? 'It is written.' : 'One is written for each.'}</p>}
      action={<SendButton jobKey={job.key} label={n === 1 ? 'Send reminder' : `Send ${n} reminders`} work={send} />}
      more={{
        label: 'Read it first',
        body: (
          <div className="nx-today-note">
            {rows.map((r) => (
              <Letter key={r.id} to={r.name} lines={visitMail('reminder', { brand, offering: r.offering, startsAt: r.startsAt, place: r.place, timeZone }).lines} />
            ))}
          </div>
        ),
      }}
    />
  )
}

/** Offerings visitors cannot see a price for. */
export function PricesCard({ job, plans }: { job: Job<'prices'>; plans: OwnerPlan[] }) {
  type Set = { price: string; undo: { planId: string; isNew: boolean } | null }
  type Own = Pick<OfferingIdea, 'price' | 'planId' | 'priceFor'>
  const { rows } = job
  const n = rows.length
  const { done, set, busy, run, problem } = useRows<Set>(job.key, rows.map((r) => r.id), () =>
    n === 1 ? `${rows[0]!.title} has a price now.` : `All ${n} offerings have a price now.`,
  )
  const [own, setOwn] = useState<{ id: string; idea: Own } | null>(null)
  const [all, setAll] = useState(false)
  type Row_ = (typeof rows)[number]

  const priceOne = async (accessToken: string, row: Row_, mine?: Own) => {
    const s = row.suggestion
    const choice = mine
      ? mine.price
        ? { newPlan: { name: ideaPlanName({ title: row.title, priceFor: mine.priceFor }), price: mine.price } }
        : { planId: mine.planId }
      : { ...(s!.planId ? { planId: s!.planId } : {}), ...(s!.newPlan ? { newPlan: s!.newPlan } : {}) }
    return setOfferingPrice({ data: { accessToken, offeringId: row.id, ...choice } })
  }

  const ready = rows.filter((r) => r.suggestion && !done[r.id])
  const prices = [...new Set(ready.map((r) => formatPlanPrice(r.suggestion!.price)))]
  const useAll = () =>
    run('all', async (accessToken) => {
      const got: Record<string, Set> = {}
      try {
        for (const row of ready) got[row.id] = await priceOne(accessToken, row)
      } finally {
        set(got)
      }
    })

  return (
    <JobCard
      jobKey={job.key}
      title={n === 1 ? '1 offering has no price' : `${n} offerings have no price`}
      items={jobItems(job)}
      sub={
        <>
          <p>People cannot see what {n === 1 ? 'it costs' : 'they cost'}.</p>
          {problem.all ? <p className="nx-today-bad">{problem.all}</p> : null}
        </>
      }
      action={
        ready.length > 1 ? (
          <button type="button" className="nx-btn nx-btn-primary nx-today-send" aria-disabled={busy ? true : undefined} onClick={() => void useAll()}>
            {prices.length === 1 ? `Use ${prices[0]} for ${ready.length === 2 ? 'both' : `all ${ready.length}`}` : `Use these ${ready.length} prices`}
          </button>
        ) : null
      }
    >
      <ul className="nx-today-rows">
        {(all ? rows : rows.slice(0, SHOWN)).map((r) => {
          const got = done[r.id]
          const s = r.suggestion
          const wait = busy === r.id
          const typing = own?.id === r.id
          return (
            <Row
              key={r.id}
              title={r.title}
              sub={got ? `${got.price} now.` : s ? `${s.like} is ${formatPlanPrice(s.price)}.` : 'You have no price like it yet.'}
              problem={problem[r.id]}
              buttons={
                got ? (
                  got.undo ? (
                    <button
                      type="button"
                      className="nx-today-link"
                      aria-disabled={wait || undefined}
                      onClick={() =>
                        void run(r.id, async (accessToken) => {
                          await undoOfferingPrice({ data: { accessToken, offeringId: r.id, ...got.undo! } })
                          set({ [r.id]: undefined })
                        })
                      }
                    >
                      Undo
                    </button>
                  ) : null
                ) : (
                  <>
                    {s ? (
                      <button
                        type="button"
                        className={`nx-btn ${ready.length > 1 ? 'nx-btn-ghost' : 'nx-btn-primary'}`}
                        aria-label={`Use ${formatPlanPrice(s.price)} for ${r.title}`}
                        aria-disabled={wait || undefined}
                        onClick={() => void run(r.id, async (accessToken) => set({ [r.id]: await priceOne(accessToken, r) }))}
                      >
                        Use {formatPlanPrice(s.price)}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={s ? 'nx-today-link' : 'nx-btn nx-btn-ghost'}
                      aria-expanded={typing}
                      aria-label={`${s ? 'Another price' : 'Set a price'} for ${r.title}`}
                      onClick={() => setOwn(typing ? null : { id: r.id, idea: { price: null, planId: '', priceFor: s?.newPlan?.name.endsWith('month') ? 'month' : 'whole' } })}
                    >
                      {s ? 'Another price' : 'Set a price'}
                    </button>
                  </>
                )
              }
            >
              {typing && !got ? (
                <form
                  className="nx-today-price"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!own.idea.price && !own.idea.planId) return
                    void run(r.id, async (accessToken) => {
                      set({ [r.id]: await priceOne(accessToken, r, own.idea) })
                      setOwn(null)
                    })
                  }}
                >
                  <PriceFields idea={own.idea} plans={plans} onChange={(change) => setOwn({ id: r.id, idea: { ...own.idea, ...change } })} />
                  <button type="submit" className="nx-btn nx-btn-primary" disabled={!own.idea.price && !own.idea.planId} aria-disabled={wait || undefined}>
                    Save price
                  </button>
                </form>
              ) : null}
            </Row>
          )
        })}
      </ul>
      {n > SHOWN && !all ? (
        <button type="button" className="nx-today-link" onClick={() => setAll(true)}>
          Show {n - SHOWN} more
        </button>
      ) : null}
    </JobCard>
  )
}
