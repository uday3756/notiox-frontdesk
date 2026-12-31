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
import { audienceLabels } from '~/lib/audience'
import type { DeskRole } from '~/lib/desk'
import {
  emptyFrontdeskFeatures,
  normalizeFrontdeskFeatures,
  type FrontdeskFeatures,
} from '~/lib/frontdesk-features'
import { ensureSupabaseBrowser, readSession } from '~/lib/session'
import { getBootstrap } from '~/server/data'

/** Who is signed in, as resolved by the server. */
export type DeskSession = {
  userId: string
  role: DeskRole
  staffName: string | null
  idleMinutes: number
  peopleLabel: string
  brandName: string | null
}

type FeaturesState =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; features: FrontdeskFeatures; session: DeskSession }
  | { status: 'error'; message: string; features: FrontdeskFeatures; session?: undefined }

type FeaturesContextValue = FeaturesState & {
  reload: () => Promise<void>
  isEnabled: (key: keyof FrontdeskFeatures) => boolean
}

const FeaturesContext = createContext<FeaturesContextValue | null>(null)

/**
 * Loads `doctors.frontdesk_features` for the signed-in owner (via bootstrap /
 * RLS `user_id = auth.uid()`). Missing session → idle: `DeskProvider` sends the person to sign in.
 * Starts as `loading` so no page mounts before we know who is signed in.
 *
 * A refetch (window focus, auth event) keeps the current features on screen
 * instead of dropping back to `loading`: `FeatureGate` unmounts its children
 * while loading, and that would blow away any editor state on the page.
 */
export function FeaturesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FeaturesState>({ status: 'loading' })
  const userRef = useRef<string | null>(null)

  const reload = useCallback(async () => {
    const { token, signedOut } = await readSession().catch(() => ({ token: null, signedOut: false }))
    if (!token) {
      if (signedOut) userRef.current = null
      // A bad connection does not take the page, and the work on it, away.
      setState((prev) => (!signedOut && prev.status === 'ready' ? prev : { status: 'idle' }))
      return
    }
    // A different person signed in: never keep showing the previous one's access.
    const userId = tokenSubject(token)
    const switched = userRef.current !== userId
    userRef.current = userId
    setState((prev) =>
      !switched && (prev.status === 'ready' || prev.status === 'error')
        ? prev
        : { status: 'loading' },
    )
    try {
      const boot = await getBootstrap({ data: { accessToken: token } })
      const features = normalizeFrontdeskFeatures(boot.features)
      setState({
        status: 'ready',
        features,
        session: {
          userId,
          role: boot.role,
          staffName: boot.staffName,
          idleMinutes: boot.idleMinutes,
          peopleLabel: audienceLabels(boot.audience).titlePlural,
          brandName: boot.owner.brand_name || null,
        },
      })
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to load features'
      setState((prev) =>
        prev.status === 'ready' || prev.status === 'error'
          ? prev
          : { status: 'error', message, features: emptyFrontdeskFeatures(false) },
      )
    }
  }, [])

  useEffect(() => {
    void reload()
    if (typeof window === 'undefined') return

    const onFocus = () => {
      void reload()
    }
    window.addEventListener('focus', onFocus)

    let unsub: (() => void) | undefined
    void ensureSupabaseBrowser().then((sb) => {
      if (!sb) return
      const { data } = sb.auth.onAuthStateChange(() => {
        void reload()
      })
      unsub = () => data.subscription.unsubscribe()
    }, () => undefined)

    return () => {
      window.removeEventListener('focus', onFocus)
      unsub?.()
    }
  }, [reload])

  const value = useMemo<FeaturesContextValue>(() => {
    const features =
      state.status === 'ready' || state.status === 'error'
        ? state.features
        : emptyFrontdeskFeatures(false)
    return {
      ...state,
      reload,
      isEnabled: (key) => features[key] === true,
    }
  }, [state, reload])

  return <FeaturesContext.Provider value={value}>{children}</FeaturesContext.Provider>
}

export function useFrontdeskFeatures(): FeaturesContextValue {
  const ctx = useContext(FeaturesContext)
  if (!ctx) {
    return {
      status: 'idle',
      reload: async () => {},
      isEnabled: () => false,
    }
  }
  return ctx
}

function tokenSubject(token: string): string {
  try {
    const body = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')
    return String((JSON.parse(atob(body)) as { sub?: string }).sub || token)
  } catch {
    return token
  }
}
