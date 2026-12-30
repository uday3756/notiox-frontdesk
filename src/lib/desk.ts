/** Front Desk, staff and booking types and rules shared by server and browser. */

export type DeskRole = 'owner' | 'staff'
export type DeskMode = 'admin' | 'desk'

/** The Front Desk assistant is owner-admin only. Staff logins cannot see or call it. */
export function canUseAssistant(role: DeskRole | null | undefined) {
  return role === 'owner'
}

export const ASSISTANT_OWNER_ONLY = 'The assistant is only available to the owner admin login.'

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

export type PaymentChoice = 'card' | 'qr' | 'later' | 'waived'
export type PaymentState = 'card_pending' | 'qr_pending' | 'pay_later' | 'waived' | 'paid'
export type BookingStatus = 'confirmed' | 'requested' | 'declined'

export const PAYMENT_CHOICES: { id: PaymentChoice; label: string; hint: string }[] = [
  {
    id: 'card',
    label: 'Card',
    hint: 'Take the card payment now, or say this practice cannot take cards yet.',
  },
  {
    id: 'qr',
    label: 'QR for Apple Pay or wallet',
    hint: 'Show a QR the client can scan, or say this practice cannot take that payment yet.',
  },
  {
    id: 'later',
    label: 'Pay later',
    hint: 'Book the session now. Payment can be taken on a later visit.',
  },
  {
    id: 'waived',
    label: 'Waive payment',
    hint: 'Book the session with no charge. The amount is marked as waived.',
  },
]

export const PAYMENT_STATE: Record<PaymentChoice, PaymentState> = {
  card: 'card_pending',
  qr: 'qr_pending',
  later: 'pay_later',
  waived: 'waived',
}

export const PAYMENT_STATE_LABELS: Record<PaymentState, string> = {
  card_pending: 'Card pending',
  qr_pending: 'QR pending',
  pay_later: 'Pay later',
  waived: 'Waived',
  paid: 'Paid',
}

export function paymentDue(state: PaymentState) {
  return state !== 'waived' && state !== 'paid'
}

/** Card and QR need something to charge. */
export function needsAmount(choice: PaymentChoice) {
  return choice === 'card' || choice === 'qr'
}

/** Deliberately holds no contact details or notes: it sits beside client names. */
export interface Booking {
  id: string
  owner_id: string
  reference: string
  /** Client-generated id so a double submit creates one booking. */
  request_id: string
  offering_id: string
  offering_title: string
  plan_id: string | null
  plan_name: string | null
  session_id: string | null
  session_title: string | null
  starts_at: string | null
  client_id: string
  client_name: string
  client_email?: string | null
  amount: number
  currency: string
  payment_state: PaymentState
  status?: BookingStatus
  checkout_session_id?: string | null
  reminder_sent_at?: string | null
  created_by: { role: DeskRole; name: string }
  created_at: string
}

export function bookingStatus(booking: Booking): BookingStatus {
  return booking.status || 'confirmed'
}

/** A session stays bookable for a day after it starts, for late arrivals. */
export const SESSION_GRACE_MS = 24 * 60 * 60_000

/** Where Front Desk opens. */
export const DESK_HOME = '/book'

const DESK_PATHS = [DESK_HOME, '/bookings', '/clients', '/tasks']
const PUBLIC_PATHS = ['/login', '/lock', '/o', '/auth', '/request', '/visit', '/intake', '/pay', '/unsubscribe']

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
