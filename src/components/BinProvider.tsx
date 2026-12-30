import { useRouterState } from '@tanstack/react-router'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getAccessToken } from '~/lib/session'
import { siteFingerprint, type SiteConfig } from '~/lib/site-config'
import { applyLiveSiteDraft, liveSiteDraft } from '~/lib/site-draft-bridge'
import { restoreBinEntry } from '~/server/bin'

/** Long enough to read it and reach the button. The Bin keeps the thing after that. */
const UNDO_MS = 10_000
const DONE_MS = 5_000

type Notice = { id: number; text: string; undo?: () => Promise<string> | string; inBin?: boolean; failed?: boolean }

type BinValue = {
  open: boolean
  setOpen: (open: boolean) => void
  /**
   * Says what was deleted, with an Undo button. The undo answers in words. Returns a way to take the
   * message down. Opening the Bin takes it down too, unless this is something the Bin does not hold.
   */
  offerUndo: (text: string, undo?: () => Promise<string> | string, inBin?: boolean) => () => void
  /** Brings a Bin entry back, wherever it belongs, and refreshes the screens that show it. */
  bringBack: (binId: string) => Promise<{ note: string; focus?: string }>
}

const BinContext = createContext<BinValue | null>(null)

export function BinProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [held, setHeld] = useState(false)
  const nextId = useRef(1)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    const takeDown = () => setNotice((current) => (current?.inBin ? null : current))
    if (open) takeDown()
    // It may have come back another way, so an Undo for it would be wrong now.
    window.addEventListener('nx-offerings-changed', takeDown)
    return () => window.removeEventListener('nx-offerings-changed', takeDown)
  }, [open])

  const say = useCallback((next: Omit<Notice, 'id'>) => {
    const id = nextId.current++
    setNotice({ id, ...next })
    // The button that held the last message open is gone, and says nothing when it goes.
    setHeld(false)
    return () => setNotice((current) => (current?.id === id ? null : current))
  }, [])

  const offerUndo = useCallback<BinValue['offerUndo']>((text, undo, inBin = true) => say({ text, inBin, ...(undo ? { undo } : {}) }), [say])

  useEffect(() => {
    if (!notice || held || busy || notice.failed) return
    const timer = window.setTimeout(() => setNotice(null), notice.undo ? UNDO_MS : DONE_MS)
    return () => window.clearTimeout(timer)
  }, [notice, held, busy])

  const bringBack = useCallback(async (binId: string) => {
    const accessToken = (await getAccessToken()) || undefined
    const live = liveSiteDraft()
    const { note, focus, site } = await restoreBinEntry({ data: { accessToken, id: binId, ...(live ? { site: live } : {}) } })
    if (site) {
      if (siteFingerprint(liveSiteDraft()) !== siteFingerprint(live)) {
        throw new Error('The draft changed while I worked, so I left it alone. Try again.')
      }
      applyLiveSiteDraft(site as SiteConfig)
    }
    // The builder reloads only when it holds no unsaved changes.
    for (const screen of ['nx-offerings-changed', 'nx-storefront-reload']) window.dispatchEvent(new Event(screen))
    return { note, focus }
  }, [])

  const undo = async () => {
    if (!notice?.undo || busy) return
    setBusy(true)
    try {
      say({ text: await notice.undo() })
    } catch (e) {
      say({ text: e instanceof Error ? e.message : 'It did not come back. Look in the Bin.', failed: true })
    } finally {
      setBusy(false)
    }
  }

  const value = useMemo(() => ({ open, setOpen, offerUndo, bringBack }), [open, offerUndo, bringBack])

  return (
    <BinContext.Provider value={value}>
      {children}
      <div
        className="nx-undo-wrap"
        role="status"
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      >
        {notice ? (
          <div className="nx-undo" key={notice.id} data-failed={notice.failed || undefined}>
            <span>{notice.text}</span>
            {notice.undo ? (
              <button type="button" className="nx-undo-btn" disabled={busy} onClick={() => void undo()}>
                {busy ? 'Undoing…' : 'Undo'}
              </button>
            ) : null}
            <button
              type="button"
              className="nx-undo-x"
              aria-label="Close this message"
              onClick={() => {
                setHeld(false)
                setNotice(null)
              }}
            >
              ×
            </button>
          </div>
        ) : null}
      </div>
    </BinContext.Provider>
  )
}

export function useBin() {
  const value = useContext(BinContext)
  if (!value) throw new Error('The Bin is missing')
  return value
}
