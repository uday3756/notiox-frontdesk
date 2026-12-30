import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAILBOX, SITE, startFrontDesk } from './helpers/front-desk'
import { header, readable, startPretendMailServer } from './helpers/pretend-mail-server'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { sendIntakeForm, sendVisitReminder } = await import('~/server/practice')
const { testPlatformMail } = await import('~/server/catalog')
const { saveSmtpSettings } = await import('~/server/data')
const { mutateWorkspace } = await import('~/server/fd-store')

let desk: Awaited<ReturnType<typeof startFrontDesk>>
let owner: Awaited<ReturnType<typeof desk.addOwner>>
beforeAll(async () => {
  desk = await startFrontDesk()
})
afterAll(() => desk.stop())
beforeEach(async () => {
  desk.useSettings()
  vi.stubEnv('MAIL_FROM_UPDATES', 'updates@notiolive.com')
  vi.stubEnv('MAIL_FROM_ACCOUNTS', 'accounts@notiolive.com')
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  await desk.reset()
  owner = await desk.addOwner({ features: { email: true, clients: true, offerings: true } })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function booking(email: string) {
  await mutateWorkspace(owner.doctorId, (blob) => {
    blob.bookings = [{
      id: 'b1', owner_id: owner.doctorId, reference: 'R1', request_id: 'q', offering_id: 'o1', offering_title: 'First visit',
      plan_id: null, plan_name: null, session_id: null, session_title: null, starts_at: '2027-01-05T04:30:00Z',
      client_id: 'c', client_name: 'Asha', client_email: email, amount: 0, currency: 'INR', payment_state: 'waived',
      created_by: { role: 'owner', name: 'x' }, created_at: '2026-12-30T00:00:00Z',
    }]
    return { result: null, changed: true }
  })
}
const token = () => ({ accessToken: owner.accessToken })

describe('one-off emails leave from the help mailbox as NotioX', () => {
  it('intake form', async () => {
    const clientId = await desk.addClient(owner.doctorId, { email: 'asha@example.com' })
    const result = await sendIntakeForm({ data: { ...token(), clientId } })
    expect(result).toMatchObject({ mailed: true })
    expect(desk.post.caught[0]).toMatchObject({ to: ['asha@example.com'], from: MAILBOX })
    expect(header(desk.post.caught[0]!.raw, 'From')).toBe('NotioX <notiohelp@notiolive.com>')
    expect(readable(desk.post.caught[0]!.raw)).toContain(`${SITE}/intake/`)
  })

  it('visit reminder', async () => {
    await booking('asha@example.com')
    expect(await sendVisitReminder({ data: { ...token(), bookingId: 'b1' } })).toEqual({ ok: true })
    expect(desk.post.caught[0]).toMatchObject({ to: ['asha@example.com'], from: MAILBOX })
    expect(readable(desk.post.caught[0]!.raw)).toContain('First visit')
  })

  it('mail test', async () => {
    expect(await testPlatformMail({ data: { ...token(), to: 'me@example.com' } })).toMatchObject({ ok: true })
    expect(readable(desk.post.caught[0]!.raw)).not.toMatch(/resend/i)
  })
})

describe('when no mailbox is set up, nobody is told that an email went out', () => {
  beforeEach(() => vi.stubEnv('SMTP_PASS', ''))

  it('intake form', async () => {
    const clientId = await desk.addClient(owner.doctorId, { email: 'asha@example.com' })
    expect(await sendIntakeForm({ data: { ...token(), clientId } })).toMatchObject({ mailed: false, url: expect.stringContaining('/intake/') })
  })
  it('visit reminder', async () => {
    await booking('asha@example.com')
    await expect(sendVisitReminder({ data: { ...token(), bookingId: 'b1' } })).rejects.toThrow()
  })
  it('mail test', async () => {
    expect(await testPlatformMail({ data: { ...token(), to: 'me@example.com' } })).toMatchObject({ ok: false })
  })
})

describe("an owner's own mailbox", () => {
  it('is tested when it is saved, and then used', async () => {
    const theirs = await startPretendMailServer({ user: 'ravi@example.org', pass: 'abcdefgh' })
    const saved = await saveSmtpSettings({
      data: { ...token(), host: '127.0.0.1', port: theirs.port, user: 'ravi@example.org', pass: 'abcd efgh', testTo: 'me@example.com' },
    })
    expect(saved.test).toMatchObject({ ok: true })
    expect(JSON.stringify(saved)).not.toContain('abcdefgh')
    await booking('asha@example.com')
    await sendVisitReminder({ data: { ...token(), bookingId: 'b1' } })
    await theirs.stop()
    expect(theirs.caught.map((m) => m.to[0])).toEqual(['me@example.com', 'asha@example.com'])
    expect(desk.post.caught).toHaveLength(0)
  })

  it('says why when the password is wrong', async () => {
    const theirs = await startPretendMailServer({ user: 'ravi@example.org', pass: 'right' })
    const saved = await saveSmtpSettings({
      data: { ...token(), host: '127.0.0.1', port: theirs.port, user: 'ravi@example.org', pass: 'wrong', testTo: 'me@example.com' },
    })
    await theirs.stop()
    expect(saved.test).toMatchObject({ ok: false, error: expect.stringMatching(/sign-in/) })
  })
})
