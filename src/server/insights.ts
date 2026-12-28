import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { practiceDataset } from '~/lib/assistant-context'
import { normalizeAudience } from '~/lib/audience'
import { hasSupabase } from '~/lib/env'
import { aiConfigured, chatComplete } from '~/server/ai'
import type { InsightsCatalog, InsightsClient } from '~/lib/insights-stats'
import { loadWorkspace } from '~/server/fd-store'
import {
  createOwnerSupabase,
  insightsFromOwnerData,
  loadOwnerClients,
  loadOwnerCodes,
  loadOwnerPremiumPurchases,
  resolveOwnerFromToken,
} from '~/server/owner-scope'

const tokenInput = z.object({
  accessToken: z.string().min(10).optional(),
})

async function loadInsightsData(accessToken: string) {
  if (!hasSupabase()) throw new Error('Supabase is not configured')
  const ctx = await resolveOwnerFromToken(accessToken)
  const db = createOwnerSupabase(accessToken)
  const [{ blob }, ownerClients, codes] = await Promise.all([
    loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes),
    loadOwnerClients(ctx.doctor.id, accessToken),
    loadOwnerCodes(ctx.doctor.id, accessToken),
  ])
  const premium = await loadOwnerPremiumPurchases(ctx.doctor.id, accessToken, ownerClients)
  const summary = insightsFromOwnerData(
    ownerClients,
    codes,
    { assignments: blob.assignments, tasks: blob.tasks, topics: blob.topics },
    premium.count,
  )
  const clients: InsightsClient[] = ownerClients.map((c) => ({
    id: c.id,
    name: c.full_name || c.email.split('@')[0] || 'Client',
    email: c.email,
    status: c.status,
    createdAt: c.created_at,
    code: c.tags[0] || null,
  }))
  const catalog: InsightsCatalog = {
    offerings: blob.offerings || [],
    sessions: blob.offeringSessions || [],
    plans: blob.plans || [],
    planLinks: blob.offeringPlanLinks || [],
  }
  return { ctx, blob, ownerClients, clients, codes, premium, summary, catalog }
}

export const getInsights = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const { ctx, blob, clients, codes, premium, summary, catalog } = await loadInsightsData(
      data.accessToken,
    )
    return {
      owner: ctx.owner,
      audience: normalizeAudience(blob.audience),
      clients,
      codes: codes.map((c) => ({ code: c.code, active: c.active, label: c.label, createdAt: c.created_at })),
      summary,
      premium,
      catalog,
      ai: { configured: aiConfigured() },
    }
  })

const ASSISTANT_PROMPT = `You are the AI assistant inside Front Desk, the console a coach, trainer or clinic owner uses to run their practice.
Help with anything the owner asks: writing messages, emails and social posts, planning offerings and plans, pricing ideas, session plans, coaching tips, or explaining their numbers.
You receive the owner's live practice data below: their people by name, offerings, plans, tasks and who still owes them, upcoming calendar and referral codes. It is their own data, so answer questions about specific people, offerings, tasks or dates directly from it.
Only state facts, names, numbers and dates that appear in the data. If something is not there (for example emails, payments or private notes), say so plainly instead of guessing. When drafting a message for a named person, use their name and the work or sessions the data shows for them.
When asked who is overdue, use only the OVERDUE section. Do not add people whose work is merely due later. An offering has no plan only when its plans column says "no plan attached".
Reply in plain text. Keep it short and easy to scan: short paragraphs, or lines starting with "- " for lists. No markdown headings, tables or bold.`

const chatInput = tokenInput.extend({
  timeZone: z.string().max(64).optional(),
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4000) }))
    .min(1)
    .max(20),
})

export const askAssistant = createServerFn({ method: 'POST' })
  .validator(chatInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (data.messages[data.messages.length - 1]?.role !== 'user') throw new Error('Ask a question first')
    const { ctx, blob, ownerClients, codes, premium, catalog } = await loadInsightsData(data.accessToken)
    const dataset = practiceDataset(
      {
        practice: ctx.owner.brand_name,
        ownerName: ctx.owner.full_name,
        bio: blob.bio,
        audience: blob.audience,
        clients: ownerClients,
        codes,
        topics: blob.topics,
        tasks: blob.tasks,
        assignments: blob.assignments,
        offerings: catalog.offerings,
        sessions: catalog.sessions,
        plans: catalog.plans,
        planLinks: catalog.planLinks,
        premiumPurchases: premium.count,
      },
      { timeZone: data.timeZone },
    )
    const { content, model } = await chatComplete(
      [
        { role: 'system', content: ASSISTANT_PROMPT },
        { role: 'system', content: `Practice data:\n${dataset}` },
        ...data.messages.slice(-12),
      ],
      { temperature: 0.5, maxTokens: 1200, timeoutMs: 30000 },
    )
    return { reply: content.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, ''), model }
  })
