/**
 * Browser-only: the current access token. `signedOut` is true only when there is certainly no session:
 * one that could not be renewed because the connection failed is still a session.
 */
export async function readSession(): Promise<{ token: string | null; signedOut: boolean }> {
  const sb = await ensureSupabaseBrowser()
  if (!sb) return { token: null, signedOut: true }
  const { data, error } = await sb.auth.getSession()
  if (data.session) return { token: data.session.access_token, signedOut: false }
  const { isAuthRetryableFetchError } = await import('@supabase/supabase-js')
  return { token: null, signedOut: !isAuthRetryableFetchError(error) }
}

/** Browser-only: current access token for owner-scoped server calls */
export async function getAccessToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null
  return (await readSession()).token
}

export async function requireAccessToken(): Promise<string> {
  const token = await getAccessToken()
  if (!token) throw new Error('Not signed in')
  return token
}

export async function signOutOwner() {
  if (typeof window === 'undefined') return
  const { getSupabaseBrowser } = await import('./supabase.browser')
  const sb = getSupabaseBrowser()
  if (sb) await sb.auth.signOut()
}

/** Signs out this browser only, leaving the person's other devices signed in. */
export async function signOutHere() {
  if (typeof window === 'undefined') return
  const { getSupabaseBrowser } = await import('./supabase.browser')
  const sb = getSupabaseBrowser()
  if (sb) await sb.auth.signOut({ scope: 'local' })
}

/** Public Supabase config may only exist at server runtime; load it before using auth. */
export async function ensureSupabaseBrowser() {
  const { configureSupabaseBrowser, getSupabaseBrowser } = await import('./supabase.browser')
  if (!getSupabaseBrowser()) {
    const { getPublicConfig } = await import('~/server/public-config')
    const cfg = await getPublicConfig()
    if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
      configureSupabaseBrowser(cfg.supabaseUrl, cfg.supabaseAnonKey)
    }
  }
  return getSupabaseBrowser()
}
