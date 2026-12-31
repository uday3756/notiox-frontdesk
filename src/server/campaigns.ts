import type { SupabaseClient } from '@supabase/supabase-js'
import { fillName, wrapCampaignHtml, type EmailMedia } from '~/lib/email-html'
import { env } from '~/lib/env'
import { normalizeFrontdeskFeatures } from '~/lib/frontdesk-features'
import { getSupabaseAdmin } from '~/lib/supabase.server'
import {
  campaignCounts,
  queuePeople,
  sendCampaignTest,
  sendSomePeople,
  type CampaignCounts,
  type CampaignPerson,
  type SendState,
} from '~/server/campaign-run'
import { splitDoctorNotes } from '~/server/fd-store'
import { loadOwnerClients, resolveOwnerFromToken, type OwnerContext } from '~/server/owner-scope'
import { openMailbox } from '~/server/smtp'

type CampaignRow = {
  id: string
  subject: string
  body_html: string
  extra_content: string
  media: EmailMedia
  tested_at: string | null
  started_at: string | null
  finished_at: string | null
  pause_reason: string | null
  created_at: string
}

export type CampaignText = {
  subject: string
  bodyHtml: string
  extraContent?: string
  media?: EmailMedia
}

export type CampaignSummary = {
  id: string
  subject: string
  startedAt: string
  state: 'sending' | 'paused' | 'done'
  reason: string | null
  counts: CampaignCounts
}

/** An owner whose Email feature is on, and the server's own database access. */
export async function emailOwner(accessToken: string): Promise<{ ctx: OwnerContext; db: SupabaseClient }> {
  const ctx = await resolveOwnerFromToken(accessToken)
  if (!normalizeFrontdeskFeatures(ctx.doctor.frontdesk_features).email) {
    throw new Error('This feature is turned off for this Front Desk.')
  }
  const db = getSupabaseAdmin()
  if (!db) throw new Error('Campaigns need SUPABASE_SERVICE_ROLE_KEY on the server.')
  return { ctx, db }
}

export const listOf = (ctx: OwnerContext) => `desk:${ctx.doctor.id}`
const stopUrlFor = (person: CampaignPerson) => `${env.appUrl()}/unsubscribe?t=${person.id}`

const mailboxOf = (ctx: OwnerContext) =>
  openMailbox({ from: 'updates', own: splitDoctorNotes(ctx.doctor.notes).blob.smtp })

function composer(ctx: OwnerContext, row: CampaignRow) {
  const brand = ctx.owner.brand_name || ctx.owner.full_name || 'Front Desk'
  return (person: CampaignPerson) => {
    const stopUrl = stopUrlFor(person)
    return {
      stopUrl,
      replyTo: person.fields.replyTo,
      subject: fillName(row.subject, person.name),
      html: wrapCampaignHtml({
        brand,
        bodyHtml: fillName(row.body_html, person.name, 'html', person.fields),
        extraContent: fillName(row.extra_content, person.name, 'html'),
        media: row.media,
        stopUrl,
      }),
    }
  }
}

/** Always filtered by owner: the server's database access can see every owner's rows. */
async function readCampaign(db: SupabaseClient, ctx: OwnerContext, id: string) {
  const { data, error } = await db
    .from('fd_email_campaigns')
    .select('*')
    .eq('id', id)
    .eq('doctor_id', ctx.doctor.id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('That campaign was not found.')
  return data as CampaignRow
}

async function changeCampaign(db: SupabaseClient, ctx: OwnerContext, id: string, patch: Record<string, unknown>) {
  const { error } = await db
    .from('fd_email_campaigns')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('doctor_id', ctx.doctor.id)
  if (error) throw new Error(error.message)
}

/** Save the text, then send it to one known address. Only a tested text can go to clients. */
export async function testCampaign(
  accessToken: string,
  input: CampaignText & { campaignId?: string; to?: string },
) {
  const { ctx, db } = await emailOwner(accessToken)
  const to = input.to || env.smtpTestTo()
  if (!to) return { ok: false as const, error: 'Enter an address for the test email.' }

  const text = {
    subject: input.subject,
    body_html: input.bodyHtml,
    extra_content: input.extraContent || '',
    media: input.media || {},
    tested_at: null,
    tested_to: null,
  }
  let id = input.campaignId
  if (id && (await readCampaign(db, ctx, id)).started_at) id = undefined
  if (id) {
    await changeCampaign(db, ctx, id, text)
  } else {
    const { data, error } = await db
      .from('fd_email_campaigns')
      .insert({ ...text, doctor_id: ctx.doctor.id })
      .select('id')
      .single()
    if (error) throw new Error(error.message)
    id = data.id as string
  }

  const row = await readCampaign(db, ctx, id)
  const mailbox = mailboxOf(ctx)
  try {
    const sent = await sendCampaignTest({ db, campaignId: id, list: listOf(ctx), to, mailbox, compose: composer(ctx, row) })
    if (!sent.ok) return { ok: false as const, campaignId: id, error: sent.error }
  } finally {
    mailbox.close()
  }
  await changeCampaign(db, ctx, id, { tested_at: new Date().toISOString(), tested_to: to })
  return { ok: true as const, campaignId: id, testedTo: to }
}

function needPublicAddress() {
  if (!env.appUrl().startsWith('https://')) {
    throw new Error('Set APP_URL to the public https address first, or the opt-out links would not work.')
  }
}

/** The client list only knows the first emails, so look up everybody who is wanted. */
export async function loginEmails(db: SupabaseClient, ids: string[]) {
  const emails = new Map<string, string>()
  if (!ids.length) return emails
  const { data, error } = await db.rpc('mail_login_emails', { p_users: ids })
  if (error) throw new Error(error.message)
  for (const found of data as { user_id: string; email: string }[]) emails.set(found.user_id, found.email)
  return emails
}

/** People who stopped emails from this Front Desk, or from everybody here. */
export async function optedOut(db: SupabaseClient, ctx: OwnerContext, emails: string[]) {
  if (!emails.length) return new Set<string>()
  const { data, error } = await db
    .from('mail_opt_outs')
    .select('email')
    .in('list', [listOf(ctx), '*'])
    .in('email', emails.map((email) => email.trim().toLowerCase()))
  if (error) throw new Error(error.message)
  return new Set((data as { email: string }[]).map((row) => row.email))
}

export type NoteToSend = { id: string; subject: string; bodyHtml: string }
type NoteReader = { email: string; name: string | null; fields: Record<string, string> }

/** Has this very note been started already? Then pressing again only carries it on. */
export async function noteStarted(db: SupabaseClient, ctx: OwnerContext, id: string) {
  const { data, error } = await db
    .from('fd_email_campaigns')
    .select('started_at')
    .eq('id', id)
    .eq('doctor_id', ctx.doctor.id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return Boolean(data?.started_at)
}

/**
 * A short note from the Today board. It goes out the way campaigns do, so opt-outs, the daily limit
 * and "nobody gets it twice" hold here too. The words are ready-made, so it needs no test email.
 */
export async function startNote(db: SupabaseClient, ctx: OwnerContext, note: NoteToSend, people: NoteReader[]) {
  needPublicAddress()
  const { error } = await db
    .from('fd_email_campaigns')
    .insert({ id: note.id, doctor_id: ctx.doctor.id, subject: note.subject, body_html: note.bodyHtml })
  if (error) throw new Error(error.message)
  try {
    await queuePeople(
      db,
      note.id,
      listOf(ctx),
      people.map((person) => ({ ...person, fields: { ...person.fields, replyTo: ctx.doctor.email } })),
    )
    await changeCampaign(db, ctx, note.id, { started_at: new Date().toISOString() })
  } catch (e) {
    // Nothing went out, so the same note can be tried again.
    await db.from('fd_email_campaigns').delete().eq('id', note.id).eq('doctor_id', ctx.doctor.id).is('started_at', null)
    throw e
  }
}

export async function startCampaignFor(
  accessToken: string,
  input: { campaignId: string; everyone: boolean; clientIds: string[]; extraEmails: string[] },
) {
  const { ctx, db } = await emailOwner(accessToken)
  const row = await readCampaign(db, ctx, input.campaignId)
  if (!row.tested_at) throw new Error('Send a test first, then send it to clients.')
  if (row.started_at) throw new Error('This campaign has already started. Use Carry on.')
  needPublicAddress()

  const clients = await loadOwnerClients(ctx.doctor.id, accessToken)
  const chosen = clients.filter((c) => (input.everyone ? c.status === 'active' : input.clientIds.includes(c.id)))
  const emails = await loginEmails(db, chosen.map((c) => c.id))
  const people = [
    ...chosen.flatMap((c) => (emails.has(c.id) ? [{ email: emails.get(c.id)!, name: c.full_name }] : [])),
    ...input.extraEmails.map((email) => ({ email, name: null })),
  ]
  if (!people.length) throw new Error('There is nobody to send this to. Choose clients or add extra emails.')

  await queuePeople(db, row.id, listOf(ctx), people)
  await changeCampaign(db, ctx, row.id, { started_at: new Date().toISOString() })
  return { people: (await campaignCounts(db, [row.id])).get(row.id)!.total }
}

export async function sendCampaignPart(
  accessToken: string,
  campaignId: string,
): Promise<{ state: SendState; reason: string | null; counts: CampaignCounts }> {
  const { ctx, db } = await emailOwner(accessToken)
  const row = await readCampaign(db, ctx, campaignId)
  if (!row.started_at) throw new Error('Start this campaign first.')

  const mailbox = mailboxOf(ctx)
  let result: { state: SendState; reason: string | null }
  try {
    result = await sendSomePeople({ db, campaignId, mailbox, compose: composer(ctx, row) })
  } finally {
    mailbox.close()
  }
  await changeCampaign(db, ctx, campaignId, {
    pause_reason: result.reason,
    ...(result.state === 'done' && !row.finished_at ? { finished_at: new Date().toISOString() } : {}),
  })
  return { ...result, counts: (await campaignCounts(db, [campaignId])).get(campaignId)! }
}

/** The latest campaigns that were started, newest first. */
export async function listCampaignsFor(accessToken: string): Promise<CampaignSummary[]> {
  const { ctx, db } = await emailOwner(accessToken)
  return latestCampaigns(db, ctx)
}

export async function latestCampaigns(db: SupabaseClient, ctx: OwnerContext): Promise<CampaignSummary[]> {
  const { data, error } = await db
    .from('fd_email_campaigns')
    .select('*')
    .eq('doctor_id', ctx.doctor.id)
    .not('started_at', 'is', null)
    .order('created_at', { ascending: false })
    .limit(10)
  if (error) throw new Error(error.message)
  const rows = data as CampaignRow[]
  const counts = await campaignCounts(db, rows.map((row) => row.id))
  return rows.map((row) => ({
    id: row.id,
    subject: row.subject,
    startedAt: row.started_at!,
    state: row.finished_at ? 'done' : row.pause_reason ? 'paused' : 'sending',
    reason: row.finished_at ? null : row.pause_reason,
    counts: counts.get(row.id)!,
  }))
}
