import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mutateWorkspace } from '~/server/fd-store'
import { SITE, startFrontDesk } from './helpers/front-desk'
import { header, readable } from './helpers/pretend-mail-server'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { createStaff, emailStaffLogin, getStaffSettings, setStaffActive } = await import('~/server/staff')

let desk: Awaited<ReturnType<typeof startFrontDesk>>
type Owner = Awaited<ReturnType<typeof desk.addOwner>>
let owner: Owner

beforeAll(async () => {
  desk = await startFrontDesk()
})
afterAll(() => desk.stop())
beforeEach(async () => {
  desk.useSettings()
  vi.stubEnv('MAIL_FROM_ACCOUNTS', 'accounts@notiolive.com')
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  await desk.reset()
  owner = await desk.addOwner({ name: 'Tom & <Co>' })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const randomEmail = () => `${crypto.randomUUID().slice(0, 13)}@example.com`
const addStaff = async (email = randomEmail(), of = owner) =>
  (await createStaff({ data: { accessToken: of.accessToken, name: 'Ana', email, password: 'typed-by-admin' } })).staff
const send = (staffId: string, of = owner) => emailStaffLogin({ data: { accessToken: of.accessToken, staffId } })
const mails = () => desk.post.caught
const passwordIn = (raw: string) => readable(raw).match(/data-password[^>]*>([^<]+)</)?.[1] ?? 'no password in the email'
const signsIn = async (email: string, password: string) =>
  (
    await fetch(`${desk.supa.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
  ).ok

describe('emailing a staff member their login', () => {
  it('sends the sign-in page, their email and a new password that works', async () => {
    const staff = await addStaff()
    expect(await send(staff.id)).toEqual({ ok: true, sentTo: staff.email })

    expect(mails().map((m) => m.to)).toEqual([[staff.email]])
    const { raw } = mails()[0]!
    expect(header(raw, 'From')).toBe('NotioX <accounts@notiolive.com>')
    expect(header(raw, 'Subject')).toBe('Your Front Desk login for Tom & <Co>')
    const text = readable(raw)
    expect(text).toContain(`${SITE}/login`)
    expect(text).toContain(`${SITE}/auth/forgot`)
    expect(text).toContain(staff.email)
    expect(text).toContain('Tom &amp; &lt;Co&gt;')
    expect(text).not.toContain('typed-by-admin')

    const password = passwordIn(raw)
    expect(password.length).toBeGreaterThanOrEqual(15)
    expect(await signsIn(staff.email, password)).toBe(true)
    expect(await signsIn(staff.email, 'typed-by-admin')).toBe(false)
  })

  it('makes a different password for everybody', async () => {
    for (let i = 0; i < 5; i += 1) await send((await addStaff()).id)
    expect(new Set(mails().map((m) => passwordIn(m.raw))).size).toBe(5)
  })

  it('keeps the password out of the answer, the staff list and the practice record', async () => {
    const staff = await addStaff()
    const answer = await send(staff.id)
    const password = passwordIn(mails()[0]!.raw)
    const [{ notes }] = await desk.sql('select notes from public.doctors where id = $1', [owner.doctorId])
    const list = await getStaffSettings({ data: { accessToken: owner.accessToken } })
    expect(JSON.stringify([answer, notes, list])).not.toContain(password)
  })

  it('goes through NotioX even when the owner saved their own mailbox', async () => {
    await mutateWorkspace(owner.doctorId, (blob) => {
      blob.smtp = { host: '127.0.0.1', port: 1, secure: false, user: 'me@clinic.example', pass: 'x', from: 'me@clinic.example' }
      return { result: null, changed: true }
    })
    expect(await send((await addStaff()).id)).toMatchObject({ ok: true })
  })
})

describe('when the email does not go out', () => {
  it('says so, and names a bad address', async () => {
    const staff = await addStaff()
    desk.post.answer((stage) => (stage === 'to' ? '550 5.1.1 User unknown' : undefined))
    const answer = await send(staff.id)
    expect(answer).toMatchObject({ ok: false })
    expect(answer.ok ? '' : answer.error).toMatch(/refused this address/)
    expect(answer.ok ? '' : answer.error).toMatch(/new password/i)
  })

  it('does not touch the password when email is not set up', async () => {
    const staff = await addStaff()
    vi.stubEnv('SMTP_PASS', '')
    expect(await send(staff.id)).toMatchObject({ ok: false })
    expect(await signsIn(staff.email, 'typed-by-admin')).toBe(true)
  })

  it('waits a minute between two emails to the same person, and keeps the emailed password', async () => {
    const staff = await addStaff()
    await send(staff.id)
    expect(await send(staff.id)).toMatchObject({ ok: false, error: expect.stringMatching(/minute/) })
    expect(mails()).toHaveLength(1)
    expect(await signsIn(staff.email, passwordIn(mails()[0]!.raw))).toBe(true)
    // Somebody else is not held up.
    expect(await send((await addStaff()).id)).toMatchObject({ ok: true })
  })
})

describe('who can be emailed', () => {
  const untouched = async (email: string, password: string) => {
    expect(mails()).toHaveLength(0)
    expect(await signsIn(email, password)).toBe(true)
  }

  it('not a staff member who is turned off', async () => {
    const staff = await addStaff()
    await setStaffActive({ data: { accessToken: owner.accessToken, staffId: staff.id, active: false } })
    await expect(send(staff.id)).rejects.toThrow(/back on/)
    await untouched(staff.email, 'typed-by-admin')
  })

  it('not the staff of another practice', async () => {
    const staff = await addStaff()
    const other = await desk.addOwner()
    await expect(send(staff.id, other)).rejects.toThrow(/not found/)
    await untouched(staff.email, 'typed-by-admin')
  })

  // An owner can write their own practice record, so the staff list alone proves nothing.
  it('not a login that was only written into the staff list', async () => {
    const other = await desk.addOwner()
    const theirStaff = await addStaff(randomEmail(), other)
    const client = await desk.supa.addUser({ email: 'client@example.com', password: 'first-password' })
    for (const [email, userId, password] of [
      [other.email, other.userId, 'first-password'],
      [theirStaff.email, theirStaff.user_id, 'typed-by-admin'],
      ['client@example.com', client, 'first-password'],
    ] as const) {
      await mutateWorkspace(owner.doctorId, (blob) => {
        blob.staff = [{ id: 'forged', user_id: userId, name: 'X', email: owner.email, role: 'staff', active: true, created_at: '' }]
        return { result: null, changed: true }
      })
      await expect(send('forged')).rejects.toThrow(/not found/)
      await untouched(email, password)
    }
  })

  it('only by the owner, not by staff', async () => {
    const staff = await addStaff()
    const token = await desk.supa.tokenFor(staff.user_id)
    await expect(emailStaffLogin({ data: { accessToken: token, staffId: staff.id } })).rejects.toThrow(/Staff logins/)
    await untouched(staff.email, 'typed-by-admin')
  })
})
