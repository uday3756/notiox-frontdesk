import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantAction, AssistantEvent, AssistantReply } from '~/lib/assistant-actions'
import type { OfferingVisibility } from '~/lib/types'
import { startFrontDesk } from './helpers/front-desk'
import { startPretendServices } from './helpers/pretend-services'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { askAssistant } = await import('~/server/insights')
const { runAssistantAction } = await import('~/server/assistant-actions')
const { getPublicOffering, setOfferingVisibility, upsertOffering, listOfferings } = await import('~/server/catalog')
const { getPublicRequestByOwner, submitPublicRequest } = await import('~/server/practice')
const { getBookingDesk } = await import('~/server/bookings')
const { getStorefront } = await import('~/server/storefront')
const { answerToShare } = await import('~/lib/assistant-actions')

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
  vi.stubEnv('NOTIO_TEAMS_URL', services.url)
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  Object.assign(services.state, { answer: { reply: 'Hello.' }, asked: [], drafts: {}, draftWrites: 0, websiteDown: false })
  await desk.reset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const T = '2026-01-01T00:00:00.000Z'
/** As saved before visibility existed. */
const old = (id: string, title: string, more: object = {}) => ({ id, owner_id: 'o', title, description: null, kind: 'class', created_at: T, updated_at: T, ...more })
const owner = (offerings = [old('f1', 'Focus Sprint'), old('w1', 'Parent Workshop')]) =>
  desk.addOwner({
    features: { offerings: true, storefront: true, clients: true, dashboard: true, calendar: true, email: true },
    notes: JSON.stringify({ __nxfd__: { offerings, storefront: { ownerSlug: 'calm-clinic', lastPublishedAt: null } } }),
  })
async function ask(accessToken: string, text: string, answer: unknown): Promise<AssistantReply> {
  services.state.answer = answer
  let last: AssistantEvent | undefined
  const stream = await askAssistant({ data: { accessToken, messages: [{ role: 'user', content: text }] } } as any)
  for await (const event of stream as AsyncIterable<AssistantEvent>) last = event
  if (last && 'reply' in last) return last.reply
  throw new Error(JSON.stringify(last))
}
const run = (accessToken: string, action: AssistantAction) => runAssistantAction({ data: { accessToken, action } } as any)
const seenBy = async (accessToken: string) =>
  Object.fromEntries((await listOfferings({ data: { accessToken } } as any)).offerings.map((o) => [o.title, o.visibility]))
const visit = (ownerId: string, offeringId: string) => getPublicOffering({ data: { ownerId, offeringId } } as any)
const requestPlace = (ownerId: string, offeringId: string) =>
  submitPublicRequest({ data: { requestId: crypto.randomUUID(), ownerId, offeringId, name: 'Asha', email: 'asha@example.com' } } as any)
const onWebsite = async (accessToken: string) =>
  (await getStorefront({ data: { accessToken } } as any)).site.offerings.map((o: { title: string }) => o.title)

describe('an offering the assistant creates', () => {
  async function create(accessToken: string) {
    const { actions } = await ask(accessToken, 'Create a sleep class', { reply: 'Here it is.', createOffering: { title: 'Sleep Reset' }, shareOffering: [{ title: 'Sleep Reset', to: 'public' }] })
    expect(actions.map((a) => a.kind)).toEqual(['create-offering'])
    return run(accessToken, actions[0]!)
  }

  it('is a draft nobody else can open, and the assistant asks what to do with it', async () => {
    const { accessToken, doctorId } = await owner()
    const made = await create(accessToken)
    expect(made).toMatchObject({ ok: true, note: '“Sleep Reset” is saved as a draft. Only you can see it.', next: { kind: 'share-offering', title: 'Sleep Reset', now: 'draft' } })
    expect(made.next).not.toHaveProperty('to')
    expect(await seenBy(accessToken)).toMatchObject({ 'Sleep Reset': 'draft', 'Focus Sprint': 'public' })
    const id = made.link!.focus!
    await expect(visit(doctorId, id)).rejects.toThrow('Offering not found')
    await expect(getPublicRequestByOwner({ data: { ownerId: doctorId, offeringId: id } } as any)).rejects.toThrow('Offering not found')
    await expect(requestPlace(doctorId, id)).rejects.toThrow('no longer available')
    expect(await onWebsite(accessToken)).toEqual(['Focus Sprint', 'Parent Workshop'])
  })

  it('goes private or public on the owner’s word', async () => {
    const { accessToken, doctorId } = await owner()
    const { next } = await create(accessToken)
    const share = (to: OfferingVisibility) => run(accessToken, { ...next!, to } as AssistantAction)
    const id = (next as { offeringId: string }).offeringId

    const priv = await share('private')
    expect(priv).toMatchObject({ ok: true, note: '“Sleep Reset” is private. Only people with the link can see it.', url: `https://desk.example.com/o/${doctorId}/${id}` })
    expect((await visit(doctorId, id)).offering.title).toBe('Sleep Reset')
    expect(await onWebsite(accessToken)).not.toContain('Sleep Reset')
    await expect(requestPlace(doctorId, id)).resolves.toMatchObject({ reference: expect.stringMatching(/^RQ-/) })

    expect((await share('public')).note).toContain('publish from Website')
    expect(await onWebsite(accessToken)).toContain('Sleep Reset')

    const back = await share('draft')
    expect(back.url).toBeUndefined()
    expect(back.note).toContain('take it off there')
    await expect(visit(doctorId, id)).rejects.toThrow('Offering not found')
    expect(await onWebsite(accessToken)).not.toContain('Sleep Reset')
  })
})

describe('asking for a change later', () => {
  it('shows a card first and changes only that offering', async () => {
    const { accessToken } = await owner()
    const res = await ask(accessToken, 'Make Focus Sprint private', { reply: 'I can do that.', shareOffering: { title: 'Focus Sprint', to: 'private' } })
    expect(res.actions).toEqual([{ kind: 'share-offering', offeringId: 'f1', title: 'Focus Sprint', now: 'public', to: 'private' }])
    expect(await seenBy(accessToken)).toMatchObject({ 'Focus Sprint': 'public' })
    await run(accessToken, res.actions[0]!)
    expect(await seenBy(accessToken)).toEqual({ 'Focus Sprint': 'private', 'Parent Workshop': 'public' })
  })

  it('says when there is nothing to change, or no such offering', async () => {
    const { accessToken } = await owner()
    const same = await ask(accessToken, 'publish the Focus Sprint offering', { reply: 'Ok.', shareOffering: [{ title: 'Focus Sprint', to: 'public' }, { title: 'Yoga', to: 'public' }] })
    expect(same.actions).toEqual([])
    expect(same.reply).toContain('“Focus Sprint” is already public.')
    expect(same.reply).toContain('I could not find an offering called “Yoga”.')
  })

  it('refuses one that is gone, or belongs to someone else', async () => {
    const mine = await owner()
    const other = await owner([old('z9', 'Theirs')])
    const action: AssistantAction = { kind: 'share-offering', offeringId: 'z9', title: 'Theirs', now: 'public', to: 'draft' }
    await expect(run(mine.accessToken, action)).rejects.toThrow('not there any more')
    expect(await seenBy(other.accessToken)).toEqual({ Theirs: 'public' })
  })
})

describe('offerings made by hand', () => {
  it('are public unless saved as a draft, and editing one does not change who sees it', async () => {
    const { accessToken } = await owner([])
    const save = (data: object) => upsertOffering({ data: { accessToken, kind: 'class', ...data } } as any)
    await save({ title: 'Open' })
    const { offering } = await save({ title: 'Quiet', visibility: 'draft' })
    await save({ id: offering.id, title: 'Quiet', description: 'Better words' })
    expect(await seenBy(accessToken)).toEqual({ Open: 'public', Quiet: 'draft' })
    await setOfferingVisibility({ data: { accessToken, id: offering.id, visibility: 'private' } } as any)
    expect(await seenBy(accessToken)).toEqual({ Open: 'public', Quiet: 'private' })
  })

  it('cannot be booked while a draft', async () => {
    const { accessToken } = await owner([old('d1', 'Quiet', { visibility: 'draft' }), old('p1', 'By link', { visibility: 'private' })])
    const { offerings } = await getBookingDesk({ data: { accessToken } } as any)
    expect(offerings.map((o) => o.title)).toEqual(['By link'])
  })
})

it('understands a short typed or spoken answer, and leaves anything longer to the assistant', () => {
  const is = (want: ReturnType<typeof answerToShare>, texts: string[]) => {
    for (const text of texts) expect([text, answerToShare(text)]).toEqual([text, want])
  }
  is('public', ['yes', 'Yes please', 'Yes, make it public.', 'public', 'OK', 'go live', 'Publish it!', 'move it to public'])
  is('private', ['private', 'Make it private', 'yes, private please', 'only by link'])
  is('skip', ['no', 'Skip', 'skip it', 'not now', 'No, keep it as a draft', 'No thanks', 'Later'])
  is(null, ['Yes but change the title first', 'make it private lessons', 'no wait, make it public next week', 'What does private mean?', 'publish it on Monday', ''])
})
