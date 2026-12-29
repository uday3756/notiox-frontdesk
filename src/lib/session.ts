/** Browser-only: current access token for owner-scoped server calls */
export async function getAccessToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null
  const sb = await ensureSupabaseBrowser()
  if (!sb) return null
  const { data } = await sb.auth.getSession()
  return data.session?.access_token ?? null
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
