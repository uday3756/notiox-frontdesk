import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { DATASET_CHAR_LIMIT, practiceDataset } from '~/lib/assistant-context'
import {
  ASSISTANT_REQUEST_CHAR_BUDGET,
  ASSISTANT_CHAT_WIRE_MAX,
  buildChatContextWindow,
  chatTurnBudget,
  combineEarlierSummaries,
  earlierChatSystemMessage,
  messageChars,
} from '~/lib/assistant-context-window'
import { normalizeAudience } from '~/lib/audience'
import { hasSupabase } from '~/lib/env'
import {
  completeSiteEdits,
  isMachinePayload,
  ownerFacingReply,
  parseAssistantPayload,
  sectionAddsFromRequest,
} from '~/lib/assistant-reply'
import { applySiteAssistantEdits, siteAssistantSummary } from '~/lib/site-assistant'
import type { SiteConfig } from '~/lib/site-config'
import { audienceLabels } from '~/lib/audience'
import { aiConfigured, chatComplete } from '~/server/ai'
import type { InsightsCatalog, InsightsClient } from '~/lib/insights-stats'
import { resolveDeskFromToken } from '~/server/desk-scope'
import { loadWorkspace } from '~/server/fd-store'
import { writeOwnerOffering } from '~/server/offering-write'
import { loadAssistantSite, saveAssistantDraft } from '~/server/assistant-site'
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

const ASSISTANT_PROMPT = `You are the AI assistant inside Front Desk. You serve only the signed-in business named in the business brief. Use that business's own name, people, offerings and website. Do not invent another practice, sample names, or facts that are not in the brief or the practice data.
Help with anything they ask: writing messages, emails and social posts, planning offerings and plans, pricing ideas, session plans, coaching tips, or explaining their numbers.
You receive that business's live practice data: their people by name, offerings, plans, tasks and who still owes them, upcoming calendar and referral codes. Answer questions about specific people, offerings, tasks or dates directly from it.
Only state facts, names, numbers and dates that appear in the data. If something is not there (for example emails, payments or private notes), say so plainly instead of guessing. When drafting a message for a named person, use their name and the work or sessions the data shows for them.
When asked who is overdue, use only the OVERDUE section. Do not add people whose work is merely due later. An offering has no plan only when its plans column says "no plan attached".
Reply in plain text. Keep it short and easy to scan: short paragraphs, or lines starting with "- " for lists. No markdown headings, tables or bold.`

const SITE_EDIT_PROMPT = `You can also change this owner's website draft, and create an offering for this same business, when they ask. Reply with one compact JSON object only, no markdown:
{"reply":"plain text for the owner","edits":null,"createOffering":null}
or, when they asked for a website change or a new offering:
{"reply":"what you changed","edits":{...} or null,"createOffering":{...} or null}
The reply field must be a short plain sentence. Never put the website draft, empty arrays, or the edit schema in reply.
Allowed edit keys only:
paletteId (warm-paper, calm-clinic, soft-sage, deep-ink), themeId, colors (background, surface, text, muted, primary, primaryText, accent, border as #hex), headingFont, bodyFont, radius, faviconUrl, logoUrl, shareImageUrl, tagline, popup {enabled, title, description, trigger, delaySeconds}, addPages [{title}], updatePages [{page, title, showInNav}], removePages [{page}], addSections [{page, type, title, heading, subtitle, body}], removeSections [{page, sectionId, type}], sections [{page, sectionId, type, title, heading, subtitle, subheading, body, description, textColor, backgroundColor, align, fontFamily, headingSize, height}].
Page and section CRUD: if they ask what pages or sections exist, answer from the website draft and leave edits null. To change a page or section, use the slug or title and the section id from the draft. Do not delete the last page.
A newly added page starts with no sections. To put content on it, use addSections with that page title or slug. Do not use sections unless that section already exists on the page.
Example: add a hero and a contact section to Workshops → {"reply":"Added a hero and a contact section to Workshops.","edits":{"addSections":[{"page":"Workshops","type":"hero"},{"page":"Workshops","type":"contact"}]},"createOffering":null}
Section types: hero, offerings, category, timeline, cta, columns, imageText, contact. Hero height is sm, md, lg or full. Heading size is xs, sm, md, lg, xl or 2xl.
createOffering keys: title, description, kind (class, session, meeting, program, other), isOneToOne, mode (onsite or online), place, onlineUrl. Use this business's existing offerings as the guide for kind, place and wording. Do not invent an online URL. If mode is online and no URL was given, leave createOffering null and ask for the URL.
Use section ids from the website summary. Colours must be #hex. Do not publish. Say what you changed. If the request is not a website or offering change, edits and createOffering must be null. If a website change is not in the allowed keys, say so and leave edits null. If they ask to publish, refuse and tell them to publish from Storefront.
Keep the JSON small. Omit unused keys and empty arrays.`

const chatInput = tokenInput.extend({
  timeZone: z.string().max(64).optional(),
  allowSiteEdits: z.boolean().optional(),
  site: z.unknown().optional(),
  priorContext: z.string().max(2000).optional(),
  chatTurnCount: z.number().int().min(1).max(200).optional(),
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4000) }))
    .min(1)
    .max(ASSISTANT_CHAT_WIRE_MAX),
})

function plainReply(content: string) {
  return content.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').trim()
}

function usableOwnerReply(reply: string, notes: string[] = []) {
  const clean = reply.trim()
  if (clean && !isMachinePayload(clean)) return clean
  if (notes.length) return 'Updated the website draft.'
  return ownerFacingReply('')
}

function businessBrief(input: {
  businessName: string
  ownerName: string | null
  specialty: string | null
  timezone: string | null
  audience: string
  role: string
}) {
  return [
    `Business name: ${input.businessName}`,
    `Signed-in person: ${input.ownerName || 'the owner'}`,
    `Role on this desk: ${input.role}`,
    `Specialty: ${input.specialty || 'not set'}`,
    `Timezone: ${input.timezone || 'not set'}`,
    `People are called: ${input.audience}`,
    'Serve this business only. Use these facts, not a sample practice.',
  ].join('\n')
}

function offeringRequest(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  if (!title) return null
  const kind = value.kind
  const mode = value.mode === 'online' || value.mode === 'onsite' ? value.mode : undefined
  return {
    title: title.slice(0, 120),
    description: typeof value.description === 'string' ? value.description.trim().slice(0, 2000) : undefined,
    kind:
      kind === 'class' || kind === 'session' || kind === 'meeting' || kind === 'program' || kind === 'other'
        ? kind
        : undefined,
    isOneToOne: typeof value.isOneToOne === 'boolean' ? value.isOneToOne : undefined,
    mode,
    place: typeof value.place === 'string' ? value.place.trim().slice(0, 200) : undefined,
    onlineUrl: typeof value.onlineUrl === 'string' ? value.onlineUrl.trim().slice(0, 500) : undefined,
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
    const practiceData = {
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
    }

    const canEditSite = desk.role === 'owner' && data.allowSiteEdits === true
    const people = audienceLabels(blob.audience)
    const businessName =
      desk.doctor.clinic_organization?.trim() ||
      desk.doctor.full_name?.trim() ||
      desk.owner.brand_name ||
      'this business'
    const brief = businessBrief({
      businessName,
      ownerName: desk.role === 'owner' ? desk.owner.full_name || desk.doctor.full_name : desk.actorName,
      specialty: desk.role === 'owner' ? desk.doctor.specialty : null,
      timezone: desk.doctor.timezone,
      audience: people.plural,
      role: desk.role,
    })

    let site: SiteConfig | null = null
    let slug = ''
    let siteEmail = desk.doctor.email || ''
    if (canEditSite) {
      const loaded = await loadAssistantSite(desk.doctor, blob, data.site)
      slug = loaded.slug
      site = loaded.site
      siteEmail = loaded.email
    }

    const buildSystem = (dataset: string) => [
      { role: 'system' as const, content: ASSISTANT_PROMPT },
      { role: 'system' as const, content: `Business brief:\n${brief}` },
      { role: 'system' as const, content: `Practice data:\n${dataset}` },
      ...(canEditSite
        ? [
            { role: 'system' as const, content: SITE_EDIT_PROMPT },
            {
              role: 'system' as const,
              content: site
                ? `Website draft for ${businessName}:\n${siteAssistantSummary(site)}`
                : `No website draft is loaded for ${businessName}.`,
            },
          ]
        : [
            {
              role: 'system' as const,
              content:
                desk.role === 'staff'
                  ? 'You are helping Front Desk staff for this business. Do not change the website. Do not create offerings. Do not discuss owner settings. If they ask for either, refuse.'
                  : 'Do not change the website in this reply.',
            },
          ]),
    ]

    let datasetLimit = DATASET_CHAR_LIMIT
    let dataset = practiceDataset(practiceData, { timeZone: data.timeZone, charLimit: datasetLimit })
    let systemMessages = buildSystem(dataset)
    let systemChars = messageChars(systemMessages)
    while (systemChars > ASSISTANT_REQUEST_CHAR_BUDGET - 2_000 && datasetLimit > 4_000) {
      datasetLimit = Math.floor(datasetLimit * 0.75)
      dataset = practiceDataset(practiceData, { timeZone: data.timeZone, charLimit: datasetLimit })
      systemMessages = buildSystem(dataset)
      systemChars = messageChars(systemMessages)
    }

    const wirePrior = data.priorContext?.trim() || ''
    const contextWindow = buildChatContextWindow(
      data.messages,
      chatTurnBudget(ASSISTANT_REQUEST_CHAR_BUDGET, systemChars + wirePrior.length),
    )
    const wireDropped = data.chatTurnCount
      ? Math.max(0, data.chatTurnCount - data.messages.length)
      : 0
    const earlierSummary = combineEarlierSummaries(wirePrior, contextWindow.leadingSummary)
    const contextMeta = {
      inWindow: Math.max(
        0,
        (data.chatTurnCount ?? contextWindow.totalTurnCount) - wireDropped - contextWindow.summarizedTurnCount,
      ),
      summarized: wireDropped + contextWindow.summarizedTurnCount,
      total: data.chatTurnCount ?? contextWindow.totalTurnCount,
      summaryIncluded: Boolean(earlierSummary),
    }
    const withContext = <T extends Record<string, unknown>>(body: T) => ({ ...body, context: contextMeta })

    const messages = [
      ...systemMessages,
      ...(earlierSummary
        ? [{ role: 'system' as const, content: earlierChatSystemMessage(earlierSummary) }]
        : []),
      ...contextWindow.messages,
    ]

    const lastAsk = data.messages[data.messages.length - 1]?.content || ''
    const asksToPublish = /\bpublish\b/i.test(lastAsk)

    const completionOpts = {
      temperature: 0.4,
      maxTokens: canEditSite ? 4096 : 1200,
      timeoutMs: 30000,
      jsonObject: canEditSite,
    }
    let { content, model } = await chatComplete(messages, completionOpts)

    if (!canEditSite) {
      const reply = plainReply(content)
      const staffAskedToChange =
        /\b(change|edit|update|add|create|publish|make|remove)\b/i.test(lastAsk) &&
        /\b(website|storefront|offering|page|section|site)\b/i.test(lastAsk)
      if (desk.role === 'staff' && staffAskedToChange) {
        return withContext({
          reply: `${reply}\n\nWebsite changes and new offerings are for the owner. I did not change the draft or the live site.`,
          model,
        })
      }
      return withContext({ reply, model })
    }

    if (asksToPublish) {
      const parsed = parseAssistantPayload(content)
      return withContext({
        reply: `${usableOwnerReply(parsed.reply)}\n\nI did not publish. The live site stays as it is until you publish from Storefront.`,
        model,
      })
    }

    let parsed = parseAssistantPayload(content)
    const requestedAdds = site ? sectionAddsFromRequest(lastAsk, site.pages) : []
    if (!parsed.reply || (requestedAdds.length > 0 && !parsed.edits)) {
      const repaired = await chatComplete(
        [
          ...messages,
          {
            role: 'system',
            content:
              'The previous reply was not usable. Return one compact JSON object with a plain reply sentence. If the owner asked to add sections to a page, put those adds in edits.addSections with the page title and section type. Do not repeat the website draft.',
          },
        ],
        completionOpts,
      )
      const next = parseAssistantPayload(repaired.content)
      if (next.ok && (next.reply || next.edits || next.createOffering)) {
        parsed = next
        model = repaired.model
      }
    }
    const notes: string[] = []
    let nextSite = site
    const offering = offeringRequest(parsed.createOffering)
    let createdOffering: { id: string; title: string } | undefined
    if (offering) {
      if (offering.mode === 'online' && !offering.onlineUrl) {
        notes.push('I need the online link before I can create that offering.')
      } else {
        const place =
          offering.place ||
          (blob.offerings || []).find((item) => item.mode === 'onsite' && item.place)?.place ||
          undefined
        try {
          const created = await writeOwnerOffering(data.accessToken, {
            title: offering.title,
            description: offering.description,
            kind: offering.kind,
            isOneToOne: offering.isOneToOne,
            mode: offering.mode,
            place,
            onlineUrl: offering.onlineUrl,
          })
          createdOffering = { id: created.offering.id, title: created.offering.title }
          notes.push(`Created the offering “${created.offering.title}” for ${businessName}.`)
        } catch (error) {
          notes.push(error instanceof Error ? error.message : 'The offering was not created.')
        }
      }
    }

    const edits = site ? completeSiteEdits(parsed.edits, lastAsk, site.pages) : parsed.edits
    if (edits && site && slug) {
      const applied = applySiteAssistantEdits(
        site,
        edits,
        siteOptions(slug, businessName, siteEmail, desk.doctor.timezone || undefined),
      )
      if (applied.notes.length) {
        nextSite = applied.site
        const liveDraft = Boolean(data.site)
        if (!liveDraft) {
          const written = await saveAssistantDraft(desk.doctor.id, slug, applied.site)
          if (!written.ok) {
            notes.push(`I prepared the website change, but the draft was not saved: ${written.error}`)
          } else {
            notes.push(`${applied.notes.join(' ')} Saved to the website draft. Publish from Storefront when it looks right.`)
          }
        } else {
          notes.push(`${applied.notes.join(' ')} This is in the open draft. Save the draft to keep it.`)
        }
      }
    }

    if (!notes.length) {
      return withContext({ reply: usableOwnerReply(parsed.reply), model })
    }

    const liveDraft = Boolean(data.site)
    return withContext({
      reply: usableOwnerReply(parsed.reply, notes),
      model,
      site: nextSite && edits ? nextSite : undefined,
      siteSaved: Boolean(edits) && !liveDraft,
      siteNote: notes.join(' '),
      createdOffering,
    })
  })
