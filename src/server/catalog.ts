import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { env, hasSupabase } from '~/lib/env'
import { isHttpUrl } from '~/lib/offering-format'
import { offeringShareUrl } from '~/lib/offerings'
import type {
  OwnerOffering,
  OwnerOfferingPlanLink,
  OwnerOfferingSection,
  OwnerOfferingSession,
  OwnerPlan,
} from '~/lib/types'
import { loadWorkspace, saveWorkspacePatch, splitDoctorNotes } from '~/server/fd-store'
import {
  decodeGoogleOAuthState,
  encodeGoogleOAuthState,
  exchangeGoogleCode,
  googleCalendarAuthUrl,
  googleCalendarRedirectInfo,
  googleCalendarRedirectUri,
  listGoogleEvents,
  upsertGoogleEvent,
} from '~/server/google-calendar'
import { DOCUMENTED_REDIRECT_URIS } from '~/lib/google-redirect'
import { createOwnerSupabase, resolveOwnerFromToken } from '~/server/owner-scope'
import { getSupabaseAdmin } from '~/lib/supabase.server'
import { sendMailSmtp } from '~/server/smtp'

const tokenInput = z.object({
  accessToken: z.string().min(10).optional(),
})

function catalogFrom(blob: {
  offerings?: OwnerOffering[]
  offeringSections?: OwnerOfferingSection[]
  offeringSessions?: OwnerOfferingSession[]
  plans?: OwnerPlan[]
  offeringPlanLinks?: OwnerOfferingPlanLink[]
}) {
  return {
    offerings: blob.offerings || [],
    sections: blob.offeringSections || [],
    sessions: blob.offeringSessions || [],
    plans: blob.plans || [],
    planLinks: blob.offeringPlanLinks || [],
  }
}

/** Empty string clears the field; undefined leaves it as it was. */
const optionalText = z.string().max(2000).optional()

const optionalDate = z
  .string()
  .regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Dates must be YYYY-MM-DD')
  .optional()

const planPriceInput = z.object({
  amount: z.number().finite().nonnegative(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'Currency must be a 3-letter code such as INR')
    .transform((c) => c.toUpperCase()),
})

export const listOfferings = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (!hasSupabase()) throw new Error('Supabase is not configured')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    const catalog = catalogFrom(blob)
    return {
      ...catalog,
      ownerId: ctx.doctor.id,
      appUrl: env.appUrl(),
      google: {
        connected: Boolean(blob.googleCalendar?.access_token),
        email: blob.googleCalendar?.email || null,
        configured: Boolean(env.googleClientId()),
      },
      links: catalog.offerings.map((o) => ({
        offeringId: o.id,
        url: offeringShareUrl(ctx.doctor.id, o.id),
      })),
    }
  })

export const upsertOffering = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      id: z.string().optional(),
      title: z.string().min(1),
      description: z.string().optional(),
      kind: z.enum(['class', 'session', 'meeting', 'program', 'other']).default('class'),
      imageUrl: optionalText,
      isOneToOne: z.boolean().optional(),
      mode: z.enum(['onsite', 'online']).optional(),
      place: optionalText,
      onlineUrl: optionalText,
      offeringCode: z.string().max(64).optional(),
      startsOn: optionalDate,
      endsOn: optionalDate,
      term: z.enum(['monthly', 'fixed', '']).optional(),
    }),
  )
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const imageUrl = data.imageUrl?.trim()
    if (imageUrl && !isHttpUrl(imageUrl)) throw new Error('Image must be an http(s) URL')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    const offerings = [...(blob.offerings || [])]
    const now = new Date().toISOString()
    const idx = data.id ? offerings.findIndex((o) => o.id === data.id) : -1
    if (data.id && idx < 0) throw new Error('Offering not found')
    const prior = idx >= 0 ? offerings[idx]! : null

    const pick = (input: string | undefined, current: string | null | undefined) =>
      input === undefined ? (current ?? null) : input.trim() || null
    const mode = data.mode ?? prior?.mode ?? 'onsite'
    const onlineUrl = pick(data.onlineUrl, prior?.online_url)
    if (mode === 'online' && (!onlineUrl || !isHttpUrl(onlineUrl))) {
      throw new Error('Online offerings need a valid online URL (http or https)')
    }
    if (onlineUrl && !isHttpUrl(onlineUrl)) throw new Error('Online URL must be an http(s) URL')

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
    const term = data.term === undefined ? (prior?.term ?? null) : data.term || null

    const fields = {
      title: data.title.trim(),
      description: data.description?.trim() || null,
      kind: data.kind,
      image_url: pick(data.imageUrl, prior?.image_url),
      is_one_to_one: data.isOneToOne ?? prior?.is_one_to_one ?? false,
      mode,
      place: pick(data.place, prior?.place),
      online_url: onlineUrl,
      offering_code: offeringCode,
      starts_on: startsOn,
      ends_on: endsOn,
      term,
      updated_at: now,
    }
    let offering: OwnerOffering
    if (prior) {
      offering = { ...prior, ...fields }
      offerings[idx] = offering
    } else {
      offering = { id: crypto.randomUUID(), owner_id: ctx.doctor.id, ...fields, created_at: now }
      offerings.unshift(offering)
    }
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { offerings })
    return { offering, url: offeringShareUrl(ctx.doctor.id, offering.id) }
  })

export const deleteOffering = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ id: z.string().min(1) }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, {
      offerings: (blob.offerings || []).filter((o) => o.id !== data.id),
      offeringSections: (blob.offeringSections || []).filter((s) => s.offering_id !== data.id),
      offeringSessions: (blob.offeringSessions || []).filter((s) => s.offering_id !== data.id),
      offeringPlanLinks: (blob.offeringPlanLinks || []).filter((l) => l.offering_id !== data.id),
    })
    return { ok: true as const }
  })

export const listPlans = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    return { plans: blob.plans || [], links: blob.offeringPlanLinks || [] }
  })

export const upsertPlan = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      id: z.string().optional(),
      name: z.string().trim().min(1, 'Plan name is required').max(200),
      price: planPriceInput,
    }),
  )
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    const plans = [...(blob.plans || [])]
    const now = new Date().toISOString()
    let plan: OwnerPlan
    if (data.id) {
      const idx = plans.findIndex((p) => p.id === data.id)
      if (idx < 0) throw new Error('Plan not found')
      plan = { ...plans[idx]!, name: data.name, price: data.price, updated_at: now }
      plans[idx] = plan
    } else {
      plan = {
        id: crypto.randomUUID(),
        owner_id: ctx.doctor.id,
        name: data.name,
        price: data.price,
        created_at: now,
        updated_at: now,
      }
      plans.push(plan)
    }
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { plans })
    return { plan }
  })

export const deletePlan = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ id: z.string().min(1) }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, {
      plans: (blob.plans || []).filter((p) => p.id !== data.id),
      offeringPlanLinks: (blob.offeringPlanLinks || []).filter((l) => l.plan_id !== data.id),
    })
    return { ok: true as const }
  })

const planLinkInput = tokenInput.extend({
  offeringId: z.string().min(1),
  planId: z.string().min(1),
})

export const linkPlanToOffering = createServerFn({ method: 'POST' })
  .validator(planLinkInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    if (!(blob.offerings || []).some((o) => o.id === data.offeringId)) throw new Error('Offering not found')
    if (!(blob.plans || []).some((p) => p.id === data.planId)) throw new Error('Plan not found')
    const links = [...(blob.offeringPlanLinks || [])]
    const existing = links.find((l) => l.offering_id === data.offeringId && l.plan_id === data.planId)
    if (existing) return { link: existing }
    const link: OwnerOfferingPlanLink = {
      offering_id: data.offeringId,
      plan_id: data.planId,
      created_at: new Date().toISOString(),
    }
    links.push(link)
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { offeringPlanLinks: links })
    return { link }
  })

export const unlinkPlanFromOffering = createServerFn({ method: 'POST' })
  .validator(planLinkInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    const links = blob.offeringPlanLinks || []
    const next = links.filter((l) => !(l.offering_id === data.offeringId && l.plan_id === data.planId))
    if (next.length !== links.length) {
      await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { offeringPlanLinks: next })
    }
    return { ok: true as const }
  })

export const upsertSection = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      id: z.string().optional(),
      offeringId: z.string().min(1),
      title: z.string().min(1),
      description: z.string().optional(),
    }),
  )
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    if (!(blob.offerings || []).some((o) => o.id === data.offeringId)) throw new Error('Offering not found')
    const sections = [...(blob.offeringSections || [])]
    const now = new Date().toISOString()
    let section: OwnerOfferingSection
    if (data.id) {
      const idx = sections.findIndex((s) => s.id === data.id)
      if (idx < 0) throw new Error('Section not found')
      section = {
        ...sections[idx]!,
        title: data.title.trim(),
        description: data.description?.trim() || null,
      }
      sections[idx] = section
    } else {
      section = {
        id: crypto.randomUUID(),
        offering_id: data.offeringId,
        title: data.title.trim(),
        description: data.description?.trim() || null,
        created_at: now,
      }
      sections.push(section)
    }
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { offeringSections: sections })
    return { section }
  })

export const deleteSection = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ id: z.string().min(1) }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, {
      offeringSections: (blob.offeringSections || []).filter((s) => s.id !== data.id),
      offeringSessions: (blob.offeringSessions || []).map((s) =>
        s.section_id === data.id ? { ...s, section_id: null } : s,
      ),
    })
    return { ok: true as const }
  })

export const upsertSession = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      id: z.string().optional(),
      offeringId: z.string().min(1),
      sectionId: z.string().optional(),
      title: z.string().min(1),
      startsAt: z.string().min(1),
      endsAt: z.string().optional(),
      location: z.string().optional(),
      meetingUrl: z.string().optional(),
      syncGoogle: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    const offering = (blob.offerings || []).find((o) => o.id === data.offeringId)
    if (!offering) throw new Error('Offering not found')
    const sessions = [...(blob.offeringSessions || [])]
    const now = new Date().toISOString()
    let session: OwnerOfferingSession
    if (data.id) {
      const idx = sessions.findIndex((s) => s.id === data.id)
      if (idx < 0) throw new Error('Session not found')
      session = {
        ...sessions[idx]!,
        title: data.title.trim(),
        starts_at: data.startsAt,
        ends_at: data.endsAt || null,
        location: data.location?.trim() || null,
        meeting_url: data.meetingUrl?.trim() || null,
        section_id: data.sectionId || null,
      }
      sessions[idx] = session
    } else {
      session = {
        id: crypto.randomUUID(),
        offering_id: data.offeringId,
        section_id: data.sectionId || null,
        title: data.title.trim(),
        starts_at: data.startsAt,
        ends_at: data.endsAt || null,
        location: data.location?.trim() || null,
        meeting_url: data.meetingUrl?.trim() || null,
        google_event_id: null,
        created_at: now,
      }
      sessions.push(session)
    }

    let google = blob.googleCalendar || null
    if (data.syncGoogle && google?.access_token) {
      const written = await upsertGoogleEvent(google, session, offering.title)
      session = { ...session, google_event_id: written.eventId }
      const idx = sessions.findIndex((s) => s.id === session.id)
      if (idx >= 0) sessions[idx] = session
      google = written.connection
    }

    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, {
      offeringSessions: sessions,
      googleCalendar: google,
    })
    return {
      session,
      url: offeringShareUrl(ctx.doctor.id, offering.id, `session-${session.id}`),
    }
  })

export const deleteSession = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ id: z.string().min(1) }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, {
      offeringSessions: (blob.offeringSessions || []).filter((s) => s.id !== data.id),
    })
    return { ok: true as const }
  })

export const getPublicOffering = createServerFn({ method: 'GET' })
  .validator(z.object({ ownerId: z.string().min(1), offeringId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const admin = getSupabaseAdmin()
    if (!admin) throw new Error('Offering catalog is unavailable')
    const { data: doctor, error } = await admin
      .from('doctors')
      .select('id, full_name, clinic_organization, notes')
      .eq('id', data.ownerId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!doctor) throw new Error('Offering not found')
    const { blob } = splitDoctorNotes(doctor.notes)
    const offering = (blob.offerings || []).find((o) => o.id === data.offeringId)
    if (!offering) throw new Error('Offering not found')
    const sections = (blob.offeringSections || []).filter((s) => s.offering_id === offering.id)
    // Join links are for booked clients only, so they never leave the server here.
    const sessions = (blob.offeringSessions || [])
      .filter((s) => s.offering_id === offering.id)
      .map(({ meeting_url: _url, google_event_id: _event, ...s }) => s)
    const { online_url: _onlineUrl, owner_id: _owner, ...publicOffering } = offering
    const planIds = new Set(
      (blob.offeringPlanLinks || []).filter((l) => l.offering_id === offering.id).map((l) => l.plan_id),
    )
    const plans = (blob.plans || [])
      .filter((p) => planIds.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, price: p.price }))
    return {
      hostName: doctor.clinic_organization || doctor.full_name || 'Front Desk',
      offering: publicOffering,
      sections,
      sessions,
      plans,
    }
  })

export const startGoogleCalendar = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ returnPath: z.string().optional() }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const info = googleCalendarRedirectInfo()
    return {
      url: googleCalendarAuthUrl(
        encodeGoogleOAuthState(ctx.doctor.id, data.returnPath || '/settings'),
      ),
      redirectUri: info.redirectUri,
      warnings: info.warnings,
    }
  })

export const finishGoogleCalendar = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ code: z.string().min(1), state: z.string().min(1) }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const parsed = decodeGoogleOAuthState(data.state)
    if (parsed.doctorId !== ctx.doctor.id) {
      throw new Error('Google Calendar state did not match this owner')
    }
    const conn = await exchangeGoogleCode(data.code)
    const db = createOwnerSupabase(data.accessToken)
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { googleCalendar: conn })
    return { email: conn.email, connected: true as const, returnPath: parsed.returnPath }
  })

export const disconnectGoogleCalendar = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { googleCalendar: null })
    return { connected: false as const }
  })

export const listCalendarBoard = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    const sessions = blob.offeringSessions || []
    const offerings = blob.offerings || []
    let googleEvents: { id: string; summary: string; start: string | null }[] = []
    let googleError: string | null = null
    let google = blob.googleCalendar || null
    if (google?.access_token) {
      try {
        const now = new Date()
        // Cover past month + next ~4 months so month/week views stay populated.
        const from = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString()
        const to = new Date(now.getFullYear(), now.getMonth() + 5, 0, 23, 59, 59).toISOString()
        const listed = await listGoogleEvents(google, from, to)
        google = listed.connection
        googleEvents = listed.events.map((e) => ({
          id: e.id,
          summary: e.summary || '(no title)',
          start: e.start?.dateTime || e.start?.date || null,
        }))
        await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { googleCalendar: google })
      } catch (e) {
        googleError = e instanceof Error ? e.message : 'Google Calendar read failed'
      }
    }
    return {
      sessions,
      offerings,
      google: {
        connected: Boolean(google?.access_token),
        email: google?.email || null,
        configured: Boolean(env.googleClientId()),
        hasSecret: Boolean(env.googleClientSecret()),
        redirectUri: googleCalendarRedirectUri(),
        redirectWarnings: googleCalendarRedirectInfo().warnings,
        authorizedRedirectUris: [...DOCUMENTED_REDIRECT_URIS],
        error: googleError,
      },
      googleEvents,
    }
  })

export const testPlatformMail = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ to: z.string().email() }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    await resolveOwnerFromToken(data.accessToken)
    return sendMailSmtp({
      to: data.to,
      subject: 'Front Desk mail test',
      html: '<p>Resend is connected. You can send campaign and offering links from Front Desk.</p>',
      text: 'Resend is connected. You can send campaign and offering links from Front Desk.',
    })
  })
