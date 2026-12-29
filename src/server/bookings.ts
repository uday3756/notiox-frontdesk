import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { normalizeAudience } from '~/lib/audience'
import { needsAmount, PAYMENT_STATE, SESSION_GRACE_MS, type Booking } from '~/lib/desk'
import type { OwnerOfferingSession } from '~/lib/types'
import { requireFeature, resolveDeskFromToken } from '~/server/desk-scope'
import { mutateWorkspace, splitDoctorNotes, type WorkspaceBlob } from '~/server/fd-store'
import { loadOwnerClients } from '~/server/owner-scope'

const tokenInput = z.object({ accessToken: z.string().min(10) })

async function deskForBookings(accessToken: string) {
  const ctx = await resolveDeskFromToken(accessToken)
  requireFeature(ctx, 'offerings')
  return ctx
}

function plansFor(blob: WorkspaceBlob, offeringId: string) {
  const ids = (blob.offeringPlanLinks || [])
    .filter((l) => l.offering_id === offeringId)
    .map((l) => l.plan_id)
  return (blob.plans || []).filter((p) => ids.includes(p.id))
}

function upcomingSessions(blob: WorkspaceBlob, offeringId: string): OwnerOfferingSession[] {
  const cutoff = Date.now() - SESSION_GRACE_MS
  return (blob.offeringSessions || [])
    .filter((s) => s.offering_id === offeringId && Date.parse(s.starts_at) > cutoff)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
}

/** Everything the booking steps need, and nothing else from the workspace. */
export const getBookingDesk = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const ctx = await deskForBookings(data.accessToken)
    const { blob } = splitDoctorNotes(ctx.doctor.notes)
    const clients = await loadOwnerClients(ctx.doctor.id, data.accessToken, ctx.db)
    return {
      audience: normalizeAudience(blob.audience),
      clients: clients.map((c) => ({ id: c.id, name: c.full_name, email: c.email })),
      offerings: (blob.offerings || []).map((o) => ({
        id: o.id,
        title: o.title,
        kind: o.kind,
        is_one_to_one: o.is_one_to_one,
        image_url: o.image_url,
        where: o.mode === 'online' ? 'Online' : o.place || 'In person',
        plans: plansFor(blob, o.id).map((p) => ({ id: p.id, name: p.name, price: p.price })),
        sessions: upcomingSessions(blob, o.id).map((s) => ({
          id: s.id,
          title: s.title,
          starts_at: s.starts_at,
        })),
      })),
    }
  })

export const listBookings = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const ctx = await deskForBookings(data.accessToken)
    const { blob } = splitDoctorNotes(ctx.doctor.notes)
    return {
      audience: normalizeAudience(blob.audience),
      bookings: [...(blob.bookings || [])].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    }
  })

export const createBooking = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      requestId: z.string().uuid(),
      offeringId: z.string().min(1),
      clientId: z.string().min(1),
      planId: z.string().optional(),
      sessionId: z.string().optional(),
      startsAt: z
        .string()
        .refine((v) => !Number.isNaN(Date.parse(v)), 'Date is not valid')
        .optional(),
      /** Only used for offerings with no plan; otherwise the plan sets the price. */
      amount: z.number().min(0).max(10_000_000).optional(),
      currency: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{3}$/, 'Currency must be a 3-letter code such as INR')
        .optional(),
      payment: z.enum(['card', 'qr', 'later', 'waived']),
    }),
  )
  .handler(async ({ data }) => {
    const ctx = await deskForBookings(data.accessToken)
    const clients = await loadOwnerClients(ctx.doctor.id, data.accessToken, ctx.db)
    const client = clients.find((c) => c.id === data.clientId)
    if (!client) throw new Error('That person is not in your list.')

    const booking = await mutateWorkspace<Booking>(ctx.doctor.id, (blob) => {
      const existing = (blob.bookings || []).find((b) => b.request_id === data.requestId)
      if (existing) return { result: existing, changed: false }

      const offering = (blob.offerings || []).find((o) => o.id === data.offeringId)
      if (!offering) throw new Error('That offering no longer exists.')

      const plans = plansFor(blob, offering.id)
      const plan = plans.find((p) => p.id === data.planId) || null
      if (plans.length && !plan) throw new Error('Choose a plan.')

      const sessions = upcomingSessions(blob, offering.id)
      const session = sessions.find((s) => s.id === data.sessionId) || null
      if (data.sessionId && !session) throw new Error('That session is no longer available.')
      if (sessions.length && !session) throw new Error('Choose a session.')

      const amount = plan ? plan.price.amount : (data.amount ?? 0)
      if (amount <= 0 && needsAmount(data.payment)) {
        throw new Error('There is nothing to charge. Choose Pay later or Waive payment.')
      }

      const next: Booking = {
        id: crypto.randomUUID(),
        owner_id: ctx.doctor.id,
        reference: `BK-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        request_id: data.requestId,
        offering_id: offering.id,
        offering_title: offering.title,
        plan_id: plan?.id ?? null,
        plan_name: plan?.name ?? null,
        session_id: session?.id ?? null,
        session_title: session?.title ?? null,
        starts_at:
          session?.starts_at ?? (data.startsAt ? new Date(data.startsAt).toISOString() : null),
        client_id: client.id,
        client_name: client.full_name || client.email,
        amount,
        currency: (plan?.price.currency || data.currency || 'INR').toUpperCase(),
        payment_state: PAYMENT_STATE[data.payment],
        created_by: { role: ctx.role, name: ctx.actorName },
        created_at: new Date().toISOString(),
      }
      blob.bookings = [...(blob.bookings || []), next]
      return { result: next, changed: true }
    })
    return { booking }
  })
