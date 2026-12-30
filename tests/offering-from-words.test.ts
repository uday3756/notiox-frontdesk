import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ideaToSave, todayIn } from '~/lib/offering-idea'
import { startFrontDesk } from './helpers/front-desk'
import { startPretendServices } from './helpers/pretend-services'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { draftOffering } = await import('~/server/offering-ideas')
const { listOfferings, upsertOffering } = await import('~/server/catalog')

let desk: Awaited<ReturnType<typeof startFrontDesk>>
let services: Awaited<ReturnType<typeof startPretendServices>>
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
  vi.stubEnv('AI_API_KEY', 'pretend')
  vi.stubEnv('AI_API_URL', `${services.url}/ai`)
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  Object.assign(services.state, { answer: {}, asked: [] })
  await desk.reset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const T = '2026-01-01T00:00:00.000Z'
const plan = { id: 'p1', owner_id: 'o', name: 'Monthly', price: { amount: 2500, currency: 'USD' }, created_at: T, updated_at: T }
const owner = (more: object = {}, blob: object = {}) => desk.addOwner({ features: { offerings: true }, notes: JSON.stringify({ __nxfd__: { offerings: [], plans: [plan], ...blob } }), ...more })
const words = 'Sleep reset, 4 weeks, online, Tuesdays 7pm, ₹3,000'
const answer = { title: 'Sleep reset', description: 'Better nights.', mode: 'online', price: { amount: 3000, currency: 'INR' }, times: [{ day: 'tue', at: '19:00' }], weeks: 4, note: null }
const draft = (accessToken: string, said = words) => draftOffering({ data: { accessToken, words: said, timeZone: 'Asia/Kolkata' } } as any)
const save = (accessToken: string, data: object) => upsertOffering({ data: { accessToken, ...data } } as any)
const all = (accessToken: string) => listOfferings({ data: { accessToken } } as any)

describe('an offering from one sentence', () => {
  it('is filled in without saving anything', async () => {
    const { accessToken } = await owner()
    services.state.answer = answer
    const got = await draft(accessToken)
    expect(got).toMatchObject({ found: true, idea: { title: 'Sleep reset', price: { amount: 3000 }, times: answer.times }, guessed: ['who', 'start', 'length'], note: '' })
    expect((await all(accessToken)).offerings).toEqual([])
    const [system, user] = services.state.asked[0]!
    expect(system!.content).toContain(`Today is ${['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(todayIn('Asia/Kolkata')).getUTCDay()]} ${todayIn('Asia/Kolkata')}`)
    expect(system!.content).toContain('Usual currency: USD')
    expect(user!.content).toBe(words)
  })

  it('says when there is no offering in it, or the AI answers nonsense', async () => {
    const { accessToken } = await owner()
    services.state.answer = { title: '' }
    expect(await draft(accessToken, 'hello')).toEqual({ found: false })
    services.state.answer = 'Sorry, no.'
    await expect(draft(accessToken)).rejects.toThrow('Try again')
  })

  it('is only for an owner who has offerings', async () => {
    services.state.answer = answer
    const { accessToken } = await owner({ features: { offerings: false } })
    await expect(draft(accessToken)).rejects.toThrow('turned off')
    await expect(draft('not-a-real-token')).rejects.toThrow()
    expect(services.state.asked).toEqual([])
  })

  it('is saved once, with its price and sessions, however often the button is pressed', async () => {
    const { accessToken } = await owner()
    services.state.answer = answer
    const got = await draft(accessToken)
    if (!got.found) throw new Error('nothing found')
    const data = { newId: crypto.randomUUID(), visibility: 'public', ...ideaToSave(got.idea) }
    const { offering, url } = await save(accessToken, data)
    await save(accessToken, data)
    expect(url).toContain(offering.id)
    const made = await all(accessToken)
    expect(made.offerings).toMatchObject([{ title: 'Sleep reset', visibility: 'public', mode: 'online', online_url: null, term: 'fixed' }])
    expect(made.plans.map((p) => p.name)).toEqual(['Monthly', 'Sleep reset'])
    expect(made.planLinks).toMatchObject([{ offering_id: offering.id, plan_id: made.plans[1]!.id }])
    expect(made.sessions).toHaveLength(4)
    expect(made.sessions.every((s) => s.offering_id === offering.id && s.google_event_id === null)).toBe(true)
  })

  it('uses a plan that is there already instead of a second one', async () => {
    const { accessToken } = await owner()
    await save(accessToken, { title: 'A', newPlan: { name: 'Monthly', price: { amount: 2500, currency: 'USD' } } })
    await save(accessToken, { title: 'B', planIds: ['p1', 'not-mine'] })
    const made = await all(accessToken)
    expect(made.plans).toHaveLength(1)
    expect(made.planLinks.map((l) => l.plan_id)).toEqual(['p1', 'p1'])
  })

  it('leaves the price and sessions alone when a saved one is edited', async () => {
    const { accessToken } = await owner()
    const { offering } = await save(accessToken, { title: 'A', planIds: ['p1'], sessions: [{ startsAt: '2027-01-05T13:30:00.000Z', endsAt: '2027-01-05T14:30:00.000Z' }] })
    await save(accessToken, { id: offering.id, title: 'A2', sessions: [], newPlan: { name: 'X', price: { amount: 1, currency: 'USD' } } })
    const made = await all(accessToken)
    expect(made.offerings).toMatchObject([{ id: offering.id, title: 'A2' }])
    expect(made.sessions.map((s) => s.title)).toEqual(['A'])
    expect(made.plans).toHaveLength(1)
    await expect(save(accessToken, { title: 'B', mode: 'online', onlineUrl: 'javascript:alert(1)' })).rejects.toThrow('online link')
  })
})
