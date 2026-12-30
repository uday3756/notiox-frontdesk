import { createHash } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { env } from '~/lib/env'
import { passwordProblem } from '~/lib/password-policy'
import { getSupabaseAdmin } from '~/lib/supabase.server'
import { resetCodeEmail } from '~/server/account-emails'
import { splitDoctorNotes } from '~/server/fd-store'
import { sendMail } from '~/server/smtp'

/** Seconds between two codes for one address. The page shows the same countdown. */
const WAIT_SECONDS = 60
const CODES_PER_DAY = 10
const GUESSES_PER_DAY = 10
/** Every answer takes at least this long, so its speed does not tell whether a login exists. */
const ANSWER_AFTER_MS = 3_000

const WRONG_CODE = 'That code is not right, or it is too old. Ask for a new one.'

type Login = { user_id: string; app_metadata: Record<string, unknown> }

function database(): SupabaseClient {
  const db = getSupabaseAdmin()
  if (!db) throw new Error('Password reset needs SUPABASE_SERVICE_ROLE_KEY on the server.')
  return db
}

/** Counted per address, known or not, so the answer never tells which one it is. */
async function takeTurn(db: SupabaseClient, what: string, email: string, wait: number, perDay: number) {
  const { data, error } = await db.rpc('mail_take_turn', {
    p_key: `${what}:frontdesk:${createHash('sha256').update(email).digest('hex')}`,
    p_wait_seconds: wait,
    p_max_per_day: perDay,
  })
  if (error) throw new Error(`Password reset is not set up: ${error.message}`)
  return data === true
}

async function findLogin(db: SupabaseClient, email: string) {
  const { data, error } = await db.rpc('mail_find_login', { p_email: email })
  if (error) throw new Error(error.message)
  return ((data as Login[])[0] as Login | undefined) ?? null
}

/** The same people the sign-in page lets in: owners with an open Front Desk and their working staff. */
async function mayUseFrontDesk(db: SupabaseClient, login: Login) {
  if (login.app_metadata.frontdesk_role === 'staff') {
    const { data } = await db
      .from('doctors')
      .select('active, notes')
      .eq('id', String(login.app_metadata.frontdesk_doctor_id || ''))
      .maybeSingle()
    if (!data?.active) return false
    return (splitDoctorNotes(data.notes).blob.staff || []).some((s) => s.user_id === login.user_id && s.active)
  }
  const { data } = await db.from('doctors').select('active').eq('user_id', login.user_id).maybeSingle()
  return Boolean(data?.active)
}

async function sendCode(db: SupabaseClient, email: string) {
  const login = await findLogin(db, email)
  if (!login || !(await mayUseFrontDesk(db, login))) return
  // Only 'recovery': the other kinds of code can create a login for a new address.
  const { data, error } = await db.auth.admin.generateLink({ type: 'recovery', email })
  if (error || !data.properties?.email_otp) throw new Error(error?.message || 'no code was made')
  const sent = await sendMail({ from: 'accounts', to: email, ...resetCodeEmail(data.properties.email_otp) })
  if (!sent.ok) throw new Error(sent.error)
}

export type CodeAnswer = { ok: true; waitSeconds: number } | { ok: false; error: string }

/** Email a reset code. The answer is the same whether or not the address has a login. */
export async function requestResetCode(rawEmail: string): Promise<CodeAnswer> {
  const email = rawEmail.trim().toLowerCase()
  const db = database()
  if (!(await takeTurn(db, 'reset-code', email, WAIT_SECONDS, CODES_PER_DAY))) {
    return { ok: false, error: 'Please wait a minute before asking for another code (at most 10 a day).' }
  }
  await Promise.all([
    new Promise((done) => setTimeout(done, ANSWER_AFTER_MS)),
    sendCode(db, email).catch((e) => {
      // Kept out of the answer, because it would show that this address has a login.
      console.error('[Password reset] A code could not be sent:', e instanceof Error ? e.message : 'unknown')
    }),
  ])
  return { ok: true, waitSeconds: WAIT_SECONDS }
}

/** Check the code and set the new password in one step. */
export async function resetPasswordWithCode(input: {
  email: string
  code: string
  password: string
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const email = input.email.trim().toLowerCase()
  // Before the code is checked, because a code works only once.
  const problem = passwordProblem(input.password, email)
  if (problem) return { ok: false, error: problem }

  const db = database()
  if (!(await takeTurn(db, 'reset-guess', email, 0, GUESSES_PER_DAY))) {
    return { ok: false, error: 'Too many tries. Please try again tomorrow.' }
  }
  const visitor = createClient(env.supabaseUrl()!, env.supabaseAnonKey()!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await visitor.auth.verifyOtp({
    email,
    token: input.code.replace(/\s/g, ''),
    type: 'recovery',
  })
  const user = data?.user
  if (error || !user) return { ok: false, error: WRONG_CODE }

  // A code from the NotioX app is valid too, but it must not open a Front Desk login.
  if (!(await mayUseFrontDesk(db, { user_id: user.id, app_metadata: user.app_metadata }))) {
    await visitor.auth.signOut({ scope: 'local' })
    return { ok: false, error: WRONG_CODE }
  }
  const { error: saveError } = await db.auth.admin.updateUserById(user.id, { password: input.password })
  // Ends every session, in case somebody else was signed in.
  await visitor.auth.signOut({ scope: 'global' })
  if (saveError) return { ok: false, error: `The password was not saved: ${saveError.message}. Ask for a new code.` }
  await db.from('doctors').update({ password_must_change: false }).eq('user_id', user.id)
  return { ok: true }
}
