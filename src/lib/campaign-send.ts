import { describeCounts, showTimes } from '~/lib/campaign-progress'
import { getAccessToken } from '~/lib/session'
import type { CampaignCounts } from '~/server/campaign-run'
import { sendCampaignBatch } from '~/server/email'

/** Emails this window is sending or has finished. The board leaves them out: it may know less than we do. */
const inHand = new Set<string>()
export const isInHand = (campaignId: string) => inHand.has(campaignId)

/** Sends a few people at a time until everybody is done or the server says stop. `say` hears how far it is. */
export async function sendWholeCampaign(campaignId: string, say: (progress: string) => void) {
  inHand.add(campaignId)
  try {
    const answer = await sendParts(campaignId, say)
    if (answer.state !== 'done') inHand.delete(campaignId)
    return answer
  } catch (e) {
    inHand.delete(campaignId)
    throw e
  }
}

async function sendParts(campaignId: string, say: (progress: string) => void) {
  let waits = 0
  for (;;) {
    const accessToken = await getAccessToken()
    if (!accessToken) throw new Error('Sign in required')
    const result = await sendCampaignBatch({ data: { accessToken, campaignId } })
    const progress = describeCounts(result.counts)
    const answer = (state: 'done' | 'paused' | 'busy') => ({
      state,
      progress,
      reason: showTimes(result.reason || ''),
      counts: result.counts as CampaignCounts,
    })
    if (result.state === 'done' || result.state === 'paused') return answer(result.state)
    if (result.state === 'busy') {
      waits += 1
      if (waits > 5) return answer('busy')
      await new Promise((done) => setTimeout(done, 3000))
    }
    say(progress)
  }
}
