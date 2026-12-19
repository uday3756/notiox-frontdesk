import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { normalizeAudience } from '~/lib/audience'
import { env, hasSupabase } from '~/lib/env'
import {
  briefingFacts,
  ruleBriefing,
  type Briefing,
  type BriefingFacts,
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
      ai: { configured: Boolean(env.aiApiKey()), model: env.aiModel() },
    }
  })

const SYSTEM_PROMPT = `You are the insights analyst inside Front Desk, an owner console for coaches and ADHD trainers.
You receive aggregated, anonymous business facts as JSON and an optional owner question.
Return ONLY valid JSON with this shape:
{"headline":"one sentence, under 22 words","insights":[{"title":"under 9 words","detail":"one or two short sentences","tone":"good|watch|idea"}],"actions":["short imperative next step"]}
Rules:
- 3 or 4 insights, 2 or 3 actions. Plain, warm, specific language an ADHD coach can scan fast.
- Use only numbers present in the facts. Never invent clients, revenue, or percentages that are not derivable.
- Refer to offerings and plans by their titles when useful. No names or emails exist in the data; do not make any up.
- If the owner asked a question, make the headline answer it directly.`

async function modelBriefing(facts: BriefingFacts, question: string | undefined): Promise<Briefing | null> {
  const apiKey = env.aiApiKey()
  if (!apiKey) return null
  const model = env.aiModel()
  const res = await fetch(env.aiChatUrl(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      max_completion_tokens: 1400,
      ...(model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify({ question: question || null, facts }) },
      ],
    }),
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`AI provider error (${res.status}): ${text.slice(0, 160)}`)
  }
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  const content = json.choices?.[0]?.message?.content || ''
  const match = content.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('AI did not return JSON')
  const parsed = JSON.parse(match[0]) as Partial<Briefing>
  const insights = (parsed.insights || [])
    .filter((i) => i && typeof i.title === 'string' && typeof i.detail === 'string')
    .slice(0, 4)
    .map((i) => ({
      title: i.title,
      detail: i.detail,
      tone: (['good', 'watch', 'idea'] as const).includes(i.tone as 'good') ? i.tone : 'idea',
    }))
  if (!parsed.headline || !insights.length) throw new Error('AI JSON missing fields')
  return {
    headline: parsed.headline,
    insights,
    actions: (parsed.actions || []).filter((a): a is string => typeof a === 'string').slice(0, 3),
  }
}

export const generateInsightsBriefing = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      range: rangeInput,
      question: z.string().max(300).optional(),
    }),
  )
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const { clients, codes, premium, summary, catalog } = await loadInsightsData(data.accessToken)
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
    const question = data.question?.trim() || undefined
    try {
      const ai = await modelBriefing(facts, question)
      if (ai) return { ...ai, source: 'ai' as const, model: env.aiModel(), warning: null }
    } catch (e) {
      return {
        ...ruleBriefing(facts),
        source: 'rules' as const,
        model: null,
        warning: e instanceof Error ? e.message : 'AI provider failed',
      }
    }
    return {
      ...ruleBriefing(facts),
      source: 'rules' as const,
      model: null,
      warning: 'No AI key configured on this deployment',
    }
  })
