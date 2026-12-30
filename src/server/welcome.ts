import { getSupabaseAdmin } from '~/lib/supabase.server'
import { welcomeEmail } from '~/server/account-emails'
import { resolveOwnerFromToken } from '~/server/owner-scope'
import { sendMail } from '~/server/smtp'

const NEW_FOR_MS = 14 * 24 * 60 * 60_000

/** Welcome a new owner once, at their first sign-in. Everybody else gets nothing. */
export async function welcomeOwnerOnce(accessToken: string): Promise<{ sent: boolean }> {
  const db = getSupabaseAdmin()
  const ctx = await resolveOwnerFromToken(accessToken).catch(() => null)
  if (!db || !ctx) return { sent: false }
  const createdAt = Date.parse(ctx.doctor.created_at || '')
  if (!(Date.now() - createdAt < NEW_FOR_MS)) return { sent: false }

  // One request at a time, so two sign-ins at the same moment do not both send.
  const { data: myTurn } = await db.rpc('mail_take_turn', {
    p_key: `welcome:frontdesk:${ctx.userId}`,
    p_wait_seconds: 300,
    p_max_per_day: 20,
  })
  if (myTurn !== true) return { sent: false }

  const { data } = await db.auth.admin.getUserById(ctx.userId)
  const email = data.user?.email
  if (!email || data.user?.app_metadata.frontdesk_welcome_at) return { sent: false }
  const mark = (value: string | null) =>
    db.auth.admin.updateUserById(ctx.userId, { app_metadata: { frontdesk_welcome_at: value } })
  if ((await mark(new Date().toISOString())).error) return { sent: false }

  const practice = ctx.doctor.clinic_organization || ctx.doctor.full_name || 'there'
  const result = await sendMail({
    from: 'accounts',
    to: email,
    key: `welcome:frontdesk:${ctx.userId}`,
    ...welcomeEmail(practice),
  })
  if (!result.ok && result.why !== 'unsure') await mark(null)
  return { sent: result.ok }
}
