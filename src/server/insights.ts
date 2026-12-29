import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { practiceDataset } from '~/lib/assistant-context'
import { normalizeAudience } from '~/lib/audience'
import { hasSupabase } from '~/lib/env'
import { applySiteAssistantEdits, siteAssistantSummary } from '~/lib/site-assistant'
import { sanitizeSiteConfig, type SiteConfig } from '~/lib/site-config'
import { aiConfigured, chatComplete } from '~/server/ai'
import type { InsightsCatalog, InsightsClient } from '~/lib/insights-stats'
import { resolveDeskFromToken } from '~/server/desk-scope'
import { loadWorkspace } from '~/server/fd-store'
import { getRemoteDraft, putRemoteDraft } from '~/server/notio-teams'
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

const SITE_EDIT_PROMPT = `You can also change the owner's website draft when they ask. Reply with JSON only, no markdown:
{"reply":"plain text for the owner","edits":null}
or, when they asked for a website change:
{"reply":"what you changed","edits":{...}}
Allowed edit keys only:
paletteId (warm-paper, calm-clinic, soft-sage, deep-ink), themeId, colors (background, surface, text, muted, primary, primaryText, accent, border as #hex), headingFont, bodyFont, radius, faviconUrl, logoUrl, shareImageUrl, tagline, popup {enabled, title, description, trigger, delaySeconds}, addPages [{title}], sections [{page, sectionId, type, title, heading, subtitle, textColor, backgroundColor, align, fontFamily}].
Use section ids from the website summary. Colours must be #hex. Do not publish. If the request is not a website change, edits must be null. If a change is not in the allowed keys, say so and leave edits null.`

const chatInput = tokenInput.extend({
  timeZone: z.string().max(64).optional(),
  allowSiteEdits: z.boolean().optional(),
  site: z.unknown().optional(),
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4000) }))
    .min(1)
    .max(20),
})

function plainReply(content: string) {
  return content.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').trim()
}

function parseAssistantJson(content: string): { reply: string; edits: unknown } {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return { reply: plainReply(content), edits: null }
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1)) as { reply?: unknown; edits?: unknown }
    const reply = typeof parsed.reply === 'string' ? plainReply(parsed.reply) : plainReply(content)
    return { reply, edits: parsed.edits ?? null }
  } catch {
    return { reply: plainReply(content), edits: null }
  }
}

function siteOptions(slug: string, businessName: string, email: string, timezone?: string) {
  return { ownerSlug: slug, businessName, contactEmail: email, timezone }
}

export const askAssistant = createServerFn({ method: 'POST' })
  .validator(chatInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (data.messages[data.messages.length - 1]?.role !== 'user') throw new Error('Ask a question first')
    if (!hasSupabase()) throw new Error('Supabase is not configured')

    const desk = await resolveDeskFromToken(data.accessToken)
    const { blob } = await loadWorkspace(desk.db, desk.doctor.id, desk.doctor.notes)
    const ownerClients = await loadOwnerClients(
      desk.doctor.id,
      data.accessToken,
      desk.role === 'staff' ? desk.db : undefined,
    )
    const codes =
      desk.role === 'staff'
        ? await loadOwnerCodes(desk.doctor.id, data.accessToken, desk.db)
        : await loadOwnerCodes(desk.doctor.id, data.accessToken)
    const premium =
      desk.role === 'owner'
        ? await loadOwnerPremiumPurchases(desk.doctor.id, data.accessToken, ownerClients)
        : { count: 0 }
    const catalog: InsightsCatalog = {
      offerings: blob.offerings || [],
      sessions: blob.offeringSessions || [],
      plans: blob.plans || [],
      planLinks: blob.offeringPlanLinks || [],
    }
    const dataset = practiceDataset(
      {
        practice: desk.owner.brand_name,
        ownerName: desk.role === 'owner' ? desk.owner.full_name : desk.actorName,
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

    const canEditSite = desk.role === 'owner' && data.allowSiteEdits === true
    const businessName =
      desk.doctor.clinic_organization?.trim() ||
      desk.doctor.full_name?.trim() ||
      (desk.doctor.email || '').split('@')[0] ||
      'My practice'
    const email = desk.doctor.email || ''
    const slug = blob.storefront?.ownerSlug || ''

    let site: SiteConfig | null = null
    if (canEditSite && slug) {
      const opts = siteOptions(slug, businessName, email, desk.doctor.timezone || undefined)
      if (data.site) site = sanitizeSiteConfig(data.site, opts)
      else {
        const remote = await getRemoteDraft(slug).catch(() => null)
        site = remote ? sanitizeSiteConfig(remote, opts) : null
      }
    }

    const messages = [
      { role: 'system' as const, content: ASSISTANT_PROMPT },
      { role: 'system' as const, content: `Practice data:\n${dataset}` },
      ...(canEditSite
        ? [
            { role: 'system' as const, content: SITE_EDIT_PROMPT },
            {
              role: 'system' as const,
              content: site
                ? `Website draft:\n${siteAssistantSummary(site)}`
                : 'No website draft is open yet. If they ask to change the website, tell them to open Storefront once so a draft exists.',
            },
          ]
        : [
            {
              role: 'system' as const,
              content:
                desk.role === 'staff'
                  ? 'You are helping Front Desk staff. Do not change the website. Do not discuss owner settings.'
                  : 'Do not change the website in this reply.',
            },
          ]),
      ...data.messages.slice(-12),
    ]

    const { content, model } = await chatComplete(messages, {
      temperature: 0.4,
      maxTokens: canEditSite ? 1600 : 1200,
      timeoutMs: 30000,
    })

    if (!canEditSite) return { reply: plainReply(content), model }

    const parsed = parseAssistantJson(content)
    if (!parsed.edits || !site || !slug) {
      return { reply: parsed.reply, model, siteNote: undefined as string | undefined }
    }

    const applied = applySiteAssistantEdits(
      site,
      parsed.edits,
      siteOptions(slug, businessName, email, desk.doctor.timezone || undefined),
    )
    if (!applied.notes.length) {
      return { reply: parsed.reply, model }
    }

    const liveDraft = Boolean(data.site)
    if (!liveDraft) {
      const written = await putRemoteDraft(slug, applied.site)
      if (!written.ok) {
        return {
          reply: parsed.reply,
          model,
          siteNote: `I prepared the website change, but the draft was not saved: ${written.error}`,
        }
      }
    }

    return {
      reply: parsed.reply,
      model,
      site: applied.site,
      siteSaved: !liveDraft,
      siteNote: liveDraft
        ? `${applied.notes.join(' ')} This is in the open draft. Save the draft to keep it.`
        : `${applied.notes.join(' ')} Saved to the website draft. Publish from Storefront when it looks right.`,
    }
  })
