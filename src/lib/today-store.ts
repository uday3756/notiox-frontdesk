import { useSyncExternalStore } from 'react'

/**
 * What happened on the Today board since the app was opened. It lives outside the screens, so sending
 * carries on while the owner looks at something else, and the water stays where it has risen to.
 */

/** Time to press Stop after pressing Send. */
const SECONDS_TO_STOP = 6
/** The second press of a double press is not a Stop. */
const DOUBLE_PRESS_MS = 700

export type Going = { is: 'soon'; left: number } | { is: 'busy'; said: string } | { is: 'stuck'; said: string }
export type Done = { said: string; /** Put off, not finished. */ later?: boolean }

type State = { owner: string; day: string; going: Record<string, Going>; done: Record<string, Done> }

const EMPTY: State = { owner: '', day: '', going: {}, done: {} }
let state = EMPTY
const listeners = new Set<() => void>()
const timers = new Map<string, { timer: number; at: number }>()

const warn = (event: BeforeUnloadEvent) => event.preventDefault()

function put(next: Partial<State>) {
  state = { ...state, ...next }
  // Closing the tab would cut a send short.
  const working = Object.values(state.going).some((g) => g.is !== 'stuck')
  window[working ? 'addEventListener' : 'removeEventListener']('beforeunload', warn)
  for (const listener of listeners) listener()
}

const without = <T,>(all: Record<string, T>, key: string) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key))
const setGoing = (key: string, going: Going | null) =>
  put({ going: going ? { ...state.going, [key]: going } : without(state.going, key) })

/** A send that stopped comes back from the server as a job of its own. */
export function dropStopped() {
  if (Object.values(state.going).some((g) => g.is === 'stuck')) {
    put({ going: Object.fromEntries(Object.entries(state.going).filter(([, g]) => g.is !== 'stuck')) })
  }
}

/** For a board just read. Each day starts with calm water, and another owner on the same computer with a clean board. */
export function openToday(owner: string) {
  const day = new Date().toDateString()
  if (state.owner === owner) {
    if (state.day !== day) put({ day, done: {} })
    dropStopped()
    return
  }
  for (const { timer } of timers.values()) window.clearInterval(timer)
  timers.clear()
  put({ owner, day, going: {}, done: {} })
}

export const finishJob = (key: string, done: Done) => put({ done: { ...state.done, [key]: done } })
export const reopenJob = (key: string) => put({ done: without(state.done, key) })

/** Waits a few seconds, then does the work. `work` answers with what was done, or throws why it stopped. */
export function sendSoon(key: string, work: (say: (said: string) => void) => Promise<string>) {
  const now = state.going[key]
  if (now && now.is !== 'stuck') return
  const owner = state.owner
  const run = async () => {
    window.clearInterval(timers.get(key)?.timer)
    timers.delete(key)
    setGoing(key, { is: 'busy', said: 'Sending…' })
    try {
      const said = await work((progress) => setGoing(key, { is: 'busy', said: progress }))
      if (state.owner !== owner) return
      setGoing(key, null)
      finishJob(key, { said })
    } catch (e) {
      if (state.owner === owner) setGoing(key, { is: 'stuck', said: e instanceof Error ? e.message : 'It did not go out. Try again.' })
    }
  }
  let left = SECONDS_TO_STOP
  setGoing(key, { is: 'soon', left })
  const timer = window.setInterval(() => {
    left -= 1
    if (left) setGoing(key, { is: 'soon', left })
    else void run()
  }, 1000)
  timers.set(key, { timer, at: Date.now() })
}

export function stopSend(key: string) {
  const waiting = timers.get(key)
  if (!waiting || Date.now() - waiting.at < DOUBLE_PRESS_MS) return
  window.clearInterval(waiting.timer)
  timers.delete(key)
  setGoing(key, null)
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const useTodayStore = () => useSyncExternalStore(subscribe, () => state, () => EMPTY)

/** How many jobs were finished, for the water. */
export const useFinishedJobs = () => Object.values(useTodayStore().done).filter((d) => !d.later).length
