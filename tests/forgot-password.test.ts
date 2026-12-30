import { createClient } from '@supabase/supabase-js'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAILBOX, startFrontDesk } from './helpers/front-desk'
import { header, readable } from './helpers/pretend-mail-server'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { requestPasswordCode, resetPassword } = await import('~/server/account')

let desk: Awaited<ReturnType<typeof startFrontDesk>>
let printed: string
beforeAll(async () => {
  desk = await startFrontDesk()
})
afterAll(() => desk.stop())
beforeEach(async () => {
  desk.useSettings()
  vi.stubEnv('MAIL_FROM_ACCOUNTS', 'accounts@notiolive.com')
  printed = ''
  for (const kind of ['error', 'warn', 'log'] as const) {
    vi.spyOn(console, kind).mockImplementation((...args) => void (printed += args.map(String).join(' ')))
  }
  await desk.reset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const ask = (email: string) => requestPasswordCode({ data: { email } })
const set = (email: string, code: string, password: string) => resetPassword({ data: { email, code, password } })
const codeFor = async (email: string) => {
  await ask(email)
  return readable(desk.post.caught.at(-1)!.raw).match(/>\s*(\d{6})\s*</)![1]!
}
const canSignIn = async (email: string, password: string) => {
  const { error } = await createClient(desk.supa.url, desk.supa.anonKey, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password })
  return !error
}
const later = (seconds: number) => desk.sql(`update public.mail_turns set last_at = last_at - make_interval(secs => $1)`, [seconds])
const GOOD = 'a long new phrase'

/** An owner, a working staff login, and people who must not get a code here. */
async function everybody() {
  const owner = await desk.addOwner({ email: 'owner@example.com' })
  const staff = await desk.supa.addUser({ email: 'staff@example.com', password: 'first-password', app: { frontdesk_role: 'staff', frontdesk_doctor_id: owner.doctorId } })
  const former = await desk.supa.addUser({ email: 'former@example.com', password: 'first-password', app: { frontdesk_role: 'staff', frontdesk_doctor_id: owner.doctorId } })
  const { mutateWorkspace } = await import('~/server/fd-store')
  await mutateWorkspace(owner.doctorId, (blob) => {
    const person = (user_id: string, active: boolean) => ({ id: user_id, user_id, name: 'S', email: 's', role: 'staff' as const, active, created_at: '' })
    blob.staff = [person(staff, true), person(former, false)]
    return { result: null, changed: true }
  })
  await desk.addOwner({ email: 'closed@example.com', active: false })
  await desk.addClient(owner.doctorId, { email: 'client@example.com' })
  return owner
}

describe('asking for a code', () => {
  it('sends a 6-digit code to an owner and to working staff', async () => {
    await everybody()
    for (const email of ['owner@example.com', ' Staff@Example.com ']) await ask(email)
    expect(desk.post.caught.map((m) => m.to[0])).toEqual(['owner@example.com', 'staff@example.com'])
    for (const mail of desk.post.caught) {
      expect(header(mail.raw, 'From')).toBe('NotioX <accounts@notiolive.com>')
      expect(mail.signedInAs).toBe(MAILBOX)
      expect(header(mail.raw, 'Subject')).toBe('Your Front Desk password reset code')
      expect(readable(mail.raw)).toMatch(/>\s*\d{6}\s*</)
    }
  })

  it('gives the same answer in about the same time to everybody, and never makes a login', async () => {
    await everybody()
    const before = await desk.sql('select count(*)::int as n from auth.users')
    const answers = await Promise.all(
      ['owner@example.com', 'nobody@example.com', 'client@example.com', 'closed@example.com', 'former@example.com'].map(async (email) => {
        const from = performance.now()
        return { answer: await ask(email), ms: performance.now() - from }
      }),
    )
    for (const { answer } of answers) expect(answer).toEqual(answers[0]!.answer)
    const times = answers.map((a) => a.ms)
    expect(Math.max(...times) - Math.min(...times)).toBeLessThan(400)
    expect(desk.post.caught.map((m) => m.to[0])).toEqual(['owner@example.com'])
    expect(desk.supa.authChanges).toEqual(['code owner@example.com'])
    expect(await desk.sql('select count(*)::int as n from auth.users')).toEqual(before)
  })

  it('makes everybody wait a minute, known or not', async () => {
    await desk.addOwner({ email: 'owner@example.com' })
    for (const email of ['owner@example.com', 'nobody@example.com']) {
      const first = await ask(email)
      const second = await ask(email.toUpperCase())
      expect([first.ok, second.ok]).toEqual([true, false])
    }
    expect(desk.post.caught).toHaveLength(1)
    await later(61)
    expect((await ask('owner@example.com')).ok).toBe(true)
    expect(desk.post.caught).toHaveLength(2)
  })

  it('gives the same answer when the email could not go out, and shows no code or address in the log', async () => {
    await desk.addOwner({ email: 'owner@example.com' })
    const unknown = await ask('nobody@example.com')
    desk.post.answer((stage) => (stage === 'to' ? '451 4.7.1 later' : undefined))
    expect(await ask('owner@example.com')).toEqual(unknown)
    const [{ recovery_code }] = await desk.sql(`select recovery_code from auth.users where email = 'owner@example.com'`)
    expect(printed).not.toBe('')
    expect(printed).not.toContain(recovery_code)
    expect(printed).not.toContain('owner@example.com')
  })
})

describe('setting the new password', () => {
  it('works once with the code, signs out everywhere and ends the "change your password" reminder', async () => {
    const owner = await desk.addOwner({ email: 'owner@example.com' })
    const code = await codeFor('owner@example.com')
    expect(await set('Owner@example.com', ` ${code.slice(0, 3)} ${code.slice(3)} `, GOOD)).toEqual({ ok: true })
    expect([await canSignIn('owner@example.com', GOOD), await canSignIn('owner@example.com', 'first-password')]).toEqual([true, false])
    expect((await desk.sql('select password_must_change from public.doctors where id = $1', [owner.doctorId]))[0]).toEqual({ password_must_change: false })
    const old = await fetch(`${desk.supa.url}/auth/v1/user`, { headers: { authorization: `Bearer ${owner.accessToken}` } })
    expect(old.status).toBe(401)
    expect(await set('owner@example.com', code, 'another long phrase')).toMatchObject({ ok: false })
  })

  it.each(['short', '1234567', '', 'password123', 'aaaaaaaaaa', 'owner-owner-1'])('refuses the weak password "%s" and keeps the code usable', async (password) => {
    await desk.addOwner({ email: 'owner@example.com' })
    const code = await codeFor('owner@example.com')
    expect(await set('owner@example.com', code, password)).toMatchObject({ ok: false })
    expect(await canSignIn('owner@example.com', 'first-password')).toBe(true)
    expect(await set('owner@example.com', code, GOOD)).toEqual({ ok: true })
  })

  it('says the same for a wrong code and an unknown person', async () => {
    await desk.addOwner({ email: 'owner@example.com' })
    const code = await codeFor('owner@example.com')
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
    const known = await set('owner@example.com', wrong, GOOD)
    expect(known).toMatchObject({ ok: false })
    expect(await set('nobody@example.com', wrong, GOOD)).toEqual(known)
    expect(await canSignIn('owner@example.com', 'first-password')).toBe(true)
  })

  it('gives nobody new access: a code from the NotioX app does not work here', async () => {
    const owner = await desk.addOwner({ email: 'owner@example.com' })
    await desk.addClient(owner.doctorId, { email: 'client@example.com' })
    await desk.addOwner({ email: 'closed@example.com', active: false })
    for (const email of ['client@example.com', 'closed@example.com']) {
      await desk.sql(`update auth.users set password = 'first-password', recovery_code = '123456' where email = $1`, [email])
      expect(await set(email, '123456', GOOD)).toMatchObject({ ok: false })
      expect(await canSignIn(email, GOOD)).toBe(false)
    }
  })

  it('stops guessing', async () => {
    await desk.addOwner({ email: 'owner@example.com' })
    const code = await codeFor('owner@example.com')
    for (let i = 0; i < 12; i += 1) await set('owner@example.com', String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0'), GOOD)
    expect(await set('owner@example.com', code, GOOD)).toMatchObject({ ok: false, error: expect.stringMatching(/too many/i) })
    expect(await canSignIn('owner@example.com', GOOD)).toBe(false)
  })
})
