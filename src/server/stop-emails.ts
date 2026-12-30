import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '~/lib/supabase.server'

/** The opt-out behind the "Stop these emails" link. The link's secret is that person's row id. */

const ALL_LISTS = '*'

export type StopLink =
  | { found: false }
  | { found: true; email: string; sender: string; stopped: boolean; stoppedAll: boolean }

function database(): SupabaseClient {
  const db = getSupabaseAdmin()
  if (!db) throw new Error('Opt-outs need SUPABASE_SERVICE_ROLE_KEY on the server.')
  return db
}

async function findReader(db: SupabaseClient, id: string) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null
  const { data, error } = await db.from('mail_campaign_people').select('email, list').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  return data as { email: string; list: string } | null
}

async function senderName(db: SupabaseClient, list: string) {
  if (!list.startsWith('desk:')) return 'NotioX'
  const { data } = await db
    .from('doctors')
    .select('clinic_organization, full_name')
    .eq('id', list.slice(5))
    .maybeSingle()
  return data?.clinic_organization || data?.full_name || 'this sender'
}

/** Enough to recognise your own address, too little to learn somebody else's. */
function maskEmail(email: string) {
  const [name = '', domain = ''] = email.split('@')
  return `${name.slice(0, name.length > 2 ? 2 : 1)}***@${domain}`
}

/** What the page shows. Opening it changes nothing, because link checkers open links too. */
export async function readStopLink(id: string): Promise<StopLink> {
  const db = database()
  const reader = await findReader(db, id)
  if (!reader) return { found: false }
  const { data, error } = await db
    .from('mail_opt_outs')
    .select('list')
    .eq('email', reader.email)
    .in('list', [reader.list, ALL_LISTS])
  if (error) throw new Error(error.message)
  return {
    found: true,
    email: maskEmail(reader.email),
    sender: await senderName(db, reader.list),
    stopped: data.length > 0,
    stoppedAll: data.some((row) => row.list === ALL_LISTS),
  }
}

/**
 * The button on the page, and the unsubscribe button that mail apps show themselves
 * (RFC 8058: one POST, no sign-in, no redirect).
 */
export async function answerStopRequest(request: Request): Promise<Response> {
  const id = new URL(request.url).searchParams.get('t') || ''
  const form = await request.formData().catch(() => new FormData())
  const oneClick = form.get('List-Unsubscribe') === 'One-Click'
  const wish = oneClick ? 'stop' : form.get('do')

  const db = database()
  const reader = await findReader(db, id)
  if (!reader) return new Response('This link is not valid.', { status: 404 })

  if (wish === 'stop' || wish === 'stop-all') {
    const { error } = await db
      .from('mail_opt_outs')
      .upsert(
        { email: reader.email, list: wish === 'stop' ? reader.list : ALL_LISTS },
        { onConflict: 'email,list', ignoreDuplicates: true },
      )
    if (error) throw new Error(error.message)
  } else if (wish === 'resume') {
    const { error } = await db
      .from('mail_opt_outs')
      .delete()
      .eq('email', reader.email)
      .in('list', [reader.list, ALL_LISTS])
    if (error) throw new Error(error.message)
  } else {
    return new Response('Nothing was changed.', { status: 400 })
  }
  if (oneClick) return new Response('You will not get these emails any more.')
  return new Response(null, { status: 303, headers: { location: `/unsubscribe?t=${id}` } })
}
