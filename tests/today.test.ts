import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAILBOX, startFrontDesk } from './helpers/front-desk'
import { header, readable } from './helpers/pretend-mail-server'
import { startPretendServices } from './helpers/pretend-services'
import { workspaceOf } from './helpers/workspace'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { getToday, putOffToday, rewordTodayEmail, setOfferingPrice, startTodayEmail, undoOfferingPrice } = await import('~/server/today')
const { decideBookingRequest } = await import('~/server/bookings')
const { sendCampaignBatch } = await import('~/server/email')
const { sendVisitReminder } = await import('~/server/practice')

let desk: Awaited<ReturnType<typeof startFrontDesk>>
let services: Awaited<ReturnType<typeof startPretendServices>>
let owner: Awaited<ReturnType<typeof desk.addOwner>>

beforeAll(async () => {
  desk = await startFrontDesk()
  services = await startPretendServices()
})
afterAll(async () => {
  await services.stop()
  await desk.stop()
})
beforeEach(async () => {
  desk.useSettings()
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  Object.assign(services.state, { answer: {}, asked: [] })
  await desk.reset()
  await desk.sql('truncate public.referral_codes')
  owner = await start({})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
const ALL = { email: true, clients: true, tasks: true, offerings: true, calendar: true, codes: true }
const start = (blob: object, features: Record<string, boolean> = ALL) =>
  desk.addOwner({ email: `owner-${crypto.randomUUID().slice(0, 6)}@example.com`, features, notes: JSON.stringify({ __nxfd__: blob }) })

async function person(name: string, more: { consent?: string; code?: string; days?: number; seen?: number; email?: string } = {}) {
  const email = more.email ?? `${name.split(' ')[0]!.toLowerCase()}@example.com`
  const id = await desk.addClient(owner.doctorId, { email, name })
  await desk.sql('update public.patient_doctor_links set consent_status = $2, referral_code = $3, created_at = $4 where patient_id = $1', [id, more.consent ?? 'granted', more.code ?? null, ago(more.days ?? 90)])
  if (more.seen !== undefined) await desk.sql('update auth.users set last_sign_in_at = $2 where id = $1', [id, ago(more.seen)])
  return id
}
const code = (value: string, active = true) =>
  desk.sql('insert into public.referral_codes (code, doctor_id, active) values ($1, $2, $3)', [value, owner.doctorId, active])

const board = async (who = owner) => getToday({ data: { accessToken: who.accessToken, timeZone: 'Asia/Kolkata' } })
const jobOf = async (kind: string) => (await board()).jobs.find((job) => job.kind === kind) as any
const note = (clientIds: string[], more: object = {}) =>
  startTodayEmail({ data: { accessToken: owner.accessToken, id: crypto.randomUUID(), kind: 'invite', clientIds, subject: 'Still open', message: 'Come and join.\n\nIt is quick.', timeZone: 'Asia/Kolkata', ...more } } as any)
async function send(id: string) {
  for (;;) {
    const result = await sendCampaignBatch({ data: { accessToken: owner.accessToken, campaignId: id } })
    if (result.state !== 'more') return result
  }
}
const sentTo = () => desk.post.caught.map((m) => m.to[0]).sort()

describe('the board', () => {
  it('shows the invites, with the code each person was given', async () => {
    await code('BRIGHT10')
    const [imran, nisha] = [await person('Imran Sheikh', { consent: 'pending', code: 'BRIGHT10', days: 5 }), await person('Nisha Verma', { consent: 'pending', days: 9 })]
    await person('Asha Rao', { seen: 1 })
    const got = await board()
    expect(got.jobs.map((j) => j.kind)).toEqual(['invite'])
    expect((got.jobs[0] as any).people.map((p: any) => p.id).sort()).toEqual([imran, nisha].sort())
    expect(got).toMatchObject({ ownerId: owner.doctorId, brand: 'Calm Clinic', replyTo: owner.email })
    expect(got.clients).toHaveLength(3)
  })

  it('leaves out people who said stop', async () => {
    await code('A')
    await person('Imran Sheikh', { consent: 'pending' })
    await desk.sql('insert into public.mail_opt_outs (email, list) values ($1, $2)', ['imran@example.com', `desk:${owner.doctorId}`])
    expect(await jobOf('invite')).toBeUndefined()
  })

  it('says when nobody could join because no code works', async () => {
    await code('OLD', false)
    await person('Imran Sheikh', { consent: 'pending' })
    expect(await jobOf('invite')).toMatchObject({ needsCode: true })
  })

  it('asks after active people only when they have not signed in for a month either', async () => {
    await person('Asha Rao', { seen: 3 })
    const ravi = await person('Ravi Kumar', { seen: 50 })
    await person('Left Already', { consent: 'revoked' })
    expect((await jobOf('quiet')).people.map((p: any) => p.id)).toEqual([ravi])
  })

  it('still opens when the email records cannot be read', async () => {
    await code('A')
    await person('Imran Sheikh', { consent: 'pending' })
    await desk.supa.db.exec('alter table public.mail_opt_outs rename to hidden_away')
    const got = await board().finally(() => desk.supa.db.exec('alter table public.hidden_away rename to mail_opt_outs'))
    expect(got).toMatchObject({ jobs: [], peopleChecked: false })
    expect(await board()).toMatchObject({ peopleChecked: true })
  })

  it('has no emails to offer when Email is turned off', async () => {
    owner = await start({}, { ...ALL, email: false })
    await code('A')
    await person('Imran Sheikh', { consent: 'pending' })
    await person('Ravi Kumar')
    expect((await board()).jobs).toEqual([])
    await expect(note(['x'])).rejects.toThrow()
  })
})

describe('sending from the board', () => {
  it('writes to each person with their own name and steps, and answers go to the owner', async () => {
    await code('FOCUS')
    const ids = [await person('Imran Sheikh', { consent: 'pending' }), await person('Nisha Verma', { consent: 'pending' })]
    const id = crypto.randomUUID()
    await note(ids, { id })
    expect(desk.post.caught).toEqual([])
    expect((await send(id)).state).toBe('done')
    expect(sentTo()).toEqual(['imran@example.com', 'nisha@example.com'])
    const mail = desk.post.caught.find((m) => m.to[0] === 'imran@example.com')!
    expect(header(mail.raw, 'Reply-To')).toContain(owner.email)
    expect(mail.from).toBe(MAILBOX)
    const text = readable(mail.raw)
    expect(text).toContain('Hi Imran,')
    expect(text).toContain('Type the code FOCUS and press Save.')
    expect(text).toMatch(/Come and join[\s\S]*It is quick[\s\S]*Type the code[\s\S]*Calm Clinic/)
    expect(text).not.toContain('{{')
    // Off the board now.
    expect(await jobOf('invite')).toBeUndefined()
  })

  it('sends one email however often it is asked', async () => {
    await code('FOCUS')
    const ids = [await person('Imran Sheikh', { consent: 'pending' })]
    const id = crypto.randomUUID()
    await Promise.all([note(ids, { id }), note(ids, { id }).catch(() => undefined)])
    await note(ids, { id })
    await send(id)
    await send(id)
    expect(sentTo()).toEqual(['imran@example.com'])
  })

  it('keeps two windows from writing to the same people', async () => {
    await code('FOCUS')
    const ids = [await person('Imran Sheikh', { consent: 'pending' }), await person('Nisha Verma', { consent: 'pending' })]
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()]
    const both = await Promise.allSettled([note(ids, { id: a }), note(ids, { id: b })])
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    await send(both[0]!.status === 'fulfilled' ? a : b)
    expect(sentTo()).toHaveLength(2)
  })

  it('refuses people who are not in the job, and writes only to those chosen', async () => {
    await code('FOCUS')
    const [imran, , asha] = [await person('Imran Sheikh', { consent: 'pending' }), await person('Nisha Verma', { consent: 'pending' }), await person('Asha Rao', { seen: 1 })]
    await expect(note([asha])).rejects.toThrow('Nobody is left')
    const id = crypto.randomUUID()
    await note([imran, asha], { id })
    await send(id)
    expect(sentTo()).toEqual(['imran@example.com'])
    expect((await jobOf('invite')).people).toHaveLength(1)
  })

  it('puts people back on the board when the email could not be made', async () => {
    await code('FOCUS')
    const ids = [await person('Imran Sheikh', { consent: 'pending' })]
    await desk.supa.db.exec('alter table public.fd_email_campaigns rename to hidden_away')
    await expect(note(ids)).rejects.toThrow()
    await desk.supa.db.exec('alter table public.hidden_away rename to fd_email_campaigns')
    expect((await jobOf('invite')).people).toHaveLength(1)
  })

  it('shows each person only their own late work, and cannot be tricked by a title', async () => {
    const [asha, ravi] = [await person('Asha Rao'), await person('Ravi Kumar')]
    await desk.sql('update public.doctors set notes = $2 where id = $1', [
      owner.doctorId,
      JSON.stringify({
        __nxfd__: {
          tasks: [
            { id: 't1', title: 'Breathing <b>{{code}}</b>', due_at: ago(3), status: 'open', created_at: ago(20) },
            { id: 't2', title: 'Journal', due_at: ago(2), status: 'open', created_at: ago(20) },
          ],
          assignments: [
            { id: 'a1', task_id: 't1', client_id: asha, status: 'pending', completed_at: null },
            { id: 'a2', task_id: 't2', client_id: ravi, status: 'pending', completed_at: null },
          ],
        },
      }),
    ])
    const id = crypto.randomUUID()
    await note([asha, ravi], { id, kind: 'overdue' })
    await send(id)
    const text = (to: string) => readable(desk.post.caught.find((m) => m.to[0] === to)!.raw)
    expect(text('asha@example.com')).toContain('Breathing')
    expect(text('asha@example.com')).not.toContain('Journal')
    expect(text('asha@example.com')).not.toContain('<b>{{code}}</b>')
    expect(text('ravi@example.com')).toContain('Journal')
    expect(await board()).toMatchObject({ assignments: { done: 0, total: 2 } })
  })
})

describe('an email that stopped half way', () => {
  it('is a job until everybody has it', async () => {
    await code('FOCUS')
    const ids = [await person('Imran Sheikh', { consent: 'pending' }), await person('Nisha Verma', { consent: 'pending' })]
    const id = crypto.randomUUID()
    await note(ids, { id })
    // Just started: another window may be at it.
    expect((await board()).jobs).toEqual([])
    desk.post.answer((stage) => (stage === 'from' ? '421 4.7.0 too many' : undefined))
    expect((await send(id)).state).toBe('paused')
    const job = await jobOf('stopped')
    expect(job).toMatchObject({ key: `stopped:${id}`, rows: [{ id, subject: 'Still open', progress: '0 of 2 sent, 2 to go' }] })
    expect(job.rows[0].reason).toContain('nobody gets it twice')
    desk.post.answer(() => undefined)
    await send(id)
    expect(sentTo()).toHaveLength(2)
    expect((await board()).jobs).toEqual([])
  })

  it('comes up when the window was closed, and not for ever', async () => {
    await code('FOCUS')
    const id = crypto.randomUUID()
    await note([await person('Imran Sheikh', { consent: 'pending' })], { id })
    const started = (at: string) => desk.sql('update public.fd_email_campaigns set started_at = $1', [at])
    await started(ago(0.1))
    expect(await jobOf('stopped')).toMatchObject({ rows: [{ id, reason: '' }] })
    await started(ago(20))
    expect(await jobOf('stopped')).toBeUndefined()
  })
})

describe('not now', () => {
  it('takes a job off and brings it back', async () => {
    await code('A')
    const imran = await person('Imran Sheikh', { consent: 'pending' })
    const put = (back?: boolean) => putOffToday({ data: { accessToken: owner.accessToken, keys: [`invite:${imran}`], back } })
    await put()
    expect(await jobOf('invite')).toBeUndefined()
    await put(true)
    expect((await jobOf('invite')).people).toHaveLength(1)
  })
})

describe('prices', () => {
  const T = ago(5)
  const offering = (id: string) => ({ id, owner_id: 'o', title: `Class ${id}`, kind: 'group', is_one_to_one: false, visibility: 'public', term: 'monthly', created_at: T, updated_at: T })
  const blob = () => ({
    offerings: [offering('a'), offering('b')],
    plans: [{ id: 'p1', owner_id: 'o', name: 'Monthly', price: { amount: 2500, currency: 'INR' }, created_at: T, updated_at: T }],
    offeringPlanLinks: [{ offering_id: 'a', plan_id: 'p1', created_at: T }],
  })

  it('sets the price it suggested, once, and takes it back', async () => {
    owner = await start(blob())
    const [row] = (await jobOf('prices')).rows
    expect(row).toMatchObject({ id: 'b', suggestion: { like: 'Class a', price: { amount: 2500 } } })
    const set = () => setOfferingPrice({ data: { accessToken: owner.accessToken, offeringId: 'b', newPlan: row.suggestion.newPlan } })
    const [first, second] = [await set(), await set()]
    expect(first).toMatchObject({ price: '₹2,500', undo: { isNew: true } })
    expect(second).toEqual({ price: '₹2,500', undo: null })
    let saved = await workspaceOf(desk, owner.doctorId)
    expect(saved.plans).toHaveLength(2)
    expect(await jobOf('prices')).toBeUndefined()
    await undoOfferingPrice({ data: { accessToken: owner.accessToken, offeringId: 'b', ...first.undo! } })
    saved = await workspaceOf(desk, owner.doctorId)
    expect(saved.plans.map((p: any) => p.id)).toEqual(['p1'])
    expect(saved.offeringPlanLinks).toHaveLength(1)
  })

  it('keeps a plan that was there before when it is taken back', async () => {
    owner = await start(blob())
    const got = await setOfferingPrice({ data: { accessToken: owner.accessToken, offeringId: 'b', planId: 'p1' } })
    await undoOfferingPrice({ data: { accessToken: owner.accessToken, offeringId: 'b', ...got.undo! } })
    expect((await workspaceOf(desk, owner.doctorId)).plans).toHaveLength(1)
  })

  it('says so when the offering or the price is gone', async () => {
    owner = await start(blob())
    const set = (data: object) => setOfferingPrice({ data: { accessToken: owner.accessToken, ...data } } as any)
    await expect(set({ offeringId: 'zz', planId: 'p1' })).rejects.toThrow('not there any more')
    await expect(set({ offeringId: 'b', planId: 'zz' })).rejects.toThrow('not there any more')
  })
})

describe('requests and visits', () => {
  const booking = (more: object) => ({
    id: 'b1', owner_id: 'o', reference: 'RQ-ABC', request_id: 'q', offering_id: 'o1', offering_title: 'First visit', plan_id: null, plan_name: null, session_id: null, session_title: null,
    starts_at: new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 5, 9, 30)).toISOString(), client_id: null, client_name: 'Asha', client_email: 'asha@example.com', amount: 0, currency: 'INR',
    payment_state: 'waived', created_by: { role: 'visitor', name: 'Asha' }, created_at: ago(1), status: 'requested', ...more,
  })
  const decide = (decision: string) => decideBookingRequest({ data: { accessToken: owner.accessToken, bookingId: 'b1', decision } } as any)
  const mail = (more: object = {}) => sendVisitReminder({ data: { accessToken: owner.accessToken, bookingId: 'b1', timeZone: 'Asia/Kolkata', ...more } } as any)

  it('confirms, undoes, and tells the person when asked to, in the owner’s time', async () => {
    owner = await start({ bookings: [booking({})] })
    expect((await jobOf('requests')).rows).toHaveLength(1)
    await decide('confirm')
    expect(desk.post.caught).toEqual([])
    await decide('undo')
    expect((await jobOf('requests')).rows).toHaveLength(1)
    await expect(mail({ about: 'confirmed' })).rejects.toThrow('Confirm the request')
    await decide('confirm')
    await mail({ about: 'confirmed' })
    expect(sentTo()).toEqual(['asha@example.com'])
    expect(readable(desk.post.caught[0]!.raw)).toMatch(/3:00\s?pm/i)
    expect((await workspaceOf(desk, owner.doctorId)).bookings[0].reminder_sent_at).toBeFalsy()
  })

  it('can tell somebody no, with a way to answer', async () => {
    owner = await start({ bookings: [booking({})] })
    await expect(mail({ about: 'declined' })).rejects.toThrow('not declined')
    await decide('decline')
    await expect(mail({ about: 'confirmed' })).rejects.toThrow('Confirm the request')
    await mail({ about: 'declined' })
    expect(readable(desk.post.caught[0]!.raw)).toContain('cannot offer you this place')
    expect(header(desk.post.caught[0]!.raw, 'Reply-To')).toContain(owner.email)
  })

  it('cannot turn an ordinary booking into a request', async () => {
    owner = await start({ bookings: [booking({ reference: 'FD-1', status: 'confirmed' })] })
    await expect(decide('undo')).rejects.toThrow('not a request')
  })

  it('reminds a near visit once', async () => {
    const soon = new Date(Date.now() + 10 * 3_600_000).toISOString()
    owner = await start({ bookings: [booking({ reference: 'FD-1', status: 'confirmed', starts_at: soon })] })
    expect((await jobOf('visits')).rows).toHaveLength(1)
    await mail({ once: true })
    await mail({ once: true })
    expect(desk.post.caught).toHaveLength(1)
    expect(await jobOf('visits')).toBeUndefined()
  })
})

describe('other words', () => {
  beforeEach(() => {
    vi.stubEnv('AI_API_KEY', 'pretend')
    vi.stubEnv('AI_API_URL', `${services.url}/ai`)
  })
  const again = (message = 'Your invite is still open. It takes about a minute.') =>
    rewordTodayEmail({ data: { accessToken: owner.accessToken, kind: 'invite', message } })

  it('come back without the greeting, and nothing is sent', async () => {
    services.state.answer = { message: 'Hi Imran, your place is still waiting for you whenever you are ready.' }
    expect(await again()).toEqual({ message: 'your place is still waiting for you whenever you are ready.' })
    expect(desk.post.caught).toEqual([])
  })

  it('are refused when they make up a price or a link', async () => {
    for (const message of ['Join this week and get 20% off your first month with me.', 'Everything is ready at https://example.com for you now.', 'ok']) {
      services.state.answer = { message }
      await expect(again()).rejects.toThrow('Try again')
    }
  })
})
