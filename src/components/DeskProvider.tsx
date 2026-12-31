import { useNavigate, useRouterState } from '@tanstack/react-router'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import {
  DESK_HOME,
  IDLE_GRACE_SECONDS,
  isAdminPath,
  isPublicPath,
  type DeskMode,
  type DeskRole,
} from '~/lib/desk'
import {
  getDeviceToken,
  getLastActivity,
  getStoredMode,
  markActivity,
  setStoredMode,
  signInPath,
} from '~/lib/device'
import { clearAllOfferingDrafts } from '~/lib/offering-draft'
import { readSession, signOutHere, signOutOwner } from '~/lib/session'

type DeskContextValue = {
  role: DeskRole | null
  staffName: string | null
  /** Front Desk view: always for staff, a choice for the owner. */
  isDesk: boolean
  /** Staff on a paired device: idle lock applies. */
  shared: boolean
  setMode: (mode: DeskMode) => void
  leave: () => Promise<void>
}

/** How long to wait before looking again when the server could not be reached. */
const LOOK_AGAIN_MS = 4000

const DeskContext = createContext<DeskContextValue | null>(null)

export async function lockDesk() {
  clearAllOfferingDrafts()
  await signOutHere()
  // A full load drops everything the previous person had on screen.
  window.location.replace('/lock')
}

export function DeskProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  // Lags `pathname` while navigating: it is the page actually on screen.
  const renderedPath = useRouterState({ select: (s) => s.matches.at(-1)?.pathname ?? '/' })
  const features = useFrontdeskFeatures()
  const { reload } = features
  const session = features.status === 'ready' ? features.session : null
  const role = session?.role ?? null
  const [mode, setModeState] = useState<DeskMode>('admin')
  const [paired, setPaired] = useState(false)

  useEffect(() => {
    setModeState(getStoredMode())
  }, [])

  useEffect(() => {
    setPaired(Boolean(getDeviceToken()))
  }, [pathname, session?.userId])

  const setMode = useCallback(
    (next: DeskMode) => {
      setStoredMode(next)
      setModeState(next)
      if (next === 'desk' && isAdminPath(window.location.pathname)) void navigate({ to: DESK_HOME })
      if (next === 'admin') void navigate({ to: '/dashboard' })
    },
    [navigate],
  )

  // An owner who opens an admin page directly is using Admin.
  useEffect(() => {
    // The router's path, not window.location: the latter still shows the old page mid-navigation.
    if (role === 'owner' && isAdminPath(pathname) && getStoredMode() === 'desk') {
      setStoredMode('admin')
      setModeState('admin')
    }
  }, [pathname, role])

  const signedOut = features.status === 'idle'
  const blocked = role === 'staff' && (isAdminPath(pathname) || isAdminPath(renderedPath))
  // Hold pages back until we know who this is, so nobody sees one flash that is not theirs.
  const checking =
    (signedOut || features.status === 'loading') && !(isPublicPath(pathname) && isPublicPath(renderedPath))
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    if (blocked) void navigate({ to: DESK_HOME, replace: true })
  }, [blocked, navigate])

  // A page reached signed out, by Back or a saved link, leads to signing in.
  useEffect(() => {
    if (!signedOut || isPublicPath(pathname)) return
    let over = false
    let timer: number | undefined
    let misses = 0
    // Re-read the session: `idle` can trail a sign-in that just happened, or be a bad connection.
    const look = async () => {
      const gone = await readSession().then((s) => s.signedOut, () => false)
      if (over) return
      if (gone) return void navigate({ to: signInPath(), replace: true })
      setOffline(misses++ > 0)
      void reload()
      timer = window.setTimeout(() => void look(), LOOK_AGAIN_MS)
    }
    void look()
    return () => {
      over = true
      window.clearTimeout(timer)
      setOffline(false)
    }
  }, [signedOut, pathname, navigate, reload])

  const shared = paired && role === 'staff'

  const leave = useCallback(async () => {
    if (shared) return lockDesk()
    clearAllOfferingDrafts()
    if (role === 'staff') await signOutHere()
    else await signOutOwner()
    await navigate({ to: '/login' })
  }, [navigate, role, shared])

  const value = useMemo<DeskContextValue>(
    () => ({
      role,
      staffName: session?.staffName ?? null,
      isDesk: role === 'staff' || (role === 'owner' && mode === 'desk'),
      shared,
      setMode,
      leave,
    }),
    [role, session?.staffName, mode, shared, setMode, leave],
  )

  return (
    <DeskContext.Provider value={value}>
      {blocked || checking ? (
        <p style={{ color: 'var(--nx-muted)', padding: '1.25rem' }} role="status">
          {offline ? 'No connection. This page opens by itself when it is back.' : 'Checking access…'}
        </p>
      ) : (
        children
      )}
      {shared && !signedOut && session ? <IdleLock minutes={session.idleMinutes} /> : null}
    </DeskContext.Provider>
  )
}

/**
 * While someone is using the desk there is no timer. After a short quiet spell
 * the countdown appears; any input cancels it, and at zero the desk locks.
 * The last activity time is shared through storage so tabs agree and a reload
 * or a sleeping tablet cannot extend the session.
 */
function IdleLock({ minutes }: { minutes: number }) {
  const [remaining, setRemaining] = useState<number | null>(null)
  const locking = useRef(false)

  useEffect(() => {
    const limit = IDLE_GRACE_SECONDS * 1000 + minutes * 60_000

    const check = () => {
      if (locking.current) return
      const idle = Date.now() - getLastActivity()
      if (idle >= limit) {
        locking.current = true
        void lockDesk()
        return
      }
      setRemaining(idle >= IDLE_GRACE_SECONDS * 1000 ? Math.ceil((limit - idle) / 1000) : null)
    }

    const onActivity = () => {
      if (locking.current) return
      const idle = Date.now() - getLastActivity()
      if (idle >= limit) return check()
      if (idle > 500) markActivity()
      setRemaining(null)
    }

    if (!getLastActivity()) markActivity()
    check()
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const
    for (const name of events) window.addEventListener(name, onActivity, { capture: true, passive: true })
    document.addEventListener('visibilitychange', check)
    const timer = window.setInterval(check, 500)
    return () => {
      for (const name of events) window.removeEventListener(name, onActivity, { capture: true })
      document.removeEventListener('visibilitychange', check)
      window.clearInterval(timer)
    }
  }, [minutes])

  if (remaining === null) return null
  const clock = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`
  return (
    <div className="nx-idle" role="status">
      <strong>Locking in {clock}</strong>
      <span>Touch or move to stay signed in</span>
      <button type="button" className="nx-btn nx-btn-ghost" onClick={() => void lockDesk()}>
        Lock now
      </button>
    </div>
  )
}

export function useDesk(): DeskContextValue {
  const ctx = useContext(DeskContext)
  if (!ctx) throw new Error('useDesk needs DeskProvider')
  return ctx
}
