import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { getAccessToken } from '~/lib/session'
import { finishJob, reopenJob, sendSoon, stopSend, useTodayStore } from '~/lib/today-store'
import { putOffToday } from '~/server/today'

export async function needToken() {
  const accessToken = await getAccessToken()
  if (!accessToken) throw new Error('Sign in required')
  return accessToken
}

export const wordsOf = (e: unknown) => (e instanceof Error ? e.message : 'That did not work. Try again.')

export function DoneMark() {
  return (
    <svg className="nx-today-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

/** One job: what it is, the button that does it, and what can be read before. */
export function JobCard(props: {
  jobKey: string
  title: string
  sub?: ReactNode
  action?: ReactNode
  /** Opened with this button. */
  more?: { label: string; body: ReactNode }
  /** Always in view. Stays when the job is finished, so each line can be undone. */
  children?: ReactNode
  /** What “Not now” keeps off the board. Requests have none: somebody is waiting for an answer. */
  items?: string[]
}) {
  const { jobKey, title, items } = props
  const { going, done } = useTodayStore()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const card = useRef<HTMLElement>(null)
  const id = useId()
  const state = going[jobKey]
  const finished = done[jobKey]
  const closed = Boolean(finished) && !props.children

  // The button that was pressed is gone, so the keyboard would start again at the top of the page.
  useEffect(() => {
    if (closed && (document.activeElement === document.body || !document.activeElement)) card.current?.focus({ preventScroll: true })
  }, [closed])

  const putOff = async (back: boolean) => {
    if (busy || !items) return
    setBusy(true)
    setProblem('')
    try {
      await putOffToday({ data: { accessToken: await needToken(), keys: items, back } })
      if (back) reopenJob(jobKey)
      else finishJob(jobKey, { said: `Put off for a week: ${title[0]!.toLowerCase()}${title.slice(1)}.`, later: true })
    } catch (e) {
      setProblem(wordsOf(e))
    } finally {
      setBusy(false)
    }
  }

  const said = state?.is === 'soon' ? 'It goes out in a few seconds.' : (state?.said ?? '')
  const stuck = state?.is === 'stuck'
  return (
    <section ref={card} className="nx-panel nx-today-job" data-done={finished ? '' : undefined} aria-labelledby={id} tabIndex={-1}>
      {closed ? (
        <div className="nx-today-over">
          {finished!.later ? null : <DoneMark />}
          <p id={id}>{finished!.said}</p>
          {finished!.later ? (
            <button type="button" className="nx-today-link" disabled={busy} onClick={() => void putOff(true)}>
              Undo
            </button>
          ) : null}
        </div>
      ) : (
        <div className="nx-today-head">
          <div>
            <h2 id={id}>
              {finished ? <DoneMark /> : null}
              {finished ? finished.said : title}
            </h2>
            {finished ? null : props.sub}
          </div>
          {finished ? null : props.action}
        </div>
      )}
      {/* Always here, so a screen reader hears each change. */}
      <div role="status">
        {said || problem ? (
          <p className="nx-today-say" data-bad={stuck || problem ? '' : undefined}>
            {said || problem}
          </p>
        ) : finished ? (
          <span className="nx-sr-only">{finished.said}</span>
        ) : null}
      </div>
      {closed ? null : props.children}
      {finished || (!props.more && !items) ? null : (
        <div className="nx-today-tools">
          {props.more ? (
            <button type="button" className="nx-today-link nx-today-open" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {props.more.label}
            </button>
          ) : null}
          {items && (!state || stuck) ? (
            <button type="button" className="nx-today-link" disabled={busy} onClick={() => void putOff(false)}>
              Not now
            </button>
          ) : null}
        </div>
      )}
      {open && !finished ? props.more?.body : null}
    </section>
  )
}

/** Sends after a few seconds, so there is time to stop. */
export function SendButton(props: { jobKey: string; label: string; disabled?: boolean; work: (say: (said: string) => void) => Promise<string> }) {
  const { jobKey } = props
  const state = useTodayStore().going[jobKey]
  const soon = state?.is === 'soon'
  const busy = state?.is === 'busy'
  // One button that changes, so the keyboard stays where it is.
  return (
    <button
      type="button"
      className={`nx-btn ${soon ? 'nx-btn-ghost' : 'nx-btn-primary'} nx-today-send`}
      disabled={props.disabled}
      aria-disabled={busy || undefined}
      onClick={() => (soon ? stopSend(jobKey) : busy ? undefined : sendSoon(jobKey, props.work))}
    >
      {soon ? (
        <>
          Stop <span aria-hidden>({state.left})</span>
        </>
      ) : busy ? (
        'Sending…'
      ) : state?.is === 'stuck' ? (
        'Try again'
      ) : (
        props.label
      )}
    </button>
  )
}
