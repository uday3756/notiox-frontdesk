/**
 * Canonical Google OAuth redirect URI for Front Desk Calendar.
 *
 * Google requires the `redirect_uri` sent to the consent screen and the one
 * sent to the token endpoint to match a URI registered on the OAuth client
 * byte-for-byte. That value must therefore be *stable per deployment*, not
 * derived from whatever host the owner happens to be browsing.
 *
 * This module stays dependency-free so `scripts/check-google-redirect.mjs`
 * can import it directly with Node's type stripping.
 */

export const GOOGLE_CALENDAR_CALLBACK_PATH = '/auth/google-calendar'

/** Canonical production origin — the domain owners are told to use. */
export const PRODUCTION_FRONTDESK_ORIGIN = 'https://frontdesk.notiolive.com'

/** Legacy Vercel production alias (still served by the same project). */
export const PRODUCTION_VERCEL_ORIGIN = 'https://notiox-frontdesk.vercel.app'

export const LOCAL_DEV_ORIGIN = 'http://localhost:3000'

/**
 * Every URI that must be listed under
 * Google Cloud Console → Credentials → OAuth 2.0 Client → Authorized redirect URIs.
 */
export const DOCUMENTED_REDIRECT_URIS = [
  `${PRODUCTION_FRONTDESK_ORIGIN}${GOOGLE_CALENDAR_CALLBACK_PATH}`,
  `${PRODUCTION_VERCEL_ORIGIN}${GOOGLE_CALENDAR_CALLBACK_PATH}`,
  `${LOCAL_DEV_ORIGIN}${GOOGLE_CALENDAR_CALLBACK_PATH}`,
] as const

export type GoogleRedirectSource =
  | 'GOOGLE_REDIRECT_URI'
  | 'vercel-production-domain'
  | 'vercel-branch-url'
  | 'vercel-deployment-url'
  | 'app-url'

export interface GoogleRedirectResolution {
  redirectUri: string
  origin: string
  source: GoogleRedirectSource
  /** Set when the resolver had to guess or ignore a misconfigured value. */
  warnings: string[]
  /** True when production is still pointing at a non-canonical host. */
  canonical: boolean
}

type EnvLike = Record<string, string | undefined>

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost')
  )
}

/** Accepts `https://host` (or loopback `http://host`) and returns a bare origin. */
function toOrigin(raw: string | undefined): string | null {
  if (!raw) return null
  const trimmed = stripTrailingSlash(raw.trim())
  if (!trimmed) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return null
  }
  if (url.protocol === 'https:') return `${url.protocol}//${url.host}`
  if (url.protocol === 'http:' && isLoopbackHost(url.hostname)) return `${url.protocol}//${url.host}`
  return null
}

/**
 * Normalises an explicit `GOOGLE_REDIRECT_URI` override.
 * Returns null when the value is unusable, so the caller can fall back.
 */
export function normalizeGoogleRedirectUri(raw: string | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return null
  }
  const httpsOrLoopback =
    url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname))
  if (!httpsOrLoopback) return null
  if (url.search || url.hash) return null
  // A bare origin is treated as "use this host with the standard callback path".
  const path = stripTrailingSlash(url.pathname)
  if (!path) return `${url.origin}${GOOGLE_CALENDAR_CALLBACK_PATH}`
  if (path !== GOOGLE_CALENDAR_CALLBACK_PATH) return null
  return `${url.origin}${GOOGLE_CALENDAR_CALLBACK_PATH}`
}

function firstDefined(source: EnvLike, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key]
    if (value && value.trim()) return value
  }
  return undefined
}

/**
 * Resolve the redirect URI for this deployment. Deterministic: it never looks
 * at the incoming browser origin, so the consent request and the token
 * exchange always agree and the value stays stable across deploys.
 */
export function resolveGoogleRedirectUri(source: EnvLike): GoogleRedirectResolution {
  const warnings: string[] = []
  const overrideRaw = firstDefined(source, [
    'GOOGLE_REDIRECT_URI',
    'GOOGLE_CALENDAR_REDIRECT_URI',
    'VITE_GOOGLE_REDIRECT_URI',
  ])
  const override = normalizeGoogleRedirectUri(overrideRaw)

  if (override) {
    return finish(override, 'GOOGLE_REDIRECT_URI', warnings)
  }
  if (overrideRaw) {
    warnings.push(
      'GOOGLE_REDIRECT_URI is set but not a valid callback (expected https://<host>/auth/google-calendar) — ignoring it.',
    )
  }

  const vercelEnv = (source.VERCEL_ENV || '').trim().toLowerCase()

  if (vercelEnv === 'production') {
    const origin = toOrigin(
      firstDefined(source, ['VERCEL_PROJECT_PRODUCTION_URL', 'VERCEL_PROD_URL', 'VERCEL_URL']),
    )
    if (origin) return finish(`${origin}${GOOGLE_CALENDAR_CALLBACK_PATH}`, 'vercel-production-domain', warnings)
  }

  if (vercelEnv === 'preview') {
    const branchOrigin = toOrigin(firstDefined(source, ['VERCEL_BRANCH_URL', 'VERCEL_URL']))
    if (branchOrigin) {
      warnings.push(
        `Preview deployment: register ${branchOrigin}${GOOGLE_CALENDAR_CALLBACK_PATH} on the OAuth client, or set GOOGLE_REDIRECT_URI for Preview to a stable alias.`,
      )
      return finish(`${branchOrigin}${GOOGLE_CALENDAR_CALLBACK_PATH}`, 'vercel-branch-url', warnings)
    }
  }

  const vercelDeployment = toOrigin(source.VERCEL_URL)
  if (vercelDeployment) {
    warnings.push('Falling back to the per-deployment Vercel URL — set GOOGLE_REDIRECT_URI to stabilise it.')
    return finish(`${vercelDeployment}${GOOGLE_CALENDAR_CALLBACK_PATH}`, 'vercel-deployment-url', warnings)
  }

  const appOrigin =
    toOrigin(firstDefined(source, ['APP_URL', 'VITE_APP_URL'])) ?? LOCAL_DEV_ORIGIN
  if (isLoopbackHost(new URL(appOrigin).hostname) && vercelEnv === 'production') {
    warnings.push('APP_URL/VITE_APP_URL still point at localhost while running in production.')
  }
  return finish(`${appOrigin}${GOOGLE_CALENDAR_CALLBACK_PATH}`, 'app-url', warnings)
}

function finish(
  redirectUri: string,
  source: GoogleRedirectSource,
  warnings: string[],
): GoogleRedirectResolution {
  const origin = new URL(redirectUri).origin
  const canonical =
    origin === PRODUCTION_FRONTDESK_ORIGIN || origin === PRODUCTION_VERCEL_ORIGIN
  if (!canonical && source !== 'GOOGLE_REDIRECT_URI') {
    warnings.push(
      `Computed redirect host ${origin} is not the canonical production domain ${PRODUCTION_FRONTDESK_ORIGIN}.`,
    )
  }
  return { redirectUri, origin, source, warnings, canonical }
}
