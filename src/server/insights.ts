import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { normalizeAudience } from '~/lib/audience'
import { hasSupabase } from '~/lib/env'
import { aiConfigured, chatComplete } from '~/server/ai'
import {
  briefingFacts,
  type InsightsCatalog,
  type InsightsClient,
} from '~/lib/insights-stats'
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

const rangeInput = z.enum(['30d', '90d', '12m', 'all']).default('90d')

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
  return { ctx, blob, clients, codes, premium, summary, catalog }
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
You also receive live, aggregated facts about their practice as JSON (counts, offering titles, plan prices, upcoming schedule). Use them when the question is about the practice, and only quote numbers that are in the facts. No client names or emails are included; do not invent any.
Reply in plain text. Keep it short and easy to scan: short paragraphs, or lines starting with "- " for lists. No markdown headings, tables or bold.`

const chatInput = tokenInput.extend({
  range: rangeInput,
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
    const { ctx, clients, codes, premium, summary, catalog } = await loadInsightsData(data.accessToken)
    const facts = briefingFacts({
      clients,
      codes,
      catalog,
      tasks: {
        openTasks: summary.openTasks,
        completionRate: summary.taskCompletionRate,
        assigned: summary.totalAssignments,
        completed: summary.completedAssignments,
      },
      premiumPurchases: premium.count,
      range: data.range,
    })
    const practice = ctx.owner.brand_name || null
    const { content, model } = await chatComplete(
      [
        { role: 'system', content: ASSISTANT_PROMPT },
        {
          role: 'system',
          content: `Practice facts (${new Date().toISOString().slice(0, 10)}): ${JSON.stringify({ practice, ...facts })}`,
        },
        ...data.messages.slice(-12),
      ],
      { temperature: 0.6, maxTokens: 1400, timeoutMs: 30000 },
    )
    return { reply: content.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, ''), model }
  })
