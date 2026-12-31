import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startFrontDesk } from './helpers/front-desk'
import { startPretendServices } from './helpers/pretend-services'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { getStorefront, publishStorefront, saveStorefrontDraft } = await import('~/server/storefront')

const KEY = 'front-desk-and-website-service-1234567890'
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
  vi.stubEnv('NOTIO_TEAMS_URL', services.url)
  vi.stubEnv('NOTIO_TEAMS_KEY', KEY)
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  Object.assign(services.state, { drafts: {}, published: {}, draftWrites: 0, websiteCalls: [], websiteKey: KEY })
  await desk.reset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const call = (fn: unknown, data: object) => (fn as (input: { data: object }) => Promise<any>)({ data })
const open = async () => {
  const { accessToken } = await desk.addOwner({
    features: { storefront: true, offerings: true },
    notes: JSON.stringify({ __nxfd__: { storefront: { ownerSlug: 'calm-clinic', lastPublishedAt: null } } }),
  })
  const { site } = await call(getStorefront, { accessToken })
  return { accessToken, site: { ...site, business: { ...site.business, tagline: 'Calm help' } } }
}

describe('saving and publishing a website', () => {
  it('sends the key with changes only', async () => {
    const me = await open()
    await call(saveStorefrontDraft, me)
    await call(publishStorefront, me)
    expect(services.state.drafts['calm-clinic'].business.tagline).toBe('Calm help')
    expect(services.state.published['calm-clinic'].config.business.tagline).toBe('Calm help')
    const calls = services.state.websiteCalls
    const changes = calls.filter((c) => c.method !== 'GET')
    expect(changes.map((c) => c.path)).toContain('/api/sites/calm-clinic/publish')
    expect(changes.every((c) => c.authorization === `Bearer ${KEY}`)).toBe(true)
    expect(calls.some((c) => c.method === 'GET')).toBe(true)
    expect(calls.filter((c) => c.method === 'GET').every((c) => c.authorization === undefined)).toBe(true)
  })

  it('works with a key that was pasted with a blank at the end', async () => {
    vi.stubEnv('NOTIO_TEAMS_KEY', `${KEY}\n`)
    await call(saveStorefrontDraft, await open())
    expect(services.state.draftWrites).toBeGreaterThan(0)
  })

  it.each([
    ['', 'Front Desk has no key for it'],
    ['another-key-that-is-long-enough-1234567890', 'the two keys are not the same'],
  ])('says so when the key is “%s”, and tries once', async (mine, why) => {
    vi.stubEnv('NOTIO_TEAMS_KEY', mine)
    const me = await open()
    services.state.websiteCalls = []
    const words = `The website service did not accept Front Desk, so your website was not changed. Please tell the NotioX team: ${why}.`
    await expect(call(saveStorefrontDraft, me)).rejects.toThrow(words)
    expect(services.state.websiteCalls.filter((c) => c.method === 'PUT')).toHaveLength(1)
    await expect(call(publishStorefront, me)).rejects.toThrow(words)
    expect(services.state.drafts).toEqual({})
    expect(services.state.published).toEqual({})
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(KEY)
  })

  it('still saves at a website service that asks for no key', async () => {
    services.state.websiteKey = null
    vi.stubEnv('NOTIO_TEAMS_KEY', '')
    await call(saveStorefrontDraft, await open())
    expect(services.state.draftWrites).toBeGreaterThan(0)
    expect(services.state.websiteCalls.every((c) => c.authorization === undefined)).toBe(true)
  })
})
