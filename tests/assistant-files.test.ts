import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantAction, AssistantEvent, AssistantReply } from '~/lib/assistant-actions'
import { startFrontDesk } from './helpers/front-desk'
import { startPretendServices } from './helpers/pretend-services'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { askAssistant } = await import('~/server/insights')
const { runAssistantAction } = await import('~/server/assistant-actions')
const { startMediaUpload, discardMediaUpload } = await import('~/server/storefront-media')
const { wavFrom } = await import('~/lib/voice-wav')
const { transcribeVoice } = await import('~/server/voice')
const { kindOfFile, videoBitsFor, MAX_STORED_BYTES } = await import('~/lib/media-files')
const { defaultSiteConfig, defaultSection } = await import('~/lib/site-config')
const { talksAboutFiles } = await import('~/lib/media-places')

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
  Object.assign(services.state, { answer: { reply: 'Sure.' }, asked: [], drafts: {}, draftWrites: 0, websiteDown: false })
  Object.assign(desk.supa.storage, { asked: [], bucket: null })
  await desk.reset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const T = '2026-01-01T00:00:00.000Z'
const offering = (id: string, title: string, more: object = {}) => ({
  id, owner_id: 'o', title, description: 'Kept words', kind: 'class', image_url: null, gallery_urls: [], is_one_to_one: false,
  mode: 'onsite', place: 'Studio 2', online_url: null, offering_code: null, starts_on: null, ends_on: null, term: null,
  created_at: T, updated_at: T, ...more,
})

async function owner(features: Record<string, boolean> = { offerings: true, storefront: true, email: true, clients: true }) {
  const notes = JSON.stringify({
    __nxfd__: {
      topics: [], tasks: [], assignments: [], offerings: [offering('f1', 'Focus Sprint', { image_url: 'https://old.example.com/a.jpg' })],
      storefront: { ownerSlug: 'calm-clinic', lastPublishedAt: null },
    },
  })
  return desk.addOwner({ features, notes })
}
/** A home page with an empty banner and a photo section, and an About page. */
function website(bannerPhoto?: string) {
  const site = defaultSiteConfig({ ownerSlug: 'calm-clinic', businessName: 'Calm Clinic', contactEmail: 'a@example.com' })
  const media = bannerPhoto ? { media: { type: 'image' as const, url: bannerPhoto, alt: 'Old' } } : {}
  const page = (slug: string, title: string, order: number, sections: any[]) => ({ slug, title, order, isHome: order === 0, showInNav: true, sections })
  services.state.drafts['calm-clinic'] = {
    ...site,
    pages: [
      page('home', 'Home', 0, [{ ...defaultSection('hero', 'h1'), ...media }, defaultSection('contact', 'c1')]),
      page('about', 'About', 1, [defaultSection('imageText', 'i1')]),
    ],
  }
}
const draft = () => services.state.drafts['calm-clinic']
const section = (id: string) => draft().pages.flatMap((p: any) => p.sections).find((s: any) => s.id === id)
const file = (doctorId: string, name = 'studio', type: 'image' | 'video' = 'image') => ({
  type, name, path: `${doctorId}/${name}`, url: `${desk.supa.url}/storage/v1/object/public/storefront-media/${doctorId}/${name}`,
})
async function ask(accessToken: string, text: string, more: object): Promise<AssistantReply> {
  let last: AssistantEvent | undefined
  for await (const event of (await askAssistant({ data: { accessToken, messages: [{ role: 'user', content: text }], filesAreNew: true, ...more } } as any)) as any) last = event
  if (last && 'reply' in last) return last.reply
  throw new Error(last && 'error' in last ? last.error : 'no reply')
}
const run = (accessToken: string, action: AssistantAction, more: object = {}) =>
  runAssistantAction({ data: { accessToken, action, ...more } } as any)
const placeOf = (reply: AssistantReply) => {
  const action = reply.actions[0]
  if (action?.kind !== 'place-media') throw new Error(`got ${action?.kind}`)
  return action
}

describe('placing a photo or video', () => {
  it('“put this in the banner” gives a card, and changes the draft only after the yes', async () => {
    const { accessToken, doctorId } = await owner()
    website()
    const action = placeOf(await ask(accessToken, 'Put this in the banner', { files: [file(doctorId, 'clip', 'video')] }))
    expect(action).toMatchObject({ place: 'section:home:h1', why: 'You asked for the banner.' })
    expect(services.state.draftWrites).toBe(0)
    expect(await run(accessToken, { ...action, alt: 'Our studio' })).toMatchObject({ ok: true, placed: { place: 'section:home:h1' } })
    expect(section('h1').media).toEqual({ type: 'video', url: file(doctorId, 'clip').url, alt: 'Our studio' })
  })

  it('does not replace a picture unless asked, and says why', async () => {
    const { accessToken, doctorId } = await owner()
    website('https://old.example.com/b.jpg')
    const action = placeOf(await ask(accessToken, 'Put this where it fits best.', { files: [file(doctorId)] }))
    expect(action).toMatchObject({ place: 'new:home', why: 'Your banner already has a picture, so nothing is replaced.' })
    const done = await run(accessToken, action)
    const added = draft().pages[0].sections.at(-1)
    expect(added).toMatchObject({ id: done.placed!.sectionId, type: 'imageText', heading: 'Calm Clinic', media: { url: file(doctorId).url } })
  })

  it('moving it puts back what was there', async () => {
    const { accessToken, doctorId } = await owner()
    website('https://old.example.com/b.jpg')
    const action = placeOf(await ask(accessToken, 'Use this as the banner', { files: [file(doctorId)] }))
    const first = await run(accessToken, action)
    const second = await run(accessToken, { ...action, place: 'new:about' }, { from: first.placed })
    expect(section('h1').media.url).toBe('https://old.example.com/b.jpg')
    expect(draft().pages[1].sections).toHaveLength(2)
    const third = await run(accessToken, { ...action, place: 'offering:f1' }, { from: second.placed })
    expect(third).toMatchObject({ ok: true, placed: { before: { url: 'https://old.example.com/a.jpg' } } })
    expect(draft().pages[1].sections).toHaveLength(1)
    const saved = async () => JSON.parse((await desk.sql('select notes from public.doctors'))[0].notes).__nxfd__.offerings[0]
    expect(await saved()).toMatchObject({ image_url: file(doctorId).url, description: 'Kept words', place: 'Studio 2' })
    await run(accessToken, action, { from: third.placed })
    expect((await saved()).image_url).toBe('https://old.example.com/a.jpg')
    expect(section('h1').media.url).toBe(file(doctorId).url)
  })

  it('follows the page and offering the owner names, over the AI’s own pick', async () => {
    const { accessToken, doctorId } = await owner()
    website()
    services.state.answer = { reply: 'Sure.', places: ['new:home'] }
    expect(placeOf(await ask(accessToken, 'This goes on the About page', { files: [file(doctorId)] })).place).toBe('section:about:i1')
    expect(placeOf(await ask(accessToken, 'Cover for focus sprint', { files: [file(doctorId)] })).place).toBe('offering:f1')
    expect(placeOf(await ask(accessToken, 'Put this somewhere nice', { files: [file(doctorId)] })).place).toBe('new:home')
    services.state.answer = { reply: 'Sure.', places: ['section:nowhere:x'] }
    expect(placeOf(await ask(accessToken, 'Put this somewhere nice', { files: [file(doctorId)] })).place).toBe('section:home:h1')
  })

  it('gives two files two different places', async () => {
    const { accessToken, doctorId } = await owner()
    website()
    const { actions } = await ask(accessToken, 'Put these where they fit', { files: [file(doctorId, 'a'), file(doctorId, 'b')] })
    expect(actions.map((a) => a.kind === 'place-media' && a.place)).toEqual(['section:home:h1', 'new:home'])
  })

  it('works on the open draft without saving it', async () => {
    const { accessToken, doctorId } = await owner()
    website()
    const site = draft()
    const action = placeOf(await ask(accessToken, 'banner please', { files: [file(doctorId)], site }))
    const done = await run(accessToken, action, { site })
    expect(done.site?.pages[0]?.sections[0]?.media?.url).toBe(file(doctorId).url)
    expect(services.state.draftWrites).toBe(0)
  })

  it('uses an attached photo as the cover of a new offering', async () => {
    const { accessToken, doctorId } = await owner()
    website()
    services.state.answer = { reply: 'Here.', createOffering: { title: 'Sleep Reset' } }
    const { actions } = await ask(accessToken, 'Make an offering with this photo', { files: [file(doctorId)] })
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({ kind: 'create-offering', offering: { imageUrl: file(doctorId).url } })
    expect(await run(accessToken, actions[0]!)).toMatchObject({ ok: true })
  })

  it('remembers a file for “use it as my logo”, but not for an unrelated question', async () => {
    const { accessToken, doctorId } = await owner()
    website()
    const files = [file(doctorId)]
    expect(placeOf(await ask(accessToken, 'use it as my logo', { files, filesAreNew: false })).place).toBe('logo')
    expect((await ask(accessToken, 'Who has overdue work?', { files, filesAreNew: false })).actions).toEqual([])
    expect(talksAboutFiles('What should I set as my price?')).toBe(false)
  })

  it('refuses a file from someone else or from another site, and a place that has gone', async () => {
    const { accessToken, doctorId } = await owner()
    website()
    const action = placeOf(await ask(accessToken, 'banner', { files: [file(doctorId)] }))
    for (const url of [file('another-owner').url, 'https://evil.example.com/x.jpg', `${desk.supa.url}/storage/v1/object/public/storefront-media/${doctorId}/../z/x.jpg`]) {
      expect((await ask(accessToken, 'banner', { files: [{ ...file(doctorId), url }] })).actions).toEqual([])
      await expect(run(accessToken, { ...action, media: { ...action.media, url } })).rejects.toThrow('not one you uploaded')
    }
    expect(await run(accessToken, { ...action, place: 'section:home:gone' })).toMatchObject({ ok: false })
    expect(services.state.draftWrites).toBe(0)
  })

  it('says so when the website cannot be opened, and never tells the AI what a photo shows', async () => {
    const { accessToken, doctorId } = await owner()
    services.state.websiteDown = true
    const res = await ask(accessToken, 'banner', { files: [file(doctorId)] })
    expect(res.actions).toEqual([])
    expect(res.reply).toContain('could not open your website draft')
    expect(JSON.stringify(services.state.asked.at(-1))).toContain('You cannot see files')
  })
})

describe('uploads', () => {
  const start = (accessToken: string | undefined, more: object = {}) =>
    startMediaUpload({ data: { accessToken, filename: 'My Studio.HEIC', contentType: 'image/jpeg', bytes: 1000, ...more } } as any)

  it('gives a one-time address in the owner’s own folder', async () => {
    const { accessToken, doctorId } = await owner()
    const slot = await start(accessToken)
    expect(slot.path).toMatch(new RegExp(`^${doctorId}/[a-z0-9-]+-my-studio\\.jpg$`))
    expect(slot.uploadUrl).toContain(`/object/upload/sign/storefront-media/${slot.path}?token=`)
    expect(JSON.stringify(slot)).not.toContain(desk.supa.serviceKey)
    await expect(start(undefined)).rejects.toThrow('Sign in')
    await expect(start(accessToken, { contentType: 'text/html' })).rejects.toThrow()
    await expect(start(accessToken, { bytes: MAX_STORED_BYTES + 1 })).rejects.toThrow('50 MB')
  })

  it('makes room for phone videos in a bucket made with the old limit', async () => {
    const { accessToken } = await owner()
    desk.supa.storage.bucket = { name: 'storefront-media', public: true, file_size_limit: 12 * 1024 * 1024 }
    await start(accessToken, { bytes: 30 * 1024 * 1024, contentType: 'video/mp4' })
    expect(desk.supa.storage.bucket).toMatchObject({ public: true, file_size_limit: MAX_STORED_BYTES })
  })

  it('only deletes the owner’s own file', async () => {
    const { accessToken, doctorId } = await owner()
    const discard = (path: string) => discardMediaUpload({ data: { accessToken, path } } as any)
    await expect(discard('someone-else/x.jpg')).rejects.toThrow('not your file')
    await expect(discard(`${doctorId}/../x/y.jpg`)).rejects.toThrow('not your file')
    expect(desk.supa.storage.asked).toEqual([])
    await discard(`${doctorId}/x.jpg`)
    expect(desk.supa.storage.asked).toEqual(['DELETE object/storefront-media'])
  })

  it('knows files by what is in them, and how much to shrink a video', () => {
    const head = (text: string) => new TextEncoder().encode(text)
    expect(kindOfFile(head('\0\0\0\x18ftypheic\0\0\0\0mif1heic'))).toBe('heic')
    expect(kindOfFile(head('\0\0\0\x14ftypqt  \0\0\0\0'))).toBe('mov')
    expect(kindOfFile(head('\0\0\0\x18ftypisom\0\0\0\0'))).toBe('mp4')
    expect(kindOfFile(head('\0\0\0\x18ftypavif\0\0\0\0'))).toBe('avif')
    expect(kindOfFile(head('<html>not a picture</html>'))).toBeNull()
    expect(videoBitsFor(30, MAX_STORED_BYTES)).toBe(4_000_000)
    for (const seconds of [90, 300, 450]) {
      expect(((videoBitsFor(seconds, MAX_STORED_BYTES)! + 128_000) * seconds) / 8).toBeLessThan(MAX_STORED_BYTES * 0.9)
    }
    expect(videoBitsFor(1200, MAX_STORED_BYTES)).toBeNull()
  })
})

describe('voice', () => {
  const speak = async (heard: unknown) => {
    const { accessToken } = await owner()
    services.state.heard = heard
    return transcribeVoice({ data: { accessToken, data: 'AAAA' } } as any)
  }
  it('turns speech into text', async () => {
    expect(await speak({ text: ' Put this  in the banner. ' })).toEqual({ text: 'Put this in the banner.' })
  })
  it('sends sound every speech service can read', () => {
    const wav = wavFrom(new Float32Array([0, 1, -1, 2]))
    expect(new TextDecoder('latin1').decode(wav.slice(0, 16))).toMatch(/^RIFF....WAVEfmt $/s)
    expect([...new Int16Array(wav.buffer, 44)]).toEqual([0, 32767, -32767, 32767])
  })
  it('ignores words made up for silence', async () => {
    const segments = [{ text: ' Thank you.', no_speech_prob: 0.95, avg_logprob: -1.2 }]
    expect(await speak({ text: ' Thank you.', segments })).toEqual({ text: '' })
  })
  it('explains when voice is off or busy', async () => {
    await expect(speak(404)).rejects.toThrow('not switched on')
    await expect(speak(429)).rejects.toThrow('busy')
    await expect(transcribeVoice({ data: { data: 'AAAA' } } as any)).rejects.toThrow('Sign in')
  })
})
