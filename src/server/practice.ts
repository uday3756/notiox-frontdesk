import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { bookingStatus, paymentDue, SESSION_GRACE_MS, type Booking } from '~/lib/desk'
import { env, hasSupabase } from '~/lib/env'
import {
  intakeQuestions,
  remindersOn,
  visitMail,
  visitPlace,
  type ClientHomeLink,
  type IntakeForm,
  type SessionNote,
} from '~/lib/practice'
import { isShared } from '~/lib/offering-format'
import type { OwnerOfferingSession } from '~/lib/types'
import { requireFeature, resolveDeskFromToken } from '~/server/desk-scope'
import { mutateWorkspace, splitDoctorNotes, type WorkspaceBlob } from '~/server/fd-store'
import { loadOwnerClients, resolveOwnerFromToken } from '~/server/owner-scope'
import { getSupabaseAdmin } from '~/lib/supabase.server'
import { sendMail } from '~/server/smtp'

const tokenInput = z.object({ accessToken: z.string().min(10) })

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function practiceName(doctor: { clinic_organization?: string | null; full_name?: string | null }) {
  return doctor.clinic_organization?.trim() || doctor.full_name?.trim() || 'Front Desk'
}

function upcoming(sessions: OwnerOfferingSession[], offeringId: string) {
  const cutoff = Date.now() - SESSION_GRACE_MS
  return sessions
    .filter((session) => session.offering_id === offeringId && Date.parse(session.starts_at) > cutoff)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
}

async function doctorBySlug(ownerSlug: string) {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('This page is unavailable right now.')
  const { data, error } = await admin.from('doctors').select('id, full_name, clinic_organization, notes')
  if (error) throw new Error(error.message)
  const doctor = (data || []).find((row) => {
    return splitDoctorNotes(row.notes).blob.storefront?.ownerSlug === ownerSlug
  })
  if (!doctor) throw new Error('This offering is not available.')
  return doctor
}

async function doctorById(ownerId: string) {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('This page is unavailable right now.')
  const { data, error } = await admin
    .from('doctors')
    .select('id, full_name, clinic_organization, notes')
    .eq('id', ownerId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('This page is not available.')
  return data
}

export const getPracticeSettings = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!hasSupabase()) throw new Error('Supabase is not configured')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const { blob } = splitDoctorNotes(ctx.doctor.notes)
    return {
      remindersEnabled: remindersOn(blob.practice),
      intakeQuestions: intakeQuestions(blob.practice),
    }
  })

export const savePracticeSettings = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      remindersEnabled: z.boolean(),
      intakeQuestions: z.array(z.string().trim().min(1).max(200)).max(8),
    }),
  )
  .handler(async ({ data }) => {
    const ctx = await resolveOwnerFromToken(data.accessToken)
    await mutateWorkspace(ctx.doctor.id, (blob) => {
      blob.practice = {
        remindersEnabled: data.remindersEnabled,
        intakeQuestions: data.intakeQuestions.map((prompt, index) => ({
          id: `q${index + 1}`,
          prompt,
        })),
      }
      return { result: null, changed: true }
    })
    return { ok: true as const }
  })

export const getClientCare = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ clientId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const ctx = await resolveDeskFromToken(data.accessToken)
    requireFeature(ctx, 'clients')
    const clients = await loadOwnerClients(ctx.doctor.id, data.accessToken, ctx.db)
    const client = clients.find((row) => row.id === data.clientId)
    if (!client) throw new Error('That person is not in your list.')
    const { blob } = splitDoctorNotes(ctx.doctor.notes)
    const notes = (blob.sessionNotes || []).filter((note) => {
      if (note.client_id !== data.clientId) return false
      return ctx.role === 'owner' || !note.private
    })
    const home = (blob.clientHomes || []).find((link) => link.client_id === data.clientId) || null
    const intake = [...(blob.intakeForms || [])]
      .filter((form) => form.client_id === data.clientId)
      .sort((a, b) => b.sent_at.localeCompare(a.sent_at))
    return {
      role: ctx.role,
      bookings: (blob.bookings || []).filter((booking) => booking.client_id === data.clientId),
      notes,
      homeUrl: home ? `${env.appUrl()}/visit/${home.token}` : null,
      intake: intake.map((form) => ({
        token: form.token,
        sent_at: form.sent_at,
        submitted_at: form.submitted_at,
        answers: form.answers,
        questions: form.questions,
      })),
    }
  })

export const addSessionNote = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      clientId: z.string().min(1),
      body: z.string().trim().min(1).max(4000),
      private: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const ctx = await resolveDeskFromToken(data.accessToken)
    requireFeature(ctx, 'clients')
    if (data.private && ctx.role !== 'owner') throw new Error('Only the owner can keep a private note.')
    const note: SessionNote = {
      id: crypto.randomUUID(),
      client_id: data.clientId,
      body: data.body,
      private: data.private,
      created_at: new Date().toISOString(),
      created_by: { role: ctx.role, name: ctx.actorName },
    }
    await mutateWorkspace(ctx.doctor.id, (blob) => {
      blob.sessionNotes = [...(blob.sessionNotes || []), note]
      return { result: null, changed: true }
    })
    return { note }
  })

export const ensureClientHome = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ clientId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const ctx = await resolveDeskFromToken(data.accessToken)
    requireFeature(ctx, 'clients')
    const link = await mutateWorkspace<ClientHomeLink>(ctx.doctor.id, (blob) => {
      const existing = (blob.clientHomes || []).find((row) => row.client_id === data.clientId)
      if (existing) return { result: existing, changed: false }
      const next: ClientHomeLink = {
        token: crypto.randomUUID(),
        client_id: data.clientId,
        created_at: new Date().toISOString(),
      }
      blob.clientHomes = [...(blob.clientHomes || []), next]
      return { result: next, changed: true }
    })
    return { url: `${env.appUrl()}/visit/${link.token}` }
  })

export const sendIntakeForm = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ clientId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const ctx = await resolveDeskFromToken(data.accessToken)
    requireFeature(ctx, 'clients')
    const clients = await loadOwnerClients(ctx.doctor.id, data.accessToken, ctx.db)
    const client = clients.find((row) => row.id === data.clientId)
    if (!client) throw new Error('That person is not in your list.')
    const form = await mutateWorkspace<IntakeForm>(ctx.doctor.id, (blob) => {
      const next: IntakeForm = {
        token: crypto.randomUUID(),
        client_id: data.clientId,
        questions: intakeQuestions(blob.practice),
        sent_at: new Date().toISOString(),
        submitted_at: null,
        answers: null,
      }
      blob.intakeForms = [...(blob.intakeForms || []), next]
      return { result: next, changed: true }
    })
    const url = `${env.appUrl()}/intake/${form.token}`
    if (!client.email) {
      return { url, mailed: false, message: 'No email is on file. Copy the form link instead.' }
    }
    const name = practiceName(ctx.doctor)
    const sent = await sendMail({
      from: 'help',
      to: client.email,
      subject: `A short form from ${name}`,
      text: `Please fill this short form before your first session: ${url}`,
      html: `<p>Please fill this short form before your first session.</p><p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`,
      own: splitDoctorNotes(ctx.doctor.notes).blob.smtp,
    })
    if (!sent.ok) {
      return { url, mailed: false, message: `${sent.error} The form is saved, so you can copy the link instead.` }
    }
    return { url, mailed: true, message: 'Intake form sent.' }
  })

/** Tells one person about their visit: a reminder, or the answer to their request. */
export const sendVisitReminder = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      bookingId: z.string().min(1),
      about: z.enum(['reminder', 'confirmed', 'declined']).default('reminder'),
      timeZone: z.string().max(64).optional(),
      /** Do nothing when a reminder has gone already. */
      once: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const ctx = await resolveDeskFromToken(data.accessToken)
    requireFeature(ctx, 'offerings')
    const { blob } = splitDoctorNotes(ctx.doctor.notes)
    const isReminder = data.about === 'reminder'
    if (isReminder && !remindersOn(blob.practice)) throw new Error('Visit reminders are turned off in Settings.')
    const booking = (blob.bookings || []).find((row) => row.id === data.bookingId)
    if (!booking) throw new Error('That booking is gone.')
    const status = bookingStatus(booking)
    if (data.about === 'declined') {
      if (status !== 'declined') throw new Error('That request is not declined.')
    } else if (status !== 'confirmed') throw new Error('Confirm the request before sending a reminder.')
    if (data.once && booking.reminder_sent_at) return { ok: true as const }
    let email = booking.client_email
    if (!email) {
      const clients = await loadOwnerClients(ctx.doctor.id, data.accessToken, ctx.db)
      email = clients.find((row) => row.id === booking.client_id)?.email
    }
    if (!email) throw new Error('This person has no email for a reminder.')
    const offering = (blob.offerings || []).find((row) => row.id === booking.offering_id)
    const session = (blob.offeringSessions || []).find((row) => row.id === booking.session_id)
    const { subject, lines } = visitMail(data.about, {
      brand: practiceName(ctx.doctor),
      offering: booking.offering_title,
      startsAt: booking.starts_at,
      place: visitPlace(offering, session),
      timeZone: data.timeZone || ctx.doctor.timezone || undefined,
    })
    const sent = await sendMail({
      from: 'help',
      to: email,
      subject,
      text: lines.join('\n'),
      html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join(''),
      replyTo: ctx.doctor.email,
      own: blob.smtp,
    })
    if (!sent.ok) throw new Error(`The ${isReminder ? 'reminder' : 'email'} was not sent. ${sent.error}`)
    if (isReminder) {
      await mutateWorkspace(ctx.doctor.id, (current) => {
        const row = (current.bookings || []).find((item) => item.id === booking.id)
        if (!row) return { result: null, changed: false }
        row.reminder_sent_at = new Date().toISOString()
        return { result: null, changed: true }
      })
    }
    return { ok: true as const }
  })

function publicBookingView(blob: WorkspaceBlob, booking: Booking) {
  const offering = (blob.offerings || []).find((row) => row.id === booking.offering_id)
  const session = (blob.offeringSessions || []).find((row) => row.id === booking.session_id)
  return {
    reference: booking.reference,
    offering: booking.offering_title,
    plan: booking.plan_name,
    starts_at: booking.starts_at,
    place: bookingStatus(booking) === 'confirmed' ? visitPlace(offering, session) : null,
    amount: booking.amount,
    currency: booking.currency,
    payment_state: booking.payment_state,
    payment_due: paymentDue(booking.payment_state) && booking.amount > 0,
    status: bookingStatus(booking),
  }
}

export const getPublicVisit = createServerFn({ method: 'GET' })
  .validator(z.object({ token: z.string().min(10) }))
  .handler(async ({ data }) => {
    const admin = getSupabaseAdmin()
    if (!admin) throw new Error('This page is unavailable right now.')
    const { data: doctors, error } = await admin.from('doctors').select('id, full_name, clinic_organization, notes')
    if (error) throw new Error(error.message)
    for (const doctor of doctors || []) {
      const { blob } = splitDoctorNotes(doctor.notes)
      const home = (blob.clientHomes || []).find((link) => link.token === data.token)
      if (!home) continue
      const bookings = (blob.bookings || [])
        .filter((booking) => booking.client_id === home.client_id && bookingStatus(booking) !== 'declined')
        .sort((a, b) => (a.starts_at || a.created_at).localeCompare(b.starts_at || b.created_at))
      const intake = (blob.intakeForms || []).find(
        (form) => form.client_id === home.client_id && !form.submitted_at,
      )
      return {
        practice: practiceName(doctor),
        upcoming: bookings
          .filter((booking) => !booking.starts_at || Date.parse(booking.starts_at) > Date.now() - SESSION_GRACE_MS)
          .map((booking) => publicBookingView(blob, booking)),
        receipts: bookings
          .filter((booking) => booking.payment_state === 'paid' || booking.payment_state === 'waived')
          .map((booking) => publicBookingView(blob, booking)),
        intakeUrl: intake ? `/intake/${intake.token}` : null,
      }
    }
    throw new Error('This page is not available.')
  })

export const getPublicIntake = createServerFn({ method: 'GET' })
  .validator(z.object({ token: z.string().min(10) }))
  .handler(async ({ data }) => {
    const admin = getSupabaseAdmin()
    if (!admin) throw new Error('This page is unavailable right now.')
    const { data: doctors, error } = await admin.from('doctors').select('id, full_name, clinic_organization, notes')
    if (error) throw new Error(error.message)
    for (const doctor of doctors || []) {
      const { blob } = splitDoctorNotes(doctor.notes)
      const form = (blob.intakeForms || []).find((row) => row.token === data.token)
      if (!form) continue
      return {
        practice: practiceName(doctor),
        questions: form.questions,
        submitted: Boolean(form.submitted_at),
      }
    }
    throw new Error('This form is not available.')
  })

export const submitPublicIntake = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      token: z.string().min(10),
      answers: z.record(z.string(), z.string().trim().max(2000)),
    }),
  )
  .handler(async ({ data }) => {
    const admin = getSupabaseAdmin()
    if (!admin) throw new Error('This page is unavailable right now.')
    const { data: doctors, error } = await admin.from('doctors').select('id, notes')
    if (error) throw new Error(error.message)
    const doctor = (doctors || []).find((row) =>
      splitDoctorNotes(row.notes).blob.intakeForms?.some((form) => form.token === data.token),
    )
    if (!doctor) throw new Error('This form is not available.')
    await mutateWorkspace(doctor.id, (blob) => {
      const form = (blob.intakeForms || []).find((row) => row.token === data.token)
      if (!form) throw new Error('This form is not available.')
      if (form.submitted_at) return { result: null, changed: false }
      form.submitted_at = new Date().toISOString()
      form.answers = data.answers
      return { result: null, changed: true }
    })
    return { ok: true as const }
  })

async function publicOfferingPayload(doctor: {
  id: string
  full_name: string | null
  clinic_organization: string | null
  notes: string | null
}, offeringId: string) {
  const { blob } = splitDoctorNotes(doctor.notes)
  const offering = (blob.offerings || []).find((row) => row.id === offeringId)
  if (!offering || !isShared(offering)) throw new Error('Offering not found')
  const planIds = new Set(
    (blob.offeringPlanLinks || []).filter((link) => link.offering_id === offering.id).map((link) => link.plan_id),
  )
  return {
    ownerId: doctor.id,
    hostName: practiceName(doctor),
    offering: {
      id: offering.id,
      title: offering.title,
      description: offering.description,
      mode: offering.mode,
      place: offering.place,
    },
    plans: (blob.plans || [])
      .filter((plan) => planIds.has(plan.id))
      .map((plan) => ({ id: plan.id, name: plan.name, price: plan.price })),
    sessions: upcoming(blob.offeringSessions || [], offering.id).map((session) => ({
      id: session.id,
      title: session.title,
      starts_at: session.starts_at,
      location: session.location,
    })),
  }
}

export const getPublicRequest = createServerFn({ method: 'GET' })
  .validator(z.object({ ownerSlug: z.string().min(1), offeringId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const doctor = await doctorBySlug(data.ownerSlug)
    return publicOfferingPayload(doctor, data.offeringId)
  })

export const getPublicRequestByOwner = createServerFn({ method: 'GET' })
  .validator(z.object({ ownerId: z.string().min(1), offeringId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const doctor = await doctorById(data.ownerId)
    return publicOfferingPayload(doctor, data.offeringId)
  })

export const submitPublicRequest = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      requestId: z.string().uuid(),
      ownerSlug: z.string().min(1).optional(),
      ownerId: z.string().min(1).optional(),
      offeringId: z.string().min(1),
      planId: z.string().optional(),
      sessionId: z.string().optional(),
      startsAt: z.string().optional(),
      name: z.string().trim().min(1).max(80),
      email: z.string().trim().email().max(160),
    }),
  )
  .handler(async ({ data }) => {
    const doctor = data.ownerSlug ? await doctorBySlug(data.ownerSlug) : data.ownerId ? await doctorById(data.ownerId) : null
    if (!doctor) throw new Error('This offering is not available.')
    const booking = await mutateWorkspace<Booking>(doctor.id, (blob) => {
      const existing = (blob.bookings || []).find((row) => row.request_id === data.requestId)
      if (existing) return { result: existing, changed: false }
      const offering = (blob.offerings || []).find((row) => row.id === data.offeringId)
      if (!offering || !isShared(offering)) throw new Error('That offering is no longer available.')
      const planIds = (blob.offeringPlanLinks || [])
        .filter((link) => link.offering_id === offering.id)
        .map((link) => link.plan_id)
      const plans = (blob.plans || []).filter((plan) => planIds.includes(plan.id))
      const plan = plans.find((row) => row.id === data.planId) || null
      if (plans.length && !plan) throw new Error('Choose a plan.')
      const sessions = upcoming(blob.offeringSessions || [], offering.id)
      const session = sessions.find((row) => row.id === data.sessionId) || null
      if (sessions.length && !session) throw new Error('Choose an open time.')
      if (data.sessionId && !session) throw new Error('That time is no longer open.')
      const next: Booking = {
        id: crypto.randomUUID(),
        owner_id: doctor.id,
        reference: `RQ-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        request_id: data.requestId,
        offering_id: offering.id,
        offering_title: offering.title,
        plan_id: plan?.id ?? null,
        plan_name: plan?.name ?? null,
        session_id: session?.id ?? null,
        session_title: session?.title ?? null,
        starts_at: session?.starts_at ?? (data.startsAt ? new Date(data.startsAt).toISOString() : null),
        client_id: '',
        client_name: data.name,
        client_email: data.email.toLowerCase(),
        amount: plan ? plan.price.amount : 0,
        currency: (plan?.price.currency || 'INR').toUpperCase(),
        payment_state: 'pay_later',
        status: 'requested',
        created_by: { role: 'staff', name: 'Website' },
        created_at: new Date().toISOString(),
      }
      blob.bookings = [...(blob.bookings || []), next]
      return { result: next, changed: true }
    })
    return { reference: booking.reference }
  })
