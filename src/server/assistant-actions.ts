import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  impactGrew,
  newWords,
  offeringDetail,
  offeringsNamedIn,
  offeringsCalled,
  removalImpact,
  splitSiteNotes,
  type AssistantAction,
  type AssistantLink,
  type OfferingFields,
  type SiteEdits,
} from '~/lib/assistant-actions'
import { binView, type BinEntry } from '~/lib/bin'
import { ASSISTANT_OWNER_ONLY, canUseAssistant } from '~/lib/desk'
import { normalizeFrontdeskFeatures } from '~/lib/frontdesk-features'
import { choosePlace, mediaPlaces, placeOnSite, takeOffSite, type Placed } from '~/lib/media-places'
import type { UploadedMedia } from '~/lib/media-files'
import { isHttpUrl, VISIBILITIES, visibilityNote } from '~/lib/offering-format'
import { applySiteAssistantEdits } from '~/lib/site-assistant'
import { SITE_COLOR_KEYS, siteFingerprint, type SiteConfig } from '~/lib/site-config'
import type { OwnerClient, OwnerOffering } from '~/lib/types'
import { loadAssistantSite, saveAssistantDraft } from '~/server/assistant-site'
import { restoreFromBin, type Binned } from '~/server/bin-restore'
import { requireFeature, resolveDeskFromToken, type DeskContext } from '~/server/desk-scope'
import { loadWorkspace, type WorkspaceBlob } from '~/server/fd-store'
import { deleteToBin, setOwnerOfferingVisibility, writeOwnerOffering } from '~/server/offering-write'
import { isOwnUpload } from '~/server/media-bucket'

const MAX_CARDS = 5

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

/** Names from a model: a string, a list of strings, or a list of { title } / { name }. */
function names(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value ? [value] : []
  return list.map((v) => text(typeof v === 'string' ? v : record(v).title || record(v).name, 200)).filter(Boolean)
}

export function siteOptions(slug: string, businessName: string, email: string, timezone?: string | null) {
  return { ownerSlug: slug, businessName, contactEmail: email, timezone: timezone || undefined }
}

function removalAction(offering: OwnerOffering, blob: WorkspaceBlob): AssistantAction {
  return {
    kind: 'remove-offering',
    offeringId: offering.id,
    title: offering.title,
    detail: offeringDetail(offering),
    impact: removalImpact(offering.id, blob),
  }
}

function createAction(raw: unknown, offerings: OwnerOffering[], problems: string[], cover?: string): AssistantAction | null {
  const value = record(raw)
  const title = text(value.title, 120)
  if (!title) return null
  const kind = (['class', 'session', 'meeting', 'program', 'other'] as const).find((k) => k === value.kind)
  const mode = value.mode === 'online' ? 'online' : 'onsite'
  const onlineUrl = text(value.onlineUrl, 500)
  if (mode === 'online' && !isHttpUrl(onlineUrl)) {
    problems.push('I need the online link before I can prepare that offering. Send me the link.')
    return null
  }
  const place = text(value.place, 200) || offerings.find((o) => o.mode === 'onsite' && o.place)?.place || undefined
  const offering: OfferingFields = {
    title,
    description: text(value.description, 2000) || undefined,
    kind,
    isOneToOne: typeof value.isOneToOne === 'boolean' ? value.isOneToOne : undefined,
    mode,
    place: mode === 'onsite' ? place : undefined,
    onlineUrl: mode === 'online' ? onlineUrl : undefined,
    ...(cover ? { imageUrl: cover } : {}),
  }
  return { kind: 'create-offering', id: crypto.randomUUID(), offering }
}

/** Who can see an offering, for each one asked about. `skip` is the one being created in the same reply. */
function shareActions(raw: unknown, offerings: OwnerOffering[], problems: string[], skip?: string): AssistantAction[] {
  const actions = new Map<string, AssistantAction>()
  for (const item of Array.isArray(raw) ? raw : raw ? [raw] : []) {
    const name = names(item)[0]
    if (!name || name === skip) continue
    const to = VISIBILITIES.find((v) => v === record(item).to)
    const match = offeringsCalled(name, offerings)
    if (!match.length) problems.push(`I could not find an offering called “${name}”.`)
    for (const o of match) {
      if (o.visibility === to) problems.push(`“${o.title}” is already ${to === 'draft' ? 'a draft' : to}.`)
      else actions.set(o.id, { kind: 'share-offering', offeringId: o.id, title: o.title, now: o.visibility, ...(to ? { to } : {}) })
    }
  }
  return [...actions.values()]
}

function bringBackAction(entry: BinEntry): AssistantAction {
  const { id, kind, title, detail } = binView(entry)
  return { kind: 'bring-back', binId: id, what: kind, title, detail }
}

function emailAction(raw: unknown, clients: OwnerClient[], problems: string[]): AssistantAction | null {
  const value = record(raw)
  const subject = text(value.subject, 200)
  const body = text(value.body, 6000)
  if (!subject || !body) return null
  const wanted = names(value.to)
  const everyone = wanted.some((name) => /^(all|everyone|everybody)$/i.test(name))
  const found = new Map<string, string>()
  if (!everyone) {
    const label = (c: OwnerClient) => c.full_name?.trim() || c.email.split('@')[0] || 'Unnamed'
    for (const name of wanted) {
      const same = clients.filter((c) => label(c).toLowerCase() === name.toLowerCase())
      const match = same.length
        ? same
        : clients.filter((c) => label(c).toLowerCase().split(/\s+/)[0] === name.toLowerCase())
      if (match.length === 1) found.set(match[0]!.id, label(match[0]!))
      else if (match.length) problems.push(`More than one person is called ${name}. Choose them in Email.`)
      else problems.push(`I could not find ${name} in your list.`)
    }
  }
  return {
    kind: 'draft-email',
    subject,
    body,
    everyone,
    clientIds: [...found.keys()],
    names: [...found.values()],
  }
}

function siteAction(
  edits: Record<string, unknown> | null,
  site: SiteConfig | null,
  opts: ReturnType<typeof siteOptions>,
  problems: string[],
): AssistantAction | null {
  if (!edits) return null
  if (!site) {
    problems.push('I could not open your website draft just now. Try again in a minute.')
    return null
  }
  const applied = applySiteAssistantEdits(site, edits, opts)
  const notes = splitSiteNotes(applied.notes)
  problems.push(...notes.problems)
  if (!notes.changes.length || siteFingerprint(applied.site) === siteFingerprint(site)) return null
  const colors = applied.site.theme.overrides?.colors
  const recoloured = JSON.stringify(colors) !== JSON.stringify(site.theme.overrides?.colors)
  return {
    kind: 'edit-site',
    edits: edits as SiteEdits,
    changes: notes.changes,
    words: newWords(site, applied.site),
    colors: recoloured ? SITE_COLOR_KEYS.map((key) => colors?.[key]).filter((c): c is string => Boolean(c)) : [],
  }
}

/** Turns what the model asked for into cards, using only things this owner really has. Writes nothing. */
export function proposeActions(input: {
  desk: DeskContext
  blob: WorkspaceBlob
  clients: OwnerClient[]
  createOffering: unknown
  shareOffering: unknown
  /** Offerings the owner named themselves, used when the model leaves them out. */
  namedForRemoval: OwnerOffering[]
  removeOfferings: unknown
  /** Everything in the Bin, what the owner named themselves, and what the model named. */
  binned: Binned[]
  namedToBringBack: Binned[]
  bringBack: unknown
  email: unknown
  edits: Record<string, unknown> | null
  site: SiteConfig | null
  siteOpts: ReturnType<typeof siteOptions>
  /** Files the message is about, and what the owner said about them. */
  files?: { media: UploadedMedia[]; text: string; suggested: string[] }
}) {
  const on = normalizeFrontdeskFeatures(input.desk.doctor.frontdesk_features)
  const offerings = input.blob.offerings || []
  const actions: (AssistantAction | null)[] = []
  const problems: string[] = []
  let files = input.files?.media ?? []
  const back = new Map(input.namedToBringBack.map((b) => [b.entry.id, b.entry]))
  if (!back.size) {
    for (const name of names(input.bringBack)) {
      const match = offeringsCalled(name, input.binned)
      if (!match.length) problems.push(`I could not find “${name}” in the Bin.`)
      for (const b of match) back.set(b.entry.id, b.entry)
    }
  }
  for (const entry of back.values()) actions.push(bringBackAction(entry))
  if (on.offerings) {
    const removals = new Map(input.namedForRemoval.map((o) => [o.id, o]))
    if (!removals.size) {
      for (const name of names(input.removeOfferings)) {
        const match = offeringsCalled(name, offerings)
        if (!match.length) problems.push(`I could not find an offering called “${name}”.`)
        for (const o of match) removals.set(o.id, o)
      }
    }
    for (const o of removals.values()) actions.push(removalAction(o, input.blob))
    const cover = files.find((f) => f.type === 'image')
    // Asked to bring one back, a model may also offer to make it again.
    const create = createAction(back.size ? null : input.createOffering, offerings, problems, cover?.url)
    actions.push(create)
    actions.push(...shareActions(input.shareOffering, offerings, problems, create?.kind === 'create-offering' ? create.offering.title : undefined))
    if (create && cover) files = files.filter((f) => f !== cover)
  }
  const edits = back.size && input.edits ? { ...input.edits, addPages: undefined, addSections: undefined } : input.edits
  if (on.storefront) actions.push(siteAction(edits, input.site, input.siteOpts, problems))
  const email = on.email ? emailAction(input.email, input.clients, problems) : null
  actions.push(email)
  if (email && files.length) problems.push('I cannot put a photo or video in an email from here yet. Add it in Email.')
  else if (files.length && !input.namedForRemoval.length) {
    const site = on.storefront ? input.site : null
    const covers = on.offerings ? offerings : []
    const taken: string[] = []
    files.forEach((media, i) => {
      const places = mediaPlaces(media, site, covers)
      const chosen = choosePlace({
        text: input.files!.text,
        media,
        places,
        site,
        named: offeringsNamedIn(input.files!.text, covers),
        suggested: input.files!.suggested[i],
        taken,
      })
      if (!chosen) {
        problems.push(
          on.storefront && !site
            ? 'I have your file, but I could not open your website draft just now. Ask me again in a minute.'
            : media.type === 'image' && covers.length
              ? 'Which offering is this photo for? Tell me its name and I will make it the cover.'
              : 'I have your file, but there is nowhere to put it yet.',
        )
        return
      }
      taken.push(chosen.place)
      actions.push({ kind: 'place-media', media, places, ...chosen, alt: '' })
    })
  }
  return {
    actions: actions.filter((a): a is AssistantAction => Boolean(a)).slice(0, MAX_CARDS),
    problems: [...new Set(problems)],
  }
}

const short = (max: number) => z.string().trim().max(max)

export const uploadedMedia = z.object({
  type: z.enum(['image', 'video']),
  url: z.url().max(1000),
  path: z.string().max(400),
  name: z.string().max(80),
})

const runInput = z.object({
  accessToken: z.string().min(10).optional(),
  /** The draft open in the builder, when it is open. It is returned changed, not saved. */
  site: z.unknown().optional(),
  /** Where the same file was put before, when the owner is moving it. */
  from: z
    .object({
      place: short(200),
      sectionId: short(80).optional(),
      before: z
        .object({ type: z.enum(['image', 'video']), url: short(2000), alt: short(300), posterUrl: short(2000).optional() })
        .optional(),
    })
    .optional(),
  action: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('create-offering'),
      id: z.uuid(),
      offering: z.object({
        title: short(120).min(1),
        description: short(2000).optional(),
        kind: z.enum(['class', 'session', 'meeting', 'program', 'other']).optional(),
        isOneToOne: z.boolean().optional(),
        mode: z.enum(['onsite', 'online']).optional(),
        place: short(200).optional(),
        onlineUrl: short(500).optional(),
        imageUrl: short(1000).optional(),
      }),
    }),
    z.object({
      kind: z.literal('share-offering'),
      offeringId: z.string().min(1),
      to: z.enum(['draft', 'private', 'public']),
    }),
    z.object({
      kind: z.literal('remove-offering'),
      offeringId: z.string().min(1),
      title: z.string(),
      impact: z.object({
        sections: z.number(),
        sessions: z.number(),
        bookings: z.number(),
        inGoogle: z.boolean(),
      }),
    }),
    z.object({ kind: z.literal('bring-back'), binId: z.string().min(1).max(80), title: z.string() }),
    z.object({
      kind: z.literal('place-media'),
      media: uploadedMedia,
      place: short(200).min(1),
      alt: short(300),
    }),
    z.object({ kind: z.literal('edit-site'), edits: z.record(z.string(), z.unknown()) }),
  ]),
})

export type ActionResult = {
  ok: boolean
  note: string
  link?: AssistantLink
  /** The open website draft with the change in it. */
  site?: SiteConfig
  placed?: Placed
  /** What it put in the Bin, for Undo. */
  binned?: string[]
  url?: string
  /** What to ask the owner next. */
  next?: AssistantAction
}

type PlaceRequest = Pick<z.infer<typeof runInput>, 'from' | 'site'> & {
  action: Extract<z.infer<typeof runInput>['action'], { kind: 'place-media' }>
}

/** Puts an uploaded file in the website draft or on an offering, taking it out of where it was first. */
async function placeMedia(desk: DeskContext, blob: WorkspaceBlob, accessToken: string, data: PlaceRequest): Promise<ActionResult> {
  const { action, from } = data
  if (!isOwnUpload(action.media.url, desk.doctor.id)) throw new Error('That file is not one you uploaded here.')
  const offerings = blob.offerings || []
  const offeringAt = (place?: string) =>
    place?.startsWith('offering:') ? offerings.find((o) => `offering:${o.id}` === place) : undefined
  const setCover = (o: OwnerOffering, imageUrl: string) =>
    writeOwnerOffering(accessToken, { id: o.id, title: o.title, description: o.description ?? '', imageUrl })
  const toOffering = action.place.startsWith('offering:')
  const gone: ActionResult = { ok: false, note: 'That place is not there any more. Choose another one.' }
  const target = offeringAt(action.place)
  if (toOffering && !target) return gone
  if (toOffering && action.media.type !== 'image') return { ok: false, note: 'An offering cover has to be a photo.' }
  const old = offeringAt(from?.place)
  if (toOffering || old) requireFeature(desk, 'offerings')

  const leavesSite = Boolean(from && !from.place.startsWith('offering:'))
  let placed: Placed = { place: action.place, ...(target?.image_url ? { before: { type: 'image', url: target.image_url, alt: '' } } : {}) }
  let changedSite: SiteConfig | undefined
  if (!toOffering || leavesSite) {
    requireFeature(desk, 'storefront')
    const { slug, site, saved, businessName, email } = await loadAssistantSite(desk.doctor, blob, data.site)
    const opts = siteOptions(slug, businessName, email, desk.doctor.timezone)
    let next = leavesSite ? takeOffSite(site, from!, action.media.url, opts) : site
    if (!toOffering) {
      const done = placeOnSite(next, action.place, { type: action.media.type, url: action.media.url, alt: action.alt }, opts)
      if (!done) return gone
      next = done.site
      placed = done.placed
    }
    if (data.site) changedSite = next
    else if (siteFingerprint(next) !== siteFingerprint(site)) {
      const written = await saveAssistantDraft(desk.doctor.id, slug, saved, next)
      if (!written.ok) return { ok: false, note: `The draft was not saved: ${written.error}` }
    }
  }
  if (old && old.id !== target?.id && old.image_url === action.media.url) await setCover(old, from?.before?.url ?? '')
  if (target) {
    await setCover(target, action.media.url)
    return {
      ok: true,
      note: `It is the cover of “${target.title}”.`,
      link: { to: '/offerings', label: 'Open it', focus: target.id },
      placed,
      site: changedSite,
    }
  }
  return {
    ok: true,
    note: changedSite
      ? 'It is in the open draft. Save the draft to keep it.'
      : 'Saved in your website draft. Your live site is the same until you publish.',
    ...(changedSite ? { site: changedSite } : { link: { to: '/storefront' as const, label: 'Open Website' } }),
    placed,
  }
}

/** Runs one card after the owner pressed its button. Everything is checked again first. */
export const runAssistantAction = createServerFn({ method: 'POST' })
  .validator(runInput)
  .handler(async ({ data }): Promise<ActionResult> => {
    if (!data.accessToken) throw new Error('Sign in required')
    const desk = await resolveDeskFromToken(data.accessToken)
    if (!canUseAssistant(desk.role)) throw new Error(ASSISTANT_OWNER_ONLY)
    const { action } = data

    if (action.kind === 'create-offering') {
      requireFeature(desk, 'offerings')
      const cover = action.offering.imageUrl
      if (cover && !isOwnUpload(cover, desk.doctor.id)) throw new Error('That photo is not one you uploaded here.')
      const { offering } = await writeOwnerOffering(data.accessToken, { ...action.offering, newId: action.id, visibility: 'draft' })
      const isDraft = offering.visibility === 'draft'
      return {
        ok: true,
        note: isDraft ? `“${offering.title}” is saved as a draft. Only you can see it.` : `“${offering.title}” is in Offerings.`,
        link: { to: '/offerings', label: 'Open it', focus: offering.id },
        ...(isDraft ? { next: { kind: 'share-offering', offeringId: offering.id, title: offering.title, now: 'draft' } } : {}),
      }
    }

    if (action.kind === 'share-offering') {
      requireFeature(desk, 'offerings')
      const { offering, before, url } = await setOwnerOfferingVisibility(data.accessToken, action.offeringId, action.to)
      const hasWebsite = normalizeFrontdeskFeatures(desk.doctor.frontdesk_features).storefront
      return {
        ok: true,
        note: visibilityNote(offering.title, before, action.to, hasWebsite),
        link: { to: '/offerings', label: 'Open it', focus: offering.id },
        ...(action.to === 'draft' ? {} : { url }),
      }
    }

    if (action.kind === 'bring-back') {
      const { note, focus, site } = await restoreFromBin(desk.doctor, action.binId, data.site)
      return {
        ok: true,
        note,
        ...(site ? { site } : focus ? { link: { to: '/offerings' as const, label: 'Open it', focus } } : {}),
      }
    }

    const { blob } = await loadWorkspace(desk.db, desk.doctor.id, desk.doctor.notes)

    if (action.kind === 'remove-offering') {
      requireFeature(desk, 'offerings')
      const offering = (blob.offerings || []).find((o) => o.id === action.offeringId)
      if (!offering) return { ok: true, note: `“${action.title}” is already gone.` }
      if (offering.title !== action.title || impactGrew(action.impact, removalImpact(offering.id, blob))) {
        return { ok: false, note: 'It has changed since I asked, so I left it alone. Ask me again to see the latest.' }
      }
      const { binId, note } = await deleteToBin(desk.doctor, 'offering', offering.id)
      return { ok: true, note, ...(binId ? { binned: [binId] } : {}) }
    }

    if (action.kind === 'place-media') return placeMedia(desk, blob, data.accessToken, { ...data, action })

    requireFeature(desk, 'storefront')
    const { slug, site, saved, businessName, email } = await loadAssistantSite(desk.doctor, blob, data.site)
    const applied = applySiteAssistantEdits(site, action.edits, siteOptions(slug, businessName, email, desk.doctor.timezone))
    const { changes, problems } = splitSiteNotes(applied.notes)
    if (!changes.length || siteFingerprint(applied.site) === siteFingerprint(site)) {
      return { ok: false, note: problems.join(' ') || 'Your website draft already has this.' }
    }
    if (data.site) return { ok: true, note: 'It is in the open draft. Save the draft to keep it.', site: applied.site }
    const written = await saveAssistantDraft(desk.doctor.id, slug, saved, applied.site)
    if (!written.ok) return { ok: false, note: `The draft was not saved: ${written.error}` }
    return {
      ok: true,
      note: `Saved in your website draft. Your live site is the same until you publish.${written.binned.length ? ' What it deleted is in the Bin.' : ''}`,
      link: { to: '/storefront', label: 'Open Website' },
      ...(written.binned.length ? { binned: written.binned } : {}),
    }
  })
