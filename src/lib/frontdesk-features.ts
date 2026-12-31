/** Front Desk feature toggles — mirrors Back Office `doctors.frontdesk_features`. */

export const FRONTDESK_FEATURE_KEYS = [
  'dashboard',
  'clients',
  'tasks',
  'codes',
  'email',
  'offerings',
  'calendar',
  'settings',
  'storefront',
] as const

export type FrontdeskFeatureKey = (typeof FRONTDESK_FEATURE_KEYS)[number]

export type FrontdeskFeatures = Record<FrontdeskFeatureKey, boolean>

export const FEATURE_LABELS: Record<FrontdeskFeatureKey, string> = {
  dashboard: 'Dashboard',
  clients: 'Clients',
  tasks: 'Assignments',
  codes: 'Invite codes',
  email: 'Email',
  offerings: 'Offerings',
  calendar: 'Calendar',
  settings: 'Settings',
  storefront: 'Website',
}

/** Route path → feature key (nav stays visible; gate shows locked panel). */
export const ROUTE_FEATURE: Record<string, FrontdeskFeatureKey> = {
  '/dashboard': 'dashboard',
  '/insights': 'dashboard',
  '/clients': 'clients',
  '/tasks': 'tasks',
  '/codes': 'codes',
  '/email': 'email',
  '/offerings': 'offerings',
  '/calendar': 'calendar',
  '/settings': 'settings',
  '/storefront': 'storefront',
}

export function emptyFrontdeskFeatures(on = false): FrontdeskFeatures {
  return {
    dashboard: on,
    clients: on,
    tasks: on,
    codes: on,
    email: on,
    offerings: on,
    calendar: on,
    settings: on,
    storefront: on,
  }
}

/**
 * Missing or null key = OFF (matches Back Office normalize_frontdesk_features).
 *
 * `storefront` is the one exception: until Back Office ships the toggle, an
 * absent key inherits `offerings` so the module soft-launches for owners who
 * already have a catalog. An explicit `false` still locks it.
 *
 * `storefront` also requires `offerings` — a storefront with no catalog renders
 * empty, and Back Office warns when the pair is inconsistent.
 */
export function normalizeFrontdeskFeatures(raw: unknown): FrontdeskFeatures {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  const out = emptyFrontdeskFeatures(false)
  for (const key of FRONTDESK_FEATURE_KEYS) {
    out[key] = src[key] === true
  }
  if (src.storefront === undefined || src.storefront === null) {
    out.storefront = out.offerings
  }
  if (out.storefront && !out.offerings) out.storefront = false
  return out
}

export function featureForPath(pathname: string): FrontdeskFeatureKey | null {
  if (pathname === '/' || pathname === '/dashboard') return 'dashboard'
  for (const [prefix, key] of Object.entries(ROUTE_FEATURE)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return key
  }
  return null
}
