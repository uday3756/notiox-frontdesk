import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  impactGrew,
  newWords,
  offeringDetail,
  offeringsCalled,
  removalImpact,
  splitSiteNotes,
  type AssistantAction,
  type AssistantLink,
  type OfferingFields,
  type SiteEdits,
} from '~/lib/assistant-actions'
import { ASSISTANT_OWNER_ONLY, canUseAssistant } from '~/lib/desk'
import { normalizeFrontdeskFeatures } from '~/lib/frontdesk-features'
import { isHttpUrl } from '~/lib/offering-format'
import { applySiteAssistantEdits } from '~/lib/site-assistant'
import { SITE_COLOR_KEYS, siteFingerprint, type SiteConfig } from '~/lib/site-config'
import type { OwnerClient, OwnerOffering } from '~/lib/types'
import { loadAssistantSite, saveAssistantDraft } from '~/server/assistant-site'
import { requireFeature, resolveDeskFromToken, type DeskContext } from '~/server/desk-scope'
import { loadWorkspace, type WorkspaceBlob } from '~/server/fd-store'
import { removeOwnerOffering, writeOwnerOffering } from '~/server/offering-write'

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

function createAction(raw: unknown, offerings: OwnerOffering[], problems: string[]): AssistantAction | null {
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
  }
  return { kind: 'create-offering', id: crypto.randomUUID(), offering }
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
  /** Offerings the owner named themselves, used when the model leaves them out. */
  namedForRemoval: OwnerOffering[]
  removeOfferings: unknown
  email: unknown
  edits: Record<string, unknown> | null
  site: SiteConfig | null
  siteOpts: ReturnType<typeof siteOptions>
}) {
  const on = normalizeFrontdeskFeatures(input.desk.doctor.frontdesk_features)
  const offerings = input.blob.offerings || []
  const actions: (AssistantAction | null)[] = []
  const problems: string[] = []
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
    actions.push(createAction(input.createOffering, offerings, problems))
  }
  if (on.storefront) actions.push(siteAction(input.edits, input.site, input.siteOpts, problems))
  if (on.email) actions.push(emailAction(input.email, input.clients, problems))
  return {
    actions: actions.filter((a): a is AssistantAction => Boolean(a)).slice(0, MAX_CARDS),
    problems: [...new Set(problems)],
  }
}

const short = (max: number) => z.string().trim().max(max)

const runInput = z.object({
  accessToken: z.string().min(10).optional(),
  /** The draft open in the builder, when it is open. It is returned changed, not saved. */
  site: z.unknown().optional(),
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
      }),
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
    z.object({ kind: z.literal('edit-site'), edits: z.record(z.string(), z.unknown()) }),
  ]),
})

export type ActionResult = {
  ok: boolean
  note: string
  link?: AssistantLink
  /** The open website draft with the change in it. */
  site?: SiteConfig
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
      const { offering } = await writeOwnerOffering(data.accessToken, { ...action.offering, newId: action.id })
      return {
        ok: true,
        note: `“${offering.title}” is in Offerings.`,
        link: { to: '/offerings', label: 'Open it', focus: offering.id },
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
      await removeOwnerOffering(data.accessToken, offering.id)
      return {
        ok: true,
        note: `“${offering.title}” is removed. If it is on your live website, publish from Website to take it off there.`,
      }
    }

    requireFeature(desk, 'storefront')
    const { slug, site, businessName, email } = await loadAssistantSite(desk.doctor, blob, data.site)
    const applied = applySiteAssistantEdits(site, action.edits, siteOptions(slug, businessName, email, desk.doctor.timezone))
    const { changes, problems } = splitSiteNotes(applied.notes)
    if (!changes.length || siteFingerprint(applied.site) === siteFingerprint(site)) {
      return { ok: false, note: problems.join(' ') || 'Your website draft already has this.' }
    }
    if (data.site) return { ok: true, note: 'It is in the open draft. Save the draft to keep it.', site: applied.site }
    const written = await saveAssistantDraft(desk.doctor.id, slug, applied.site)
    if (!written.ok) return { ok: false, note: `The draft was not saved: ${written.error}` }
    return {
      ok: true,
      note: 'Saved in your website draft. Your live site is the same until you publish.',
      link: { to: '/storefront', label: 'Open Website' },
    }
  })
