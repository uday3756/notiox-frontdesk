import { changeWords, same, typedPath } from '~/lib/site-changes'
import type { SiteConfig } from '~/lib/site-config'

/** `site` is what the step leads to, `what` the change it takes back or makes again. */
type Step = { site: SiteConfig; what: string }

export type SiteHistory = {
  past: Step[]
  now: SiteConfig
  future: Step[]
  /** Where the last change was typed, so the next letter joins it. */
  typing: string
  at: number
}

const STEPS = 100
/** Letters closer together than this are one step. */
const PAUSE_MS = 2500

export const startHistory = (site: SiteConfig): SiteHistory => ({ past: [], now: site, future: [], typing: '', at: 0 })

/** Moves on to `site`. Undo goes back to what is there now. */
export function change(h: SiteHistory, site: SiteConfig, time: number): SiteHistory {
  if (site === h.now) return h
  // Written down differently, but nothing a visitor could see.
  if (same(site, h.now)) return { ...h, now: site }
  const path = typedPath(h.now, site)
  const last = h.past.at(-1)
  if (path && path === h.typing && time - h.at < PAUSE_MS && last) {
    if (same(last.site, site)) return { ...h, past: h.past.slice(0, -1), now: site, future: [], typing: '', at: time }
    return { past: [...h.past.slice(0, -1), { site: last.site, what: changeWords(last.site, site) }], now: site, future: [], typing: path, at: time }
  }
  return { past: [...h.past, { site: h.now, what: changeWords(h.now, site) }].slice(-STEPS), now: site, future: [], typing: path, at: time }
}

export function undo(h: SiteHistory): SiteHistory {
  const step = h.past.at(-1)
  if (!step) return h
  return { past: h.past.slice(0, -1), now: step.site, future: [...h.future, { site: h.now, what: step.what }], typing: '', at: 0 }
}

export function redo(h: SiteHistory): SiteHistory {
  const step = h.future.at(-1)
  if (!step) return h
  return { past: [...h.past, { site: h.now, what: step.what }], now: step.site, future: h.future.slice(0, -1), typing: '', at: 0 }
}

/** The server tidied what was sent. That is not a change of its own, and must not undo newer ones. */
export const settle = (h: SiteHistory, sent: SiteConfig, back: SiteConfig): SiteHistory => (h.now === sent ? { ...h, now: back, typing: '' } : h)
