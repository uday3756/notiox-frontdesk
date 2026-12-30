import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantAction, AssistantEvent, AssistantReply } from '~/lib/assistant-actions'
import { startFrontDesk } from './helpers/front-desk'
import { startPretendServices } from './helpers/pretend-services'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { askAssistant } = await import('~/server/insights')
const { runAssistantAction } = await import('~/server/assistant-actions')
const { deleteOffering, deletePlan, deleteSection, deleteSession, getPublicOffering, listOfferings, setOfferingVisibility, upsertOffering, upsertPlan } =
  await import('~/server/catalog')
const { deleteForGood, listBin, restoreBinEntry } = await import('~/server/bin')
const { getStorefront, saveStorefrontDraft } = await import('~/server/storefront')
const { asksToBringBack, asksWhatToBringBack, saysUndo } = await import('~/lib/assistant-actions')
const { putPartBack, removedSiteParts } = await import('~/lib/bin')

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
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const T = '2026-01-01T00:00:00.000Z'
const offering = (id: string, title: string, more: object = {}) => ({ id, owner_id: 'o', title, description: null, kind: 'class', created_at: T, updated_at: T, ...more })
const plan = (id: string, name: string) => ({ id, owner_id: 'o', name, price: { amount: 4500, currency: 'INR' }, created_at: T, updated_at: T })
const session = (id: string, offering_id: string, section_id: string | null, more: object = {}) => ({
  id, offering_id, section_id, title: `Session ${id}`, starts_at: '2027-02-01T10:00:00.000Z', ends_at: null, location: null, meeting_url: null, google_event_id: null, created_at: T, ...more,
})
const catalog = () => ({
  offerings: [offering('a1', 'Adult ADHD Starter', { offering_code: 'ADHD-1' }), offering('f1', 'Focus Sprint'), offering('w1', 'Parent Workshop')],
  plans: [plan('p1', 'Monthly'), plan('p2', 'Single')],
  offeringPlanLinks: [
    { offering_id: 'a1', plan_id: 'p1', created_at: T },
    { offering_id: 'a1', plan_id: 'p2', created_at: T },
    { offering_id: 'f1', plan_id: 'p1', created_at: T },
  ],
  offeringSections: [{ id: 's1', offering_id: 'a1', title: 'Week one', description: null, created_at: T }],
  offeringSessions: [session('x1', 'a1', 's1'), session('x2', 'a1', null, { google_event_id: 'g' }), session('x3', 'f1', null)],
  storefront: { ownerSlug: 'calm-clinic', lastPublishedAt: null as string | null },
})
const owner = (more: object = {}, features: object = {}) =>
  desk.addOwner({
    features: { offerings: true, storefront: true, clients: true, dashboard: true, calendar: true, email: true, ...features },
    notes: JSON.stringify({ __nxfd__: { ...catalog(), ...more } }),
  })
const call = (fn: unknown, data: object) => (fn as (input: { data: object }) => Promise<any>)({ data })
const all = async (accessToken: string) => {
  const { offerings, sections, sessions, plans, planLinks } = await call(listOfferings, { accessToken })
  const byName = (rows: any[], key: string) => [...rows].sort((a, b) => String(a[key]).localeCompare(String(b[key])))
  return {
    offerings,
    plans,
    sections,
    sessions: byName(sessions, 'id'),
    links: planLinks.map((l: any) => `${l.offering_id}-${l.plan_id}`).sort(),
  }
}
const binOf = async (accessToken: string) => (await call(listBin, { accessToken })).entries as { id: string; title: string; detail: string; kind: string }[]
const titles = async (accessToken: string) => (await binOf(accessToken)).map((e) => e.title)

describe('deleting and undoing', () => {
  it('puts every kind of thing back exactly as it was', async () => {
    const { accessToken, doctorId } = await owner()
    const before = await all(accessToken)
    const cases = [
      [deleteOffering, 'a1', 'Adult ADHD Starter', 'Offering with 1 section and 2 sessions'],
      [deletePlan, 'p1', 'Monthly', 'Plan on 2 offerings'],
      [deleteSection, 's1', 'Week one', 'Section of “Adult ADHD Starter”'],
      [deleteSession, 'x1', 'Session x1', 'Session of “Adult ADHD Starter”'],
    ] as const
    for (const [remove, id, title, detail] of cases) {
      const done = await call(remove, { accessToken, id })
      expect(done.note).toContain(`“${title}” is in the Bin.`)
      expect(await all(accessToken)).not.toEqual(before)
      expect(await binOf(accessToken)).toMatchObject([{ id: done.binId, title, detail }])
      if (id === 'a1') await expect(call(getPublicOffering, { ownerId: doctorId, offeringId: 'a1' })).rejects.toThrow('Offering not found')
      expect((await call(restoreBinEntry, { accessToken, id: done.binId })).note).toBe(`“${title}” is back.`)
      expect(await all(accessToken)).toEqual(before)
      expect(await binOf(accessToken)).toEqual([])
    }
    await expect(call(getPublicOffering, { ownerId: doctorId, offeringId: 'a1' })).resolves.toBeTruthy()
  })

  it('joins everything up again whatever order it comes back in', async () => {
    const { accessToken } = await owner()
    const before = await all(accessToken)
    const ids: Record<string, string> = {}
    for (const [remove, id] of [[deleteSession, 'x1'], [deleteSection, 's1'], [deletePlan, 'p1'], [deleteOffering, 'a1'], [deletePlan, 'p2'], [deleteOffering, 'f1']] as const) {
      ids[id] = (await call(remove, { accessToken, id })).binId
    }
    const back = (id: string) => call(restoreBinEntry, { accessToken, id: ids[id] })
    await expect(back('s1')).rejects.toThrow('It belongs to “Adult ADHD Starter”, which is in the Bin too. Bring that back first.')
    for (const id of ['p1', 'f1', 'a1', 'x1', 's1', 'p2']) await back(id)
    const after = await all(accessToken)
    const sorted = (x: typeof before) => ({ ...x, offerings: x.offerings.map((o: any) => o.id).sort(), plans: x.plans.map((p: any) => p.id).sort() })
    expect(sorted(after)).toEqual(sorted(before))
  })

  it('says what stays behind, and is calm about a second press', async () => {
    const { accessToken } = await owner({
      bookings: [{ id: 'b1', offering_id: 'a1', status: 'confirmed', starts_at: '2099-01-01T10:00:00.000Z' }],
      storefront: { ownerSlug: 'calm-clinic', lastPublishedAt: T },
    })
    const twice = await Promise.all([call(deleteOffering, { accessToken, id: 'a1' }), call(deleteOffering, { accessToken, id: 'a1' })])
    const done = twice.find((d) => d.binId)
    expect(done.note).toBe('“Adult ADHD Starter” is in the Bin. 1 booking for it stays in Bookings. Publish from Website to take it off your live website too.')
    expect(twice.find((d) => !d.binId).note).toBe('That is already gone.')
    expect(await titles(accessToken)).toEqual(['Adult ADHD Starter'])
    expect((await call(deleteSession, { accessToken, id: 'x3' })).note).not.toContain('Google')
  })

  it('comes back without a code that is used by another offering now', async () => {
    const { accessToken } = await owner()
    const { binId } = await call(deleteOffering, { accessToken, id: 'a1' })
    await call(upsertOffering, { accessToken, title: 'New starter', offeringCode: 'adhd-1' })
    expect((await call(restoreBinEntry, { accessToken, id: binId })).note).toContain('so it came back without a code')
    const { offerings } = await all(accessToken)
    expect(offerings.filter((o: any) => o.offering_code?.toLowerCase() === 'adhd-1')).toHaveLength(1)
  })

  it('is not undone by another save that started earlier', async () => {
    const { accessToken } = await owner()
    await Promise.all([
      call(deleteOffering, { accessToken, id: 'a1' }),
      call(upsertPlan, { accessToken, name: 'Term', price: { amount: 1, currency: 'INR' } }),
    ])
    const { offerings, plans } = await all(accessToken)
    expect(offerings.map((o: any) => o.id)).toEqual(['f1', 'w1'])
    expect(plans.map((p: any) => p.name)).toContain('Term')
    expect(await titles(accessToken)).toEqual(['Adult ADHD Starter'])
  })
})

describe('what stays in the Bin', () => {
  it('goes for good after 30 days, or when the owner says so', async () => {
    const { accessToken } = await owner()
    const { binId } = await call(deleteOffering, { accessToken, id: 'a1' })
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 29 * 86_400_000 })
    expect(await titles(accessToken)).toEqual(['Adult ADHD Starter'])
    await call(deletePlan, { accessToken, id: 'p2' })
    vi.setSystemTime(Date.now() + 2 * 86_400_000)
    expect(await titles(accessToken)).toEqual(['Single'])
    await expect(call(restoreBinEntry, { accessToken, id: binId })).rejects.toThrow('not in the Bin any more')
    const [left] = await binOf(accessToken)
    await call(deleteForGood, { accessToken, ids: [left!.id] })
    expect(await binOf(accessToken)).toEqual([])
  })

  it('takes the parts of an offering that is gone for good with it', async () => {
    const { accessToken } = await owner()
    await call(deleteSession, { accessToken, id: 'x1' })
    const { binId } = await call(deleteOffering, { accessToken, id: 'a1' })
    await call(deleteForGood, { accessToken, ids: [binId] })
    expect(await binOf(accessToken)).toEqual([])
  })

  it('is each owner’s own, and follows what the account can use', async () => {
    const mine = await owner()
    const other = await owner()
    const { binId } = await call(deleteOffering, { accessToken: mine.accessToken, id: 'a1' })
    expect(await binOf(other.accessToken)).toEqual([])
    await expect(call(restoreBinEntry, { accessToken: other.accessToken, id: binId })).rejects.toThrow('not in the Bin any more')
    await call(deleteForGood, { accessToken: other.accessToken, ids: [binId] })
    expect(await titles(mine.accessToken)).toEqual(['Adult ADHD Starter'])
  })
})

describe('the website', () => {
  const open = async (accessToken: string) => (await call(getStorefront, { accessToken })).site
  const save = (accessToken: string, was: any, site: any) => call(saveStorefrontDraft, { accessToken, was, site })

  it('keeps a deleted page and section, and puts them back where they were', async () => {
    const { accessToken } = await owner()
    const site = await open(accessToken)
    const home = site.pages[0]
    const extra = { slug: 'about', title: 'About', order: 1, isHome: false, showInNav: true, sections: [{ ...structuredClone(home.sections.at(-1)), id: 'contact-about' }] }
    const first = (await save(accessToken, site, { ...site, pages: [home, extra] })).site
    expect(await binOf(accessToken)).toEqual([])

    const gone = home.sections[1]
    const less = { ...first, pages: [{ ...first.pages[0], sections: first.pages[0].sections.filter((s: any) => s.id !== gone.id) }] }
    await save(accessToken, first, less)
    const bin = await binOf(accessToken)
    expect(bin.map((e) => e.kind).sort()).toEqual(['site-page', 'site-section'])
    expect((await open(accessToken)).pages).toHaveLength(1)

    for (const entry of bin) expect((await call(restoreBinEntry, { accessToken, id: entry.id })).note).toContain('is back in your website draft')
    const again = await open(accessToken)
    expect(again.pages.map((p: any) => p.slug)).toEqual(first.pages.map((p: any) => p.slug))
    expect(again.pages[0].sections.map((s: any) => s.id)).toEqual(first.pages[0].sections.map((s: any) => s.id))
    expect(again.pages[1].sections).toEqual(first.pages[1].sections)
    expect(await binOf(accessToken)).toEqual([])
  })

  it('goes into the open draft, and waits in the Bin until that is saved', async () => {
    const { accessToken } = await owner()
    const site = await open(accessToken)
    const less = { ...site, pages: [{ ...site.pages[0], sections: site.pages[0].sections.slice(1) }] }
    const saved = (await save(accessToken, site, less)).site
    const [entry] = await binOf(accessToken)
    const back = await call(restoreBinEntry, { accessToken, id: entry!.id, site: saved })
    expect(back.site.pages[0].sections[0].id).toBe(site.pages[0].sections[0].id)
    expect(await titles(accessToken)).toHaveLength(1)
    await save(accessToken, saved, back.site)
    expect(await binOf(accessToken)).toEqual([])
  })

  it('loses nothing when the draft cannot be saved', async () => {
    const { accessToken } = await owner()
    const site = await open(accessToken)
    const less = { ...site, pages: [{ ...site.pages[0], sections: site.pages[0].sections.slice(1) }] }
    services.state.websiteDown = true
    await expect(save(accessToken, site, less)).rejects.toThrow()
    services.state.websiteDown = false
    await save(accessToken, site, less)
    expect(await binOf(accessToken)).toHaveLength(1)
  })

  it('gives an offering its website price and place back, also after it was a draft', async () => {
    const { accessToken } = await owner()
    const site = await open(accessToken)
    const priced = {
      ...site,
      offerings: site.offerings.map((o: any) => (o.id === 'f1' ? { ...o, price: { amount: 999, currency: 'INR', unit: 'class' }, badge: 'Popular', category: 'Focus' } : o)),
      pages: site.pages.map((p: any) => ({ ...p, sections: p.sections.map((s: any) => (s.type === 'offerings' ? { ...s, selection: { mode: 'selected', ids: ['f1', 'w1'] } } : s)) })),
    }
    const picked = (s: any) => s.pages[0].sections.find((x: any) => x.type === 'offerings').selection.ids
    const { site: first } = await save(accessToken, site, priced)
    const mine = (s: any) => s.offerings.find((o: any) => o.id === 'f1')
    expect(mine(first)).toMatchObject({ badge: 'Popular', price: { amount: 999 } })

    const { binId } = await call(deleteOffering, { accessToken, id: 'f1' })
    const without = await open(accessToken)
    expect([mine(without), picked(without)]).toEqual([undefined, ['w1']])
    expect((await call(restoreBinEntry, { accessToken, id: binId })).note).toBe('“Focus Sprint” is back. To show it on your website again, publish from Website.')
    const again = await open(accessToken)
    expect(mine(again)).toEqual(mine(first))
    expect(picked(again).sort()).toEqual(['f1', 'w1'])

    await call(setOfferingVisibility, { accessToken, id: 'f1', visibility: 'draft' })
    expect(mine(await open(accessToken))).toBeUndefined()
    await call(setOfferingVisibility, { accessToken, id: 'f1', visibility: 'public' })
    expect(mine(await open(accessToken))).toEqual(mine(first))
  })

  it('knows a renamed page from a deleted one', async () => {
    const { accessToken } = await owner()
    const site = await open(accessToken)
    const page = site.pages[0]
    expect(removedSiteParts(site, { ...site, pages: [{ ...page, slug: 'start', title: 'Start' }] })).toEqual([])
    const other = { slug: 'about', title: 'About', order: 1, isHome: false, showInNav: true, sections: [] }
    const two = { ...site, pages: [page, other] }
    const [part] = removedSiteParts(two, site)
    expect(part).toMatchObject({ kind: 'site-page', index: 1 })
    expect(putPartBack(site, part!)!.site.pages.map((p) => p.slug)).toEqual([page.slug, 'about'])
    expect(putPartBack(two, part!)).toBeNull()
    // Undo straight after makes it the home page again. Later, from the Bin, it does not take over.
    const [home] = removedSiteParts(two, { ...two, pages: [{ ...other, isHome: true }] })
    const left = { ...two, pages: [{ ...other, isHome: true, order: 0 }] }
    expect(putPartBack(left, home!, true)!.site.pages.map((p) => [p.slug, p.isHome])).toEqual([[page.slug, true], ['about', false]])
    expect(putPartBack(left, home!)!.site.pages.map((p) => [p.slug, p.isHome])).toEqual([[page.slug, false], ['about', true]])
  })
})

describe('the assistant', () => {
  async function ask(accessToken: string, text: string, answer: unknown): Promise<AssistantReply> {
    services.state.answer = answer
    let last: AssistantEvent | undefined
    const stream = await askAssistant({ data: { accessToken, messages: [{ role: 'user', content: text }] } } as any)
    for await (const event of stream as AsyncIterable<AssistantEvent>) last = event
    if (last && 'reply' in last) return last.reply
    throw new Error(JSON.stringify(last))
  }
  const run = (accessToken: string, action: AssistantAction) => call(runAssistantAction, { accessToken, action })

  it('moves an offering to the Bin, can undo it, and can be asked for it later', async () => {
    const { accessToken } = await owner()
    const before = await all(accessToken)
    const { actions } = await ask(accessToken, 'Remove Adult ADHD Starter', { reply: 'Sure.' })
    const done = await run(accessToken, actions[0]!)
    expect(done).toMatchObject({ ok: true, binned: [expect.any(String)] })
    await call(restoreBinEntry, { accessToken, id: done.binned[0] })
    expect(await all(accessToken)).toEqual(before)

    await run(accessToken, actions[0]!)
    // Named by the owner, so the card comes even when the model offers to make a new one.
    const asked = await ask(accessToken, 'Bring back Adult ADHD Starter', { reply: 'Here it is.', createOffering: { title: 'Adult ADHD Starter' } })
    expect(asked.actions).toMatchObject([{ kind: 'bring-back', title: 'Adult ADHD Starter' }])
    expect(JSON.stringify(services.state.asked.at(-1))).toContain('BIN (deleted')
    expect(await run(accessToken, asked.actions[0]!)).toMatchObject({ ok: true, link: { to: '/offerings', focus: 'a1' } })
    expect(await all(accessToken)).toEqual(before)
  })

  it('asks which one when it is not said, and does not guess', async () => {
    const { accessToken } = await owner()
    await call(deletePlan, { accessToken, id: 'p1' })
    await call(deleteOffering, { accessToken, id: 'f1' })
    expect(await ask(accessToken, 'Bring back what I deleted', { reply: 'Hm.' })).toMatchObject({
      actions: [],
      choices: ['Bring back Focus Sprint', 'Bring back Monthly'],
    })
    expect((await ask(accessToken, 'Restore Yoga please, from the bin', { reply: 'Ok', bringBack: ['Yoga'] })).reply).toContain('I could not find “Yoga” in the Bin.')
    expect((await ask(accessToken, 'What is on this week?', { reply: 'Two sessions.', bringBack: ['Monthly'] })).actions).toEqual([])
  })

  it('puts a website section it deletes in the Bin', async () => {
    const { accessToken } = await owner()
    const { site } = await call(getStorefront, { accessToken })
    const gone = site.pages[0].sections[1]
    const { actions } = await ask(accessToken, 'Delete that section from my website', { reply: 'Ok', edits: { removeSections: [{ page: site.pages[0].slug, sectionId: gone.id }] } })
    const done = await run(accessToken, actions[0]!)
    expect(done).toMatchObject({ ok: true, note: expect.stringContaining('What it deleted is in the Bin.'), binned: [expect.any(String)] })
    await call(restoreBinEntry, { accessToken, id: done.binned[0] })
    expect((await call(getStorefront, { accessToken })).site.pages[0].sections.map((s: any) => s.id)).toEqual(site.pages[0].sections.map((s: any) => s.id))
  })

  it('reads short words the way people mean them', () => {
    for (const yes of ['Undo', 'undo that', 'Oops, undo', 'bring it back', 'please put it back', 'restore that please']) expect([yes, saysUndo(yes)]).toEqual([yes, true])
    for (const no of ['undo the colours', 'bring back Focus Sprint', 'back', 'who came back?']) expect([no, saysUndo(no)]).toEqual([no, false])
    for (const no of ['Who should I get back to?', 'Give me feedback', 'Do not restore it', 'What came back this month?']) expect([no, asksToBringBack(no)]).toEqual([no, false])
    expect(asksWhatToBringBack('Put the photo of our team back in the banner on the home page')).toBe(false)
  })
})
