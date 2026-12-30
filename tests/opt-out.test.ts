import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerStopRequest, readStopLink } from '~/server/stop-emails'
import { startFrontDesk } from './helpers/front-desk'

let desk: Awaited<ReturnType<typeof startFrontDesk>>
beforeAll(async () => {
  desk = await startFrontDesk()
})
afterAll(() => desk.stop())
beforeEach(async () => {
  desk.useSettings()
  await desk.reset()
})
afterEach(() => vi.unstubAllEnvs())

const call = async (name: string, args: Record<string, unknown>) => {
  const { createClient } = await import('@supabase/supabase-js')
  const { data, error } = await createClient(desk.supa.url, desk.supa.serviceKey).rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}
/** Somebody who got an email from this list, and the secret in their link. */
async function reader(list: string, email = 'asha.rao@example.com') {
  const campaign = crypto.randomUUID()
  await call('mail_queue_people', { p_campaign: campaign, p_list: list, p_people: [{ email }] })
  return (await desk.sql('select id from public.mail_campaign_people where campaign_id = $1', [campaign]))[0].id as string
}
const link = (id: string) => `https://desk.example.com/unsubscribe?t=${id}`
const press = (id: string, body: string) =>
  answerStopRequest(new Request(link(id), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  }))
const lists = async () => (await desk.sql('select email, list from public.mail_opt_outs order by list')).map((r) => `${r.email} ${r.list}`)
/** What a new campaign would do with this person now. */
async function wouldSend(list: string, email = 'asha.rao@example.com') {
  const campaign = crypto.randomUUID()
  await call('mail_queue_people', { p_campaign: campaign, p_list: list, p_people: [{ email }] })
  return (await call('mail_claim_next', { p_campaign: campaign, p_via: 'own', p_cap: 0 })).state === 'person'
}

describe('opening the link', () => {
  it('shows who it is for without opting out, so a link checker cannot opt people out', async () => {
    const { doctorId } = await desk.addOwner({ name: 'Calm Clinic' })
    const id = await reader(`desk:${doctorId}`)
    expect(await readStopLink(id)).toEqual({ found: true, email: 'as***@example.com', sender: 'Calm Clinic', stopped: false, stoppedAll: false })
    expect(await lists()).toEqual([])
  })

  it('works for a NotioX news email too', async () => {
    expect(await readStopLink(await reader('notiox'))).toMatchObject({ found: true, sender: 'NotioX' })
  })

  it.each([crypto.randomUUID(), 'nonsense', '', "' or 1=1 --"])('says nothing about an unknown link (%s)', async (id) => {
    expect(await readStopLink(id)).toEqual({ found: false })
    expect((await press(id, 'do=stop')).status).toBe(404)
    expect(await lists()).toEqual([])
  })
})

describe('pressing the button', () => {
  it('stops this sender only', async () => {
    const id = await reader('desk:1')
    const answer = await press(id, 'do=stop')
    expect([answer.status, answer.headers.get('location')]).toEqual([303, `/unsubscribe?t=${id}`])
    expect(await lists()).toEqual(['asha.rao@example.com desk:1'])
    expect([await wouldSend('desk:1'), await wouldSend('desk:2'), await wouldSend('notiox')]).toEqual([false, true, true])
    expect(await readStopLink(id)).toMatchObject({ stopped: true, stoppedAll: false })
  })

  it('can stop every campaign, and can be undone', async () => {
    const id = await reader('desk:1')
    await press(id, 'do=stop-all')
    expect([await wouldSend('desk:1'), await wouldSend('desk:2'), await wouldSend('notiox')]).toEqual([false, false, false])
    expect(await readStopLink(id)).toMatchObject({ stopped: true, stoppedAll: true })
    await press(id, 'do=resume')
    expect(await lists()).toEqual([])
    expect(await wouldSend('desk:1')).toBe(true)
  })

  it('is fine to press twice', async () => {
    const id = await reader('desk:1')
    await press(id, 'do=stop')
    expect((await press(id, 'do=stop')).status).toBe(303)
    expect(await lists()).toHaveLength(1)
  })

  it('does nothing for a word it does not know', async () => {
    expect((await press(await reader('desk:1'), 'do=else')).status).toBe(400)
    expect(await lists()).toEqual([])
  })
})

describe("a mail app's own unsubscribe button", () => {
  it('opts out in one step, without a page or a redirect', async () => {
    const id = await reader('desk:1')
    const answer = await press(id, 'List-Unsubscribe=One-Click')
    expect(answer.status).toBe(200)
    expect(await wouldSend('desk:1')).toBe(false)
  })

  it('also works when it is sent as form data', async () => {
    const body = new FormData()
    body.set('List-Unsubscribe', 'One-Click')
    expect((await answerStopRequest(new Request(link(await reader('desk:1')), { method: 'POST', body }))).status).toBe(200)
    expect(await wouldSend('desk:1')).toBe(false)
  })
})
