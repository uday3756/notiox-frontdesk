import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { hasSupabase } from '~/lib/env'
import { listCampaignsFor, sendCampaignPart, startCampaignFor, testCampaign } from '~/server/campaigns'
import { readStopLink } from '~/server/stop-emails'

const tokenInput = z.object({ accessToken: z.string().min(10) })
const campaignInput = tokenInput.extend({ campaignId: z.string().uuid() })

function requireSupabase() {
  if (!hasSupabase()) throw new Error('Supabase is not configured')
}

export const testSendCampaign = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      campaignId: z.string().uuid().optional(),
      subject: z.string().trim().min(1).max(300),
      bodyHtml: z.string().min(1).max(200_000),
      extraContent: z.string().max(50_000).optional(),
      media: z
        .object({
          imageUrl: z.string().optional(),
          videoUrl: z.string().optional(),
          linkUrl: z.string().optional(),
          linkLabel: z.string().optional(),
        })
        .optional(),
      testToEmail: z.string().email().optional(),
    }),
  )
  .handler(async ({ data }) => {
    requireSupabase()
    const { accessToken, testToEmail, ...text } = data
    return testCampaign(accessToken, { ...text, to: testToEmail })
  })

/** Fixes the list of people. Nothing is sent until sendCampaignBatch is called. */
export const startCampaign = createServerFn({ method: 'POST' })
  .validator(
    campaignInput.extend({
      recipientMode: z.enum(['all', 'selected']),
      recipientClientIds: z.array(z.string()).default([]),
      extraEmails: z.array(z.string().trim().email()).default([]),
    }),
  )
  .handler(async ({ data }) => {
    requireSupabase()
    return startCampaignFor(data.accessToken, {
      campaignId: data.campaignId,
      everyone: data.recipientMode === 'all',
      clientIds: data.recipientClientIds,
      extraEmails: data.extraEmails,
    })
  })

/** Sends to the next few people. The page calls this again while the answer is "more". */
export const sendCampaignBatch = createServerFn({ method: 'POST' })
  .validator(campaignInput)
  .handler(async ({ data }) => {
    requireSupabase()
    return sendCampaignPart(data.accessToken, data.campaignId)
  })

/** Public: the secret in the link is the only key. */
export const getStopLink = createServerFn({ method: 'POST' })
  .validator(z.object({ t: z.string().max(100) }))
  .handler(({ data }) => readStopLink(data.t))

export const listCampaigns = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    requireSupabase()
    return { campaigns: await listCampaignsFor(data.accessToken) }
  })
