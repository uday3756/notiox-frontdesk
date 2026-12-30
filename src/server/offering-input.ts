import { z } from 'zod'
import { MAX_GALLERY } from '~/lib/offering-format'
import { MAX_SESSIONS } from '~/lib/offering-idea'

/** Empty string clears a field; undefined leaves it as it was. */
const words = (max: number) => z.string().max(max)
const day = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Dates must be YYYY-MM-DD')

export const planPriceInput = z.object({
  amount: z.number().nonnegative(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'Currency must be a 3-letter code such as INR')
    .transform((c) => c.toUpperCase()),
})

/** An offering as the form, the sentence box and the assistant send it. */
export const offeringInput = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  kind: z.enum(['class', 'session', 'meeting', 'program', 'other']).optional(),
  imageUrl: words(2000).optional(),
  galleryUrls: z.array(words(2000)).max(MAX_GALLERY).optional(),
  isOneToOne: z.boolean().optional(),
  mode: z.enum(['onsite', 'online']).optional(),
  place: words(2000).optional(),
  onlineUrl: words(2000).optional(),
  offeringCode: words(64).optional(),
  startsOn: day.optional(),
  endsOn: day.optional(),
  term: z.enum(['monthly', 'fixed', '']).optional(),
  /** These three only count for a new offering. */
  planIds: z.array(words(80)).max(50).optional(),
  newPlan: z.object({ name: z.string().trim().min(1).max(200), price: planPriceInput }).optional(),
  sessions: z.array(z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime() })).max(MAX_SESSIONS).optional(),
})
