import { useId, useRef, useState } from 'react'
import { JobCard, needToken, SendButton, wordsOf } from '~/components/today/job-card'
import { showTimes } from '~/lib/campaign-progress'
import { sendWholeCampaign } from '~/lib/campaign-send'
import { jobItems, nameList, NOTE_REST_DAYS, noteFacts, QUIET_AFTER_DAYS, quietKey, readyNote, type NoteKind, type TodayJob } from '~/lib/today'
import { createCode } from '~/server/data'
import { putOffToday, rewordTodayEmail, startTodayEmail } from '~/server/today'

type NoteJob = Extract<TodayJob, { kind: NoteKind }>

export type NoteSetting = {
  brand: string
  signOff: string[]
  replyTo: string
  clientUrl: string
  ai: boolean
  people: { singular: string; plural: string }
  timeZone: string
}

const SEND: Record<NoteKind, [one: string, many: string]> = {
  invite: ['Send reminder', 'reminders'],
  overdue: ['Send reminder', 'reminders'],
  quiet: ['Send check-in', 'check-ins'],
}

function noteTitle(kind: NoteKind, n: number, people: NoteSetting['people']) {
  if (kind === 'invite') return n === 1 ? '1 invite is not accepted yet' : `${n} invites are not accepted yet`
  const who = `${n} ${n === 1 ? people.singular : people.plural}`
  if (kind === 'overdue') return `${who} ${n === 1 ? 'has' : 'have'} late work`
  return `${who} ${n === 1 ? 'has' : 'have'} gone quiet`
}

/** Sends until everybody has it, or says why it stopped. */
async function sendToEnd(campaignId: string, say: (said: string) => void) {
  const { state, progress, reason, counts } = await sendWholeCampaign(campaignId, say)
  if (state !== 'done') throw new Error(`${progress}. ${state === 'busy' ? 'Another window is still sending it.' : reason}`)
  return { all: counts.sent === counts.total, progress }
}

/** An email that did not get to everybody. */
export function StoppedCard({ job }: { job: Extract<TodayJob, { kind: 'stopped' }> }) {
  const email = job.rows[0]!
  return (
    <JobCard
      jobKey={job.key}
      title="An email stopped half way"
      items={jobItems(job)}
      sub={
        <p>
          “{email.subject}”: {email.progress}. {email.reason ? showTimes(email.reason) : 'Carry on for the others: nobody gets it twice.'}
        </p>
      }
      action={
        <SendButton
          jobKey={job.key}
          label="Carry on"
          work={async (say) => {
            const { all, progress } = await sendToEnd(email.id, say)
            return all ? `“${email.subject}” went to everybody.` : `“${email.subject}”: ${progress}.`
          }}
        />
      }
    />
  )
}

/** An email that is written already, for people who need one. */
export function NoteCard({ job, setting, onChanged }: { job: NoteJob; setting: NoteSetting; onChanged: () => Promise<void> }) {
  const { kind, people } = job
  const ready = readyNote(kind, setting.brand)
  const [subject, setSubject] = useState(ready.subject)
  const [message, setMessage] = useState(ready.message)
  // The last words that are not from the AI, so there is always a way back to them.
  const [own, setOwn] = useState(ready.message)
  const [left, setLeft] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  // The same id again is the same email, so trying again cannot reach anybody twice.
  const noteId = useRef('')
  const [started, setStarted] = useState(false)
  const id = useId()
  const chosen = people.filter((p) => !left.includes(p.id))
  const first = chosen[0] ?? people[0]!
  const names = nameList(people.map((p) => p.name))
  const [one, many] = SEND[kind]

  const send = async (say: (said: string) => void) => {
    noteId.current ||= crypto.randomUUID()
    await startTodayEmail({
      data: {
        accessToken: await needToken(),
        id: noteId.current,
        kind,
        clientIds: chosen.map((p) => p.id),
        subject,
        message,
        timeZone: setting.timeZone,
      },
    })
    // From here the words and the people are fixed.
    setStarted(true)
    // Somebody the owner took out should not be asked about again tomorrow.
    if (left.length) {
      await putOffToday({ data: { accessToken: await needToken(), keys: left.map((p) => quietKey(kind, p)) } }).catch(() => undefined)
    }
    const { all, progress } = await sendToEnd(noteId.current, say)
    return all ? `Sent to ${nameList(chosen.map((p) => p.name))}.` : `${progress}.`
  }

  const run = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try {
      await work()
    } catch (e) {
      setProblem(wordsOf(e))
    } finally {
      setBusy(false)
    }
  }

  if (job.needsCode) {
    return (
      <JobCard
        jobKey={job.key}
        title={noteTitle(kind, people.length, setting.people)}
        items={jobItems(job)}
        sub={
          <>
            <p>{names}. They need a code to join, and you have none that works.</p>
            {problem ? <p className="nx-today-bad">{problem}</p> : null}
          </>
        }
        action={
          <button
            type="button"
            className="nx-btn nx-btn-primary nx-today-send"
            aria-disabled={busy || undefined}
            onClick={() =>
              void run(async () => {
                await createCode({ data: { accessToken: await needToken() } })
                await onChanged()
              })
            }
          >
            {busy ? 'Making it…' : 'Make a code'}
          </button>
        }
      />
    )
  }

  const facts = noteFacts(kind, first.fields, setting.clientUrl)
  const byAi = message !== own
  const changed = byAi || own !== ready.message || subject !== ready.subject
  return (
    <JobCard
      jobKey={job.key}
      title={noteTitle(kind, people.length, setting.people)}
      items={jobItems(job)}
      sub={
        <p>
          {names}.{kind === 'quiet' ? ` No booking, finished work or sign-in for ${QUIET_AFTER_DAYS} days.` : ''}{' '}
          {kind === 'quiet' ? 'A short check-in is written.' : 'A reminder is written.'}
        </p>
      }
      action={
        <SendButton
          jobKey={job.key}
          label={chosen.length === 1 ? one : `Send ${chosen.length} ${many}`}
          disabled={!chosen.length || !message.trim() || !subject.trim()}
          work={send}
        />
      }
      more={{
        label: 'Read it first',
        body: (
          <div className="nx-today-note">
            <label className="nx-label" htmlFor={`${id}s`}>
              Subject
            </label>
            <input id={`${id}s`} className="nx-input" value={subject} maxLength={300} readOnly={started} onChange={(e) => setSubject(e.target.value)} />
            <label className="nx-label" htmlFor={`${id}m`}>
              Message
            </label>
            <div className="nx-today-letter">
              <p>Hi {first.greet ?? 'there'},</p>
              <textarea
                id={`${id}m`}
                rows={Math.max(4, message.split('\n').length + 2)}
                value={message}
                maxLength={5000}
                readOnly={started}
                onChange={(e) => {
                  setMessage(e.target.value)
                  setOwn(e.target.value)
                }}
              />
              {facts.length ? (
                <ul>
                  {facts.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
              <p>{setting.signOff.join(', ')}</p>
            </div>
            <div className="nx-today-tools" hidden={started}>
              {setting.ai ? (
                <button
                  type="button"
                  className="nx-btn nx-btn-ghost"
                  aria-disabled={busy || undefined}
                  onClick={() =>
                    void run(async () => setMessage((await rewordTodayEmail({ data: { accessToken: await needToken(), kind, message: own.trim() || ready.message } })).message))
                  }
                >
                  {busy ? 'Writing…' : 'Write it another way'}
                </button>
              ) : null}
              {changed ? (
                <button
                  type="button"
                  className="nx-today-link"
                  onClick={() => {
                    if (byAi) return setMessage(own)
                    setSubject(ready.subject)
                    setMessage(ready.message)
                    setOwn(ready.message)
                  }}
                >
                  {byAi && own !== ready.message ? 'Back to my words' : 'Back to the first words'}
                </button>
              ) : null}
            </div>
            <p className="nx-today-bad" role="status">
              {problem}
            </p>
            {people.length > 1 && !started ? (
              <div role="group" aria-labelledby={`${id}w`}>
                <span className="nx-label" id={`${id}w`}>
                  Who gets it
                </span>
                <div className="nx-idea-pick">
                  {people.map((p) => {
                    const on = !left.includes(p.id)
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`nx-chip${on ? ' nx-chip-active' : ''}`}
                        aria-pressed={on}
                        onClick={() => setLeft((now) => (on ? [...now, p.id] : now.filter((x) => x !== p.id)))}
                      >
                        {p.name}
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
            <p className="nx-today-small">
              {people.length > 1 ? `Each person gets their own email${kind === 'overdue' ? ' with only their own work in it' : ''}. ` : ''}
              Answers come to {setting.replyTo}. Nobody is asked again for {NOTE_REST_DAYS[kind]} days.
            </p>
          </div>
        ),
      }}
    />
  )
}
