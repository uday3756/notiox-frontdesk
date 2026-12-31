import type { SupabaseClient } from '@supabase/supabase-js'
import type { Mailbox } from '~/server/smtp'

/**
 * Sends a campaign a few people at a time. The database hands out each person once
 * (see 20261230120000_mail_campaigns.sql), so a repeated request, a second window or
 * carrying on another day can never reach anybody twice.
 */

/** The mailbox may send 1,000 emails in 24 hours. The rest is kept for codes and reminders. */
const DEFAULT_DAILY_CAP = 500
const PEOPLE_PER_REQUEST = 10
const MS_PER_REQUEST = 8_000
/** A server that refuses everybody must not use up the whole list. */
const REFUSED_IN_A_ROW = 5

export function campaignDailyCap() {
  const value = (process.env.MAIL_CAMPAIGN_DAILY_CAP || '').trim()
  return /^\d+$/.test(value) ? Number(value) : DEFAULT_DAILY_CAP
}

export type CampaignPerson = {
  id: string
  email: string
  name: string | null
  fields: Record<string, string>
}

type Claim =
  | ({ state: 'person' } & CampaignPerson)
  | { state: 'full'; until: string }
  | { state: 'busy' | 'done' | 'opted_out' }

export type CampaignCounts = {
  total: number
  waiting: number
  sending: number
  sent: number
  refused: number
  opted_out: number
  unsure: number
}

export type SendState = 'more' | 'done' | 'busy' | 'paused'

/** Writes the email for one person. `personId` is the secret in their opt-out link. */
export type Compose = (person: CampaignPerson) => { subject: string; html: string; stopUrl: string; replyTo?: string }

async function call<T>(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args)
  if (error) throw new Error(`Campaign database step ${name} failed: ${error.message}`)
  return data as T
}

const settle = (db: SupabaseClient, id: string, status: string, error?: string) =>
  call(db, 'mail_settle', { p_id: id, p_status: status, p_error: error ?? null })

/** The time in {braces} is shown in the reader's own time zone by the page. */
function dayFull(until: string) {
  return `Today's limit of ${campaignDailyCap()} campaign emails is reached, so that sign-up codes can still go out. There is room again from {${until}}.`
}

export async function campaignCounts(db: SupabaseClient, ids: string[]) {
  const out = new Map<string, CampaignCounts>(
    ids.map((id) => [
      id,
      { total: 0, waiting: 0, sending: 0, sent: 0, refused: 0, opted_out: 0, unsure: 0 },
    ]),
  )
  if (!ids.length) return out
  const rows = await call<{ campaign_id: string; status: keyof CampaignCounts; people: number }[]>(
    db,
    'mail_campaign_counts',
    { p_campaigns: ids },
  )
  for (const row of rows) {
    const counts = out.get(row.campaign_id)!
    counts[row.status] = Number(row.people)
    counts.total += Number(row.people)
  }
  return out
}

/** Put people in line. Adding somebody who is already there does nothing. */
export async function queuePeople(
  db: SupabaseClient,
  campaignId: string,
  list: string,
  people: { email: string; name?: string | null; fields?: Record<string, string> }[],
) {
  return call<number>(db, 'mail_queue_people', { p_campaign: campaignId, p_list: list, p_people: people })
}

export async function sendCampaignTest(opts: {
  db: SupabaseClient
  campaignId: string
  list: string
  to: string
  mailbox: Mailbox
  compose: Compose
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { db, mailbox } = opts
  const claim = await call<Claim>(db, 'mail_claim_test', {
    p_campaign: opts.campaignId,
    p_list: opts.list,
    p_email: opts.to,
    p_via: mailbox.via,
    p_cap: campaignDailyCap(),
  })
  if (claim.state === 'full') return { ok: false, error: dayFull(claim.until) }
  if (claim.state !== 'person') {
    return { ok: false, error: 'This address opted out of these emails. Use another one for the test.' }
  }
  const mail = opts.compose(claim)
  const result = await mailbox.send({ ...mail, to: claim.email, subject: `[TEST] ${mail.subject}`, key: claim.id })
  await settle(db, claim.id, result.ok ? 'sent' : result.why === 'unsure' ? 'unsure' : 'refused', result.ok ? undefined : result.error)
  return result.ok ? { ok: true } : { ok: false, error: result.error }
}

/** Send to the next few people, then say whether there are more. */
export async function sendSomePeople(opts: {
  db: SupabaseClient
  campaignId: string
  mailbox: Mailbox
  compose: Compose
}): Promise<{ state: SendState; reason: string | null }> {
  const { db, mailbox } = opts
  const cap = campaignDailyCap()
  const stopAt = Date.now() + MS_PER_REQUEST
  let refusedInARow = 0

  for (let done = 0; done < PEOPLE_PER_REQUEST && Date.now() < stopAt; done += 1) {
    const claim = await call<Claim>(db, 'mail_claim_next', {
      p_campaign: opts.campaignId,
      p_via: mailbox.via,
      p_cap: cap,
    })
    if (claim.state === 'full') return { state: 'paused', reason: dayFull(claim.until) }
    if (claim.state !== 'person') return { state: claim.state === 'busy' ? 'busy' : 'done', reason: null }

    let mail: ReturnType<Compose>
    try {
      mail = opts.compose(claim)
    } catch (e) {
      await settle(db, claim.id, 'waiting')
      throw e
    }
    const result = await mailbox.send({ ...mail, to: claim.email, key: claim.id })

    if (result.ok) {
      await settle(db, claim.id, 'sent')
      refusedInARow = 0
    } else if (result.why === 'address') {
      await settle(db, claim.id, 'refused', result.error)
      refusedInARow += 1
      if (refusedInARow === REFUSED_IN_A_ROW) {
        return { state: 'paused', reason: `${REFUSED_IN_A_ROW} addresses in a row were refused. Check the list, then carry on.` }
      }
    } else if (result.why === 'unsure') {
      await settle(db, claim.id, 'unsure', result.error)
      return { state: 'paused', reason: `${result.error} That person will not be sent it again. Carry on for the others.` }
    } else {
      // Nothing was sent, so this person goes back in line.
      await settle(db, claim.id, 'waiting')
      return { state: 'paused', reason: `${result.error} Carry on later: nobody gets it twice.` }
    }
  }
  return { state: 'more', reason: null }
}
