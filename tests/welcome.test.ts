import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SITE, startFrontDesk } from './helpers/front-desk'
import { header, readable } from './helpers/pretend-mail-server'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { welcomeNewOwner } = await import('~/server/account')

let desk: Awaited<ReturnType<typeof startFrontDesk>>
beforeAll(async () => {
  desk = await startFrontDesk()
})
afterAll(() => desk.stop())
beforeEach(async () => {
  desk.useSettings()
  vi.stubEnv('MAIL_FROM_ACCOUNTS', 'accounts@notiolive.com')
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  await desk.reset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
const signIn = (accessToken: string) => welcomeNewOwner({ data: { accessToken } })

it('welcomes a new owner once, at the address they sign in with', async () => {
  const owner = await desk.addOwner({ email: 'login@example.com', name: 'Tom & <Co>' })
  await desk.sql(`update public.doctors set email = 'office@example.com'`)
  expect(await signIn(owner.accessToken)).toEqual({ sent: true })
  await desk.sql(`update public.mail_turns set last_at = last_at - interval '1 day'`)
  expect(await signIn(owner.accessToken)).toEqual({ sent: false })

  expect(desk.post.caught.map((m) => m.to[0])).toEqual(['login@example.com'])
  const { raw } = desk.post.caught[0]!
  expect(header(raw, 'From')).toBe('NotioX <accounts@notiolive.com>')
  expect(header(raw, 'Subject')).toBe('Welcome to NotioX Front Desk')
  expect(readable(raw)).toContain('Tom &amp; &lt;Co&gt;')
  expect(readable(raw)).toContain(`${SITE}/dashboard`)
  expect(readable(raw)).not.toContain('first-password')
})

it('sends one even when several sign-ins arrive at the same moment', async () => {
  const owner = await desk.addOwner()
  const answers = await Promise.all(Array.from({ length: 6 }, () => signIn(owner.accessToken)))
  expect(answers.filter((a) => a.sent)).toHaveLength(1)
  expect(desk.post.caught).toHaveLength(1)
})

it('tries again at a later sign-in when the email did not go out', async () => {
  const owner = await desk.addOwner()
  desk.post.answer((stage) => (stage === 'to' ? '451 4.7.1 later' : undefined))
  expect(await signIn(owner.accessToken)).toEqual({ sent: false })
  desk.post.answer(() => undefined)
  await desk.sql(`update public.mail_turns set last_at = last_at - interval '1 hour'`)
  expect(await signIn(owner.accessToken)).toEqual({ sent: true })
})

describe('nobody else gets one', () => {
  it('an owner from before', async () => {
    const owner = await desk.addOwner()
    await desk.sql(`update public.doctors set created_at = now() - interval '15 days'`)
    expect(await signIn(owner.accessToken)).toEqual({ sent: false })
  })
  it('staff, clients and closed Front Desks', async () => {
    const owner = await desk.addOwner({ active: false })
    const staff = await desk.supa.addUser({ email: 'staff@example.com', app: { frontdesk_role: 'staff', frontdesk_doctor_id: owner.doctorId } })
    const client = await desk.addClient(owner.doctorId, { email: 'client@example.com' })
    for (const token of [owner.accessToken, await desk.supa.tokenFor(staff), await desk.supa.tokenFor(client), 'not-a-real-token']) {
      expect(await signIn(token)).toEqual({ sent: false })
    }
    expect(desk.post.caught).toHaveLength(0)
  })
})
