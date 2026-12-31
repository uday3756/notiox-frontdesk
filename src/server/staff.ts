import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  CODE_LENGTH,
  CODE_TTL_MINUTES,
  DEFAULT_IDLE_MINUTES,
  MAX_CODE_ATTEMPTS,
  MAX_IDLE_MINUTES,
  STAFF_PASSWORD_MIN,
  type DeskStaff,
  type DeskUnlockCode,
} from '~/lib/desk'
import { env } from '~/lib/env'
import { getSupabaseAdmin } from '~/lib/supabase.server'
import { staffLoginEmail } from '~/server/account-emails'
import { hashUnlockCode, randomDigits, randomPassword, readDeviceToken, signDeviceToken } from '~/server/desk-crypto'
import { resolveDeskFromToken } from '~/server/desk-scope'
import { mutateWorkspace, splitDoctorNotes } from '~/server/fd-store'
import { resolveOwnerFromToken } from '~/server/owner-scope'
import { sendMail } from '~/server/smtp'

const tokenInput = z.object({ accessToken: z.string().min(10) })

function requireAdmin() {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('Staff accounts need SUPABASE_SERVICE_ROLE_KEY on the server.')
  return admin
}

function liveCodes(codes: DeskUnlockCode[] | undefined) {
  const now = Date.now()
  return (codes || []).filter((c) => Date.parse(c.expiresAt) > now)
}

export const getStaffSettings = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const { blob } = splitDoctorNotes(ctx.doctor.notes)
    const codes = liveCodes(blob.desk?.codes)
    return {
      idleMinutes: blob.desk?.idleMinutes || DEFAULT_IDLE_MINUTES,
      staff: (blob.staff || []).map((s) => ({
        ...s,
        codeExpiresAt: codes.find((c) => c.staffId === s.id)?.expiresAt || null,
      })),
    }
  })

export const createStaff = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      name: z.string().trim().min(1, 'Enter the staff member’s name').max(80),
      email: z.string().trim().toLowerCase().email('Enter a valid email'),
      password: z
        .string()
        .min(STAFF_PASSWORD_MIN, `Password needs at least ${STAFF_PASSWORD_MIN} characters`)
        .max(72),
    }),
  )
  .handler(async ({ data }) => {
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const admin = requireAdmin()
    // createUser fails for an existing email, so an owner or client login is never converted.
    const { data: created, error } = await admin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      app_metadata: { frontdesk_role: 'staff', frontdesk_doctor_id: ctx.doctor.id },
      user_metadata: { display_name: data.name },
    })
    if (error || !created.user) {
      if (/already|exists|registered/i.test(error?.message || '')) {
        throw new Error('That email already has a login. Use a different email for this staff member.')
      }
      throw new Error(error?.message || 'Could not create the staff login')
    }

    const staff: DeskStaff = {
      id: crypto.randomUUID(),
      user_id: created.user.id,
      name: data.name,
      email: data.email,
      role: 'staff',
      active: true,
      created_at: new Date().toISOString(),
    }
    try {
      await mutateWorkspace(ctx.doctor.id, (blob) => {
        blob.staff = [...(blob.staff || []), staff]
        return { result: null, changed: true }
      })
    } catch (e) {
      await admin.auth.admin.deleteUser(created.user.id)
      throw e
    }
    return { staff }
  })

/** Emails a staff member the sign-in page, their email and a new password. Only the email shows the password. */
export const emailStaffLogin = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ staffId: z.string().min(1) }))
  .handler(async ({ data }): Promise<{ ok: true; sentTo: string } | { ok: false; error: string }> => {
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const admin = requireAdmin()
    const staff = (splitDoctorNotes(ctx.doctor.notes).blob.staff || []).find((s) => s.id === data.staffId)
    if (!staff) throw new Error('Staff member not found')
    if (!staff.active) throw new Error('Turn this staff login back on first.')

    // Owners can write their own staff list, so only the login itself proves whose staff it is.
    const { data: found } = await admin.auth.admin.getUserById(staff.user_id)
    const login = found.user
    if (
      !login?.email ||
      login.app_metadata.frontdesk_role !== 'staff' ||
      login.app_metadata.frontdesk_doctor_id !== ctx.doctor.id
    ) {
      throw new Error('Staff member not found')
    }
    // Checked before the password changes.
    if (!env.smtpPass()) return { ok: false, error: 'Email is not set up yet (SMTP_PASS is missing).' }
    const { data: myTurn, error: turnError } = await admin.rpc('mail_take_turn', {
      p_key: `staff-login:frontdesk:${login.id}`,
      p_wait_seconds: 60,
      p_max_per_day: 10,
    })
    if (turnError) throw new Error(turnError.message)
    if (myTurn !== true) {
      return { ok: false, error: 'Please wait a minute before sending this person another email (at most 10 a day).' }
    }

    const password = randomPassword()
    const { error } = await admin.auth.admin.updateUserById(login.id, { password })
    if (error) throw new Error(`The new password was not saved: ${error.message}`)
    const sent = await sendMail({
      from: 'accounts',
      to: login.email,
      ...staffLoginEmail({
        name: staff.name,
        practice: ctx.owner.brand_name || ctx.owner.full_name || 'your practice',
        email: login.email,
        password,
      }),
    })
    if (sent.ok) return { ok: true, sentTo: login.email }
    return { ok: false, error: `${sent.error} ${staff.name} has a new password now, so send it again in a minute.` }
  })

export const setStaffActive = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ staffId: z.string().min(1), active: z.boolean() }))
  .handler(async ({ data }) => {
    const ctx = await resolveOwnerFromToken(data.accessToken)
    await mutateWorkspace(ctx.doctor.id, (blob) => {
      const staff = (blob.staff || []).find((s) => s.id === data.staffId)
      if (!staff) throw new Error('Staff member not found')
      staff.active = data.active
      if (!data.active) {
        blob.desk = {
          ...blob.desk,
          codes: (blob.desk?.codes || []).filter((c) => c.staffId !== staff.id),
        }
      }
      return { result: null, changed: true }
    })
    return { ok: true as const }
  })

export const saveDeskSettings = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ idleMinutes: z.number().int().min(1).max(MAX_IDLE_MINUTES) }))
  .handler(async ({ data }) => {
    const ctx = await resolveOwnerFromToken(data.accessToken)
    await mutateWorkspace(ctx.doctor.id, (blob) => {
      blob.desk = { ...blob.desk, idleMinutes: data.idleMinutes }
      return { result: null, changed: true }
    })
    return { idleMinutes: data.idleMinutes }
  })

export const generateUnlockCode = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ staffId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60_000).toISOString()
    // Hashed up front because the compare-and-swap callback must be synchronous.
    const candidates = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const code = randomDigits(CODE_LENGTH)
        return { code, hash: await hashUnlockCode(ctx.doctor.id, code) }
      }),
    )
    const code = await mutateWorkspace(ctx.doctor.id, (blob) => {
      const staff = (blob.staff || []).find((s) => s.id === data.staffId)
      if (!staff) throw new Error('Staff member not found')
      if (!staff.active) throw new Error('Turn this staff login back on first.')
      const others = liveCodes(blob.desk?.codes).filter((c) => c.staffId !== staff.id)
      const pick = candidates.find((c) => !others.some((o) => o.hash === c.hash))
      if (!pick) throw new Error('Could not create a unique code. Try again.')
      blob.desk = {
        ...blob.desk,
        failedAttempts: 0,
        codes: [...others, { staffId: staff.id, hash: pick.hash, expiresAt }],
      }
      return { result: pick.code, changed: true }
    })
    return { code, expiresAt }
  })

/** Marks this browser as a shared front desk for the signed-in practice. */
export const pairSharedDevice = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const ctx = await resolveDeskFromToken(data.accessToken)
    return { deviceToken: await signDeviceToken(ctx.doctor.id) }
  })

/** Unauthenticated: a paired device plus a live one-time code signs that staff member in. */
export const unlockDesk = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      deviceToken: z.string().min(10).max(500),
      code: z.string().regex(new RegExp(`^\\d{${CODE_LENGTH}}$`), 'Enter the full code'),
    }),
  )
  .handler(async ({ data }) => {
    const doctorId = await readDeviceToken(data.deviceToken)
    const hash = await hashUnlockCode(doctorId, data.code)

    type Outcome = { ok: true; email: string; name: string } | { ok: false; message: string }
    const outcome = await mutateWorkspace<Outcome>(doctorId, (blob) => {
      const codes = liveCodes(blob.desk?.codes)
      const match = codes.find((c) => c.hash === hash)
      const staff = match && (blob.staff || []).find((s) => s.id === match.staffId && s.active)
      if (match && staff) {
        blob.desk = { ...blob.desk, failedAttempts: 0, codes: codes.filter((c) => c !== match) }
        return { result: { ok: true as const, email: staff.email, name: staff.name }, changed: true }
      }
      const attempts = (blob.desk?.failedAttempts || 0) + 1
      const exhausted = attempts >= MAX_CODE_ATTEMPTS
      blob.desk = {
        ...blob.desk,
        failedAttempts: exhausted ? 0 : attempts,
        codes: exhausted ? [] : codes,
      }
      return {
        result: {
          ok: false as const,
          message: exhausted
            ? 'Too many wrong codes. All codes were cancelled; ask your admin for a new one.'
            : 'That code did not match or has expired.',
        },
        changed: true,
      }
    })

    if (!outcome.ok) return outcome
    // Returns a one-time sign-in hash for the browser to exchange; no email is sent.
    const { data: link, error } = await requireAdmin().auth.admin.generateLink({
      type: 'magiclink',
      email: outcome.email,
    })
    if (error || !link.properties?.hashed_token) {
      throw new Error(error?.message || 'Could not start the staff session')
    }
    return { ok: true as const, name: outcome.name, tokenHash: link.properties.hashed_token }
  })
