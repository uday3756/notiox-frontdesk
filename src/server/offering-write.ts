import type { z } from 'zod'
import { removalImpact } from '~/lib/assistant-actions'
import { binTitle } from '~/lib/bin'
import type { DoctorRow } from '~/lib/doctor-owner'
import { normalizeFrontdeskFeatures } from '~/lib/frontdesk-features'
import { isHttpUrl, isPublic } from '~/lib/offering-format'
import { offeringShareUrl } from '~/lib/offerings'
import type { OfferingVisibility, OwnerOffering } from '~/lib/types'
import { moveToBin } from '~/server/bin-store'
import { loadWorkspace, mutateWorkspace, saveWorkspacePatch, type WorkspaceBlob } from '~/server/fd-store'
import type { offeringInput } from '~/server/offering-input'
import { createOwnerSupabase, resolveOwnerFromToken } from '~/server/owner-scope'

export type OfferingWrite = z.infer<typeof offeringInput> & {
  id?: string
  /** Id for a new offering. Sending the same one twice creates one offering. */
  newId?: string
  /** A new offering is public unless this says otherwise. */
  visibility?: OfferingVisibility
}

/** Same offering write the Offerings page uses. The assistant calls this too. */
export async function writeOwnerOffering(
  accessToken: string,
  data: OfferingWrite,
): Promise<{ offering: OwnerOffering; url: string }> {
  const { doctor } = await resolveOwnerFromToken(accessToken)
  const offering = await mutateWorkspace(doctor.id, (blob) => {
    const already = data.newId ? (blob.offerings || []).find((o) => o.id === data.newId) : undefined
    return already ? { result: already, changed: false } : { result: putOffering(blob, doctor.id, data), changed: true }
  })
  return { offering, url: offeringShareUrl(doctor.id, offering.id) }
}

function putOffering(blob: WorkspaceBlob, ownerId: string, data: OfferingWrite): OwnerOffering {
  const offerings = [...(blob.offerings || [])]
  const now = new Date().toISOString()
  const idx = data.id ? offerings.findIndex((o) => o.id === data.id) : -1
  if (data.id && idx < 0) throw new Error('Offering not found')
  const prior = idx >= 0 ? offerings[idx]! : null

  const pick = (input: string | undefined, current: string | null | undefined) =>
    input === undefined ? (current ?? null) : input.trim() || null
  const link = (input: string | undefined, current: string | null | undefined, problem: string) => {
    const url = pick(input, current)
    if (url && !isHttpUrl(url)) throw new Error(problem)
    return url
  }
  const galleryUrls = data.galleryUrls?.map((u) => u.trim()).filter(Boolean)
  if (galleryUrls?.some((u) => !isHttpUrl(u))) throw new Error('Images must be http(s) URLs')

  const offeringCode = pick(data.offeringCode, prior?.offering_code)
  if (
    offeringCode &&
    offerings.some(
      (o) => o.id !== prior?.id && o.offering_code?.toLowerCase() === offeringCode.toLowerCase(),
    )
  ) {
    throw new Error(`Another offering already uses the code “${offeringCode}”`)
  }
  const startsOn = pick(data.startsOn, prior?.starts_on)
  const endsOn = pick(data.endsOn, prior?.ends_on)
  if (startsOn && endsOn && endsOn < startsOn) throw new Error('End date must be on or after the start date')

  const fields = {
    title: data.title.trim(),
    description: data.description?.trim() || null,
    kind: data.kind || prior?.kind || 'class',
    image_url: link(data.imageUrl, prior?.image_url, 'Image must be an http(s) URL'),
    gallery_urls: galleryUrls ?? prior?.gallery_urls ?? [],
    is_one_to_one: data.isOneToOne ?? prior?.is_one_to_one ?? false,
    mode: data.mode ?? prior?.mode ?? 'onsite',
    place: pick(data.place, prior?.place),
    // May be added later: until then people see “Online”.
    online_url: link(data.onlineUrl, prior?.online_url, 'The online link has to start with http:// or https://'),
    offering_code: offeringCode,
    starts_on: startsOn,
    ends_on: endsOn,
    term: data.term === undefined ? (prior?.term ?? null) : data.term || null,
    visibility: data.visibility ?? prior?.visibility ?? 'public',
    updated_at: now,
  }
  if (prior) {
    const changed = { ...prior, ...fields }
    blob.offerings = offerings.map((o) => (o === prior ? changed : o))
    return changed
  }

  const offering: OwnerOffering = { id: data.newId || crypto.randomUUID(), owner_id: ownerId, ...fields, created_at: now }
  blob.offerings = [offering, ...offerings]

  const plans = blob.plans || []
  const planIds = new Set((data.planIds ?? []).filter((id) => plans.some((p) => p.id === id)))
  if (data.newPlan) {
    const { name, price } = data.newPlan
    const same = plans.find((p) => p.name === name && p.price.amount === price.amount && p.price.currency === price.currency)
    const plan = same ?? { id: crypto.randomUUID(), owner_id: ownerId, name, price, created_at: now, updated_at: now }
    if (!same) blob.plans = [...plans, plan]
    planIds.add(plan.id)
  }
  if (planIds.size) {
    blob.offeringPlanLinks = [
      ...(blob.offeringPlanLinks || []),
      ...[...planIds].map((planId) => ({ offering_id: offering.id, plan_id: planId, created_at: now })),
    ]
  }
  if (data.sessions?.length) {
    const only = data.sessions.length === 1
    blob.offeringSessions = [
      ...(blob.offeringSessions || []),
      ...data.sessions.map(({ startsAt, endsAt }, i) => ({
        id: crypto.randomUUID(),
        offering_id: offering.id,
        section_id: null,
        title: only ? offering.title : `Session ${i + 1}`,
        starts_at: startsAt,
        ends_at: endsAt,
        location: null,
        meeting_url: null,
        google_event_id: null,
        created_at: now,
      })),
    ]
  }
  return offering
}

/** Changes only who can see an offering. `before` is what it was, for telling the owner what is left to do. */
export async function setOwnerOfferingVisibility(accessToken: string, id: string, visibility: OfferingVisibility) {
  const ctx = await resolveOwnerFromToken(accessToken)
  const db = createOwnerSupabase(accessToken)
  const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
  const prior = (blob.offerings || []).find((o) => o.id === id)
  if (!prior) throw new Error('That offering is not there any more.')
  const offering: OwnerOffering = { ...prior, visibility, updated_at: new Date().toISOString() }
  if (prior.visibility !== visibility) {
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, {
      offerings: (blob.offerings || []).map((o) => (o.id === id ? offering : o)),
    })
  }
  return { offering, before: prior.visibility, url: offeringShareUrl(ctx.doctor.id, id) }
}

/** What a delete did, in words, and the Bin entry that undoes it. */
export type Deleted = { binId: string | null; note: string }

const ends = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * Moves an offering, plan, section or session to the Bin. An offering takes its sections, sessions
 * and plan links along. The plans themselves stay.
 */
export async function deleteToBin(doctor: DoctorRow, kind: 'offering' | 'plan' | 'section' | 'session', id: string): Promise<Deleted> {
  const newId = crypto.randomUUID()
  return mutateWorkspace<Deleted>(doctor.id, (blob) => {
    const bookings = kind === 'offering' ? removalImpact(id, blob).bookings : 0
    const item = moveToBin(blob, kind, id, newId)
    if (!item) return { result: { binId: null, note: 'That is already gone.' }, changed: false }
    const live =
      item.kind === 'offering' &&
      isPublic(item.offering) &&
      Boolean(blob.storefront?.lastPublishedAt) &&
      normalizeFrontdeskFeatures(doctor.frontdesk_features).storefront
    const note = [
      `“${binTitle(item)}” is in the Bin.`,
      bookings ? `${ends(bookings, 'booking')} for it ${bookings === 1 ? 'stays' : 'stay'} in Bookings.` : '',
      live ? 'Publish from Website to take it off your live website too.' : '',
      item.kind === 'section' && item.sessionIds.length ? `Its ${ends(item.sessionIds.length, 'session')} ${item.sessionIds.length === 1 ? 'stays' : 'stay'}.` : '',
      item.kind === 'session' && item.session.google_event_id ? 'It stays in your Google Calendar until you delete it there.' : '',
    ]
    return { result: { binId: newId, note: note.filter(Boolean).join(' ') }, changed: true }
  })
}
