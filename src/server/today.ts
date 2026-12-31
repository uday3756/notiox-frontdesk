import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { NOT_NOW_DAYS } from '~/lib/today'
import { planPriceInput } from '~/server/offering-input'
import { resolveOwnerFromToken } from '~/server/owner-scope'
import { hideFromToday, loadToday, priceOffering, rewordNote, startTodayNote, unpriceOffering } from '~/server/today-run'

const tokenInput = z.object({ accessToken: z.string().min(10) })
const timeZone = z.string().max(64).optional()
const noteKind = z.enum(['invite', 'overdue', 'quiet'])
const message = z.string().trim().min(1, 'Write a message first.').max(5000)

export const getToday = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ timeZone }))
  .handler(({ data }) => loadToday(data.accessToken, data.timeZone))

/** Fixes who gets it. Nothing is sent until sendCampaignBatch is called with the same id. */
export const startTodayEmail = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      id: z.string().uuid(),
      kind: noteKind,
      clientIds: z.array(z.string()).min(1).max(100),
      subject: z.string().trim().min(1, 'Write a subject first.').max(300),
      message,
      timeZone,
    }),
  )
  .handler(({ data: { accessToken, ...note } }) => startTodayNote(accessToken, note))

export const rewordTodayEmail = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ kind: noteKind, message }))
  .handler(({ data }) => rewordNote(data.accessToken, data))

/** “Not now”: off the board for a week. `back` undoes it. */
export const putOffToday = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ keys: z.array(z.string().max(120)).min(1).max(500), back: z.boolean().optional() }))
  .handler(async ({ data }) => {
    await hideFromToday(await resolveOwnerFromToken(data.accessToken), data.keys, data.back ? 0 : NOT_NOW_DAYS)
    return { ok: true as const }
  })

export const setOfferingPrice = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      offeringId: z.string().min(1),
      planId: z.string().optional(),
      newPlan: z.object({ name: z.string().trim().min(1).max(200), price: planPriceInput }).optional(),
    }),
  )
  .handler(({ data }) => priceOffering(data.accessToken, data))

export const undoOfferingPrice = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ offeringId: z.string().min(1), planId: z.string().min(1), isNew: z.boolean() }))
  .handler(async ({ data }) => {
    await unpriceOffering(data.accessToken, data)
    return { ok: true as const }
  })
