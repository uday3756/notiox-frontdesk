import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAILBOX, SITE, startFrontDesk } from './helpers/front-desk'
import { header, readable, startPretendMailServer } from './helpers/pretend-mail-server'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { listCampaigns, sendCampaignBatch, startCampaign, testSendCampaign } = await import('~/server/email')

let desk: Awaited<ReturnType<typeof startFrontDesk>>
let owner: Awaited<ReturnType<typeof desk.addOwner>>
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')
const text = { subject: 'News for {{name}}', bodyHtml: '<h2>Hi {{ name }},</h2><p>How was your week?</p>' }

beforeAll(async () => {
  desk = await startFrontDesk()
})
afterAll(() => desk.stop())
beforeEach(async () => {
  desk.useSettings()
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  await desk.reset()
  desk.post.caught.length = 0
  desk.post.answer(() => undefined)
  owner = await desk.addOwner({ name: 'Calm Clinic' })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function tested(more: Record<string, unknown> = {}, who = owner) {
  const result = await testSendCampaign({ data: { accessToken: who.accessToken, ...text, testToEmail: 'me@example.com', ...more } })
  if (!result.ok) throw new Error(result.error)
  return result.campaignId
}
const start = (campaignId: string, more: Record<string, unknown> = {}, who = owner) =>
  startCampaign({ data: { accessToken: who.accessToken, campaignId, recipientMode: 'all', ...more } })
const batch = (campaignId: string, who = owner) => sendCampaignBatch({ data: { accessToken: who.accessToken, campaignId } })
/** What the page does: keep asking until there is nothing more to do or it has to stop. */
async function run(campaignId: string, who = owner) {
  for (let i = 0; i < 100; i += 1) {
    const result = await batch(campaignId, who)
    if (result.state !== 'more') return result
  }
  throw new Error('never finished')
}
const reached = () => desk.post.caught.filter((m) => !header(m.raw, 'Subject').startsWith('[TEST]'))
const emails = () => reached().map((m) => m.to[0]!)

describe('the test comes first', () => {
  it('sends the test to one known address and saves the campaign', async () => {
    const id = await tested()
    expect(desk.post.caught).toHaveLength(1)
    const [mail] = desk.post.caught
    expect(mail).toMatchObject({ to: ['me@example.com'], from: MAILBOX })
    expect(header(mail!.raw, 'Subject')).toBe('[TEST] News for there')
    expect(readable(mail!.raw)).toContain('Hi there,')
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('refuses the real send when no test went out', async () => {
    desk.post.answer((stage) => (stage === 'to' ? '451 4.7.1 later' : undefined))
    const failed = await testSendCampaign({ data: { accessToken: owner.accessToken, ...text, testToEmail: 'me@example.com' } })
    expect(failed).toMatchObject({ ok: false })
    desk.post.answer(() => undefined)
    await desk.addClient(owner.doctorId, { email: 'asha@example.com' })
    const [row] = await desk.sql('select id from public.fd_email_campaigns')
    await expect(start(row.id)).rejects.toThrow(/test/i)
    expect(await batch(row.id).catch((e: Error) => e.message)).toMatch(/test|start/i)
    expect(emails()).toEqual([])
  })

  it('sends the tested text, and changed text needs a new test', async () => {
    await desk.addClient(owner.doctorId, { email: 'asha@example.com', name: 'Asha' })
    const id = await tested()
    desk.post.answer((stage) => (stage === 'to' ? '451 4.7.1 later' : undefined))
    await testSendCampaign({ data: { accessToken: owner.accessToken, campaignId: id, ...text, subject: 'Changed', testToEmail: 'me@example.com' } })
    desk.post.answer(() => undefined)
    await expect(start(id)).rejects.toThrow(/test/i)
    expect(await tested({ campaignId: id, subject: 'Changed again' })).toBe(id)
    await start(id)
    await run(id)
    expect(reached().map((m) => header(m.raw, 'Subject'))).toEqual(['Changed again'])
  })
})

describe('the real send', () => {
  it('gives every person their own email with their own name', async () => {
    const people = Array.from({ length: 47 }, (_, i) => ({
      email: `${letters(8)}${i}@example.com`,
      name: i % 5 === 0 ? null : i % 7 === 0 ? `  ` : `${letters(5)} ${letters(6)}`,
    }))
    for (const person of people) await desk.addClient(owner.doctorId, person)
    await desk.addClient(owner.doctorId, { email: 'left@example.com', name: 'Left', revoked: true })
    const id = await tested()
    expect(await start(id, { extraEmails: ['Extra@example.com', people[3]!.email.toUpperCase()] })).toMatchObject({ people: 48 })
    expect(await run(id)).toMatchObject({ state: 'done', counts: { sent: 48, waiting: 0, total: 48 } })

    expect(emails().sort()).toEqual([...people.map((p) => p.email), 'extra@example.com'].sort())
    for (const mail of reached()) {
      expect(mail.to).toHaveLength(1)
      const name = people.find((p) => p.email === mail.to[0])?.name?.trim() || 'there'
      expect(header(mail.raw, 'Subject')).toBe(`News for ${name}`)
      const body = readable(mail.raw)
      expect(body).toContain(`Hi ${name},`)
      expect(body).not.toContain('{{')
      for (const other of people) if (other.email !== mail.to[0]) expect(mail.raw).not.toContain(other.email)
    }
  })

  it.each([
    ['<img src=x onerror=alert(1)>', '&lt;img src=x onerror=alert(1)&gt;'],
    ['Tom & "Jerry"', 'Tom &amp; &quot;Jerry&quot;'],
    ["$& $1 O'Neil", "$&amp; $1 O'Neil"],
  ])('cannot be broken by the name %s', async (name, shown) => {
    await desk.addClient(owner.doctorId, { email: `${letters(9)}@example.com`, name })
    const id = await tested()
    await start(id)
    await run(id)
    expect(readable(reached()[0]!.raw)).toContain(`Hi ${shown},`)
  })

  it('goes to chosen people only', async () => {
    const chosen = await desk.addClient(owner.doctorId, { email: 'asha@example.com' })
    await desk.addClient(owner.doctorId, { email: 'ben@example.com' })
    const id = await tested()
    await start(id, { recipientMode: 'selected', recipientClientIds: [chosen, crypto.randomUUID()] })
    await run(id)
    expect(emails()).toEqual(['asha@example.com'])
  })

  it('says so when there is nobody to send to', async () => {
    const id = await tested()
    await expect(start(id)).rejects.toThrow(/nobody|recipient/i)
  })

  it('does not show the word Subject inside the email', async () => {
    await tested()
    expect(readable(desk.post.caught[0]!.raw).split('\r\n\r\n').slice(1).join()).not.toMatch(/Subject:/)
    expect(readable(desk.post.caught[0]!.raw).match(/^Subject:/gm)).toHaveLength(1)
  })
})

describe('when something goes wrong half way', () => {
  const crowd = async (n: number) => {
    const list = Array.from({ length: n }, (_, i) => `${letters(8)}${i}@example.com`)
    for (const email of list) await desk.addClient(owner.doctorId, { email })
    const id = await tested()
    await start(id)
    return { list, id }
  }

  it('stops when the mailbox refuses, and carries on later without anyone getting it twice', async () => {
    const { list, id } = await crowd(23)
    let sent = 0
    for (let stops = 0; ; stops += 1) {
      const quota = 1 + Math.floor(Math.random() * 9)
      let used = 0
      const at = (['to', 'data', 'end'] as const)[stops % 3]
      desk.post.answer((stage) => (stage === at && ++used > quota ? '451 4.7.1 Ratelimit exceeded' : undefined))
      const result = await run(id)
      sent = reached().length
      expect(result.counts).toMatchObject({ sent, waiting: 23 - sent, refused: 0, unsure: 0 })
      if (result.state === 'done') break
      expect(result).toMatchObject({ state: 'paused' })
      expect(result.reason).toMatch(/refused/i)
      expect((await listCampaigns({ data: { accessToken: owner.accessToken } })).campaigns[0]).toMatchObject({ id, state: 'paused', reason: result.reason })
      expect(stops).toBeLessThan(40)
    }
    expect(emails().sort()).toEqual([...list].sort())
  })

  it('skips an address that does not exist and goes on', async () => {
    const { list, id } = await crowd(6)
    const bad = list[2]
    desk.post.answer((stage, to) => (stage === 'to' && to === bad ? '550 5.1.1 User unknown' : undefined))
    expect(await run(id)).toMatchObject({ state: 'done', counts: { sent: 5, refused: 1 } })
    expect(emails()).not.toContain(bad)
  })

  it('stops when address after address is refused', async () => {
    const { id } = await crowd(12)
    desk.post.answer((stage) => (stage === 'to' ? '550 5.1.1 User unknown' : undefined))
    expect(await run(id)).toMatchObject({ state: 'paused', counts: { refused: 5, waiting: 7 } })
  })

  it('does not send again to a person when the line dropped after their email went over', async () => {
    const { list, id } = await crowd(4)
    let first = true
    desk.post.answer((stage) => (stage === 'end' && first ? ((first = false), 'drop') : undefined))
    expect(await run(id)).toMatchObject({ state: 'paused', counts: { unsure: 1, waiting: 3 } })
    expect(await run(id)).toMatchObject({ state: 'done', counts: { unsure: 1, sent: 3 } })
    expect(emails().sort()).toEqual([...list].sort())
  })

  it('sends once when the same request arrives several times or from two windows', async () => {
    const { list, id } = await crowd(15)
    await Promise.all([run(id), run(id), start(id).catch(() => undefined), run(id)])
    while ((await run(id)).state === 'busy') await new Promise((done) => setTimeout(done, 50))
    expect(emails().sort()).toEqual([...list].sort())
  })
})

describe('the daily limit', () => {
  it('stops at the limit, says when to carry on, and leaves other mail alone', async () => {
    vi.stubEnv('MAIL_CAMPAIGN_DAILY_CAP', '4')
    for (let i = 0; i < 6; i += 1) await desk.addClient(owner.doctorId, { email: `${letters(8)}${i}@example.com` })
    const id = await tested()
    await start(id)
    const stopped = await run(id)
    expect(stopped).toMatchObject({ state: 'paused', counts: { sent: 3, waiting: 3 } })
    expect(stopped.reason).toMatch(/4/)
    expect(stopped.reason).toMatch(/\{\d{4}-\d\d-\d\dT[^}]+\}/)
    await desk.sql(`update public.mail_campaign_people set claimed_at = claimed_at - interval '25 hours'`)
    expect(await run(id)).toMatchObject({ state: 'done', counts: { sent: 6 } })
    expect(new Set(emails()).size).toBe(6)
  })

  it.each([['', 500], ['120', 120], ['0', 0], ['lots', 500], ['-5', 500], ['12.5', 500]])('setting "%s" means %i', async (value, cap) => {
    vi.stubEnv('MAIL_CAMPAIGN_DAILY_CAP', value)
    const { campaignDailyCap } = await import('~/server/campaign-run')
    expect(campaignDailyCap()).toBe(cap)
  })
})

describe("an owner's own mailbox", () => {
  it('is used for their campaigns and does not use up the shared limit', async () => {
    vi.stubEnv('MAIL_CAMPAIGN_DAILY_CAP', '0')
    const theirs = await startPretendMailServer({ user: 'ravi@example.org', pass: 'abcd' })
    const smtp = { host: '127.0.0.1', port: theirs.port, secure: false, user: 'ravi@example.org', pass: 'abcd', from: 'Ravi <ravi@example.org>' }
    const { saveSmtpConfig } = await import('~/server/fd-store')
    const { getSupabaseAdmin } = await import('~/lib/supabase.server')
    await saveSmtpConfig(getSupabaseAdmin()!, owner.doctorId, null, smtp)
    await desk.addClient(owner.doctorId, { email: 'asha@example.com' })
    const id = await tested()
    await start(id)
    expect(await run(id)).toMatchObject({ state: 'done' })
    await theirs.stop()
    expect(desk.post.caught).toHaveLength(0)
    expect(theirs.caught.map((m) => header(m.raw, 'From'))).toEqual(['Ravi <ravi@example.org>', 'Ravi <ravi@example.org>'])
  })
})

describe('who may do this', () => {
  it('keeps one owner away from another owner’s campaign', async () => {
    const other = await desk.addOwner()
    const id = await tested()
    await desk.addClient(other.doctorId, { email: 'asha@example.com' })
    await expect(start(id, {}, other)).rejects.toThrow()
    await expect(batch(id, other)).rejects.toThrow()
    await expect(tested({ campaignId: id }, other)).rejects.toThrow()
    expect((await listCampaigns({ data: { accessToken: other.accessToken } })).campaigns).toEqual([])
  })

  it('refuses an owner whose Email feature is off, and staff', async () => {
    const off = await desk.addOwner({ features: { email: false } })
    await expect(tested({}, off)).rejects.toThrow(/turned off/)
    const staffId = await desk.supa.addUser({ email: `${letters(6)}@staff.example.com`, app: { frontdesk_role: 'staff', frontdesk_doctor_id: owner.doctorId } })
    await expect(tested({}, { ...owner, accessToken: await desk.supa.tokenFor(staffId) })).rejects.toThrow(/staff/i)
    expect(desk.post.caught).toHaveLength(0)
  })
})

describe('the opt-out in every email', () => {
  const linkIn = (raw: string) => {
    const link = header(raw, 'List-Unsubscribe').slice(1, -1)
    expect(readable(raw).replaceAll('&amp;', '&')).toContain(`href="${link}"`)
    expect(link).toMatch(new RegExp(`^${SITE}/unsubscribe\\?t=[0-9a-f-]{36}$`))
    return link
  }

  it('is different for each person, in the email and as the mail app’s own button', async () => {
    for (let i = 0; i < 3; i += 1) await desk.addClient(owner.doctorId, { email: `${letters(8)}@example.com` })
    const id = await tested()
    await start(id)
    await run(id)
    expect(new Set(desk.post.caught.map((m) => linkIn(m.raw))).size).toBe(4)
    expect(desk.post.caught.every((m) => header(m.raw, 'List-Unsubscribe-Post') === 'List-Unsubscribe=One-Click')).toBe(true)
  })

  it('refuses a real send from a computer whose links would not work for others', async () => {
    vi.stubEnv('APP_URL', 'http://localhost:3000')
    await desk.addClient(owner.doctorId, { email: 'asha@example.com' })
    const id = await tested()
    await expect(start(id)).rejects.toThrow(/APP_URL/)
  })
})
