/** Front Desk and staff types and rules shared by server and browser. */

export type DeskRole = 'owner' | 'staff'
export type DeskMode = 'admin' | 'desk'

export const CODE_LENGTH = 3
export const CODE_TTL_MINUTES = 10
export const MAX_CODE_ATTEMPTS = 5
export const DEFAULT_IDLE_MINUTES = 1
export const MAX_IDLE_MINUTES = 60
/** No input for this long counts as "walked away" and starts the lock countdown. */
export const IDLE_GRACE_SECONDS = 15
export const STAFF_PASSWORD_MIN = 8

export interface DeskStaff {
  id: string
  user_id: string
  name: string
  email: string
  role: 'staff'
  active: boolean
  created_at: string
}

export interface DeskUnlockCode {
  staffId: string
  hash: string
  expiresAt: string
}

export interface DeskSettings {
  idleMinutes?: number
  codes?: DeskUnlockCode[]
  failedAttempts?: number
}

/** Where Front Desk opens. */
export const DESK_HOME = '/clients'

const DESK_PATHS = [DESK_HOME, '/tasks']
const PUBLIC_PATHS = ['/login', '/lock', '/o', '/auth']

function under(pathname: string, prefixes: string[]) {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

export function isDeskPath(pathname: string) {
  return under(pathname, DESK_PATHS)
}

export function isPublicPath(pathname: string) {
  return pathname === '/' || under(pathname, PUBLIC_PATHS)
}

/** Default deny: anything not explicitly desk or public is owner-only. */
export function isAdminPath(pathname: string) {
  return !isDeskPath(pathname) && !isPublicPath(pathname)
}
