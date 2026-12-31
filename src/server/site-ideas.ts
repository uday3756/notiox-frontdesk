import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { ASSISTANT_OWNER_ONLY, canUseAssistant } from '~/lib/desk'
import { sanitizeSiteConfig } from '~/lib/site-config'
import { readChoices, readSection, rewritePrompt, sectionPrompt } from '~/lib/site-ideas'
import { chatComplete, parseJsonReply, type ChatMessage } from '~/server/ai'
import { requireFeature, resolveDeskFromToken } from '~/server/desk-scope'
import { loadWorkspace } from '~/server/fd-store'

const token = z.string().min(10).optional()

/** The signed-in owner, and what their practice is about. */
async function owner(accessToken: string | undefined) {
  if (!accessToken) throw new Error('Sign in required')
  const desk = await resolveDeskFromToken(accessToken)
  if (!canUseAssistant(desk.role)) throw new Error(ASSISTANT_OWNER_ONLY)
  requireFeature(desk, 'storefront')
  const { blob } = await loadWorkspace(desk.db, desk.doctor.id, desk.doctor.notes)
  const name = desk.owner.brand_name || desk.owner.full_name || desk.doctor.full_name || 'My practice'
  const offers = (blob.offerings || []).slice(0, 12).map((o) => o.title).join(', ')
  return {
    name,
    email: desk.doctor.email || '',
    about: [name, desk.doctor.specialty, blob.bio, offers && `Offers: ${offers}`].filter(Boolean).join('. ').slice(0, 900),
  }
}

async function reply(messages: ChatMessage[], temperature: number, maxTokens: number): Promise<unknown> {
  const { content } = await chatComplete(messages, { job: 'quick', temperature, maxTokens, jsonObject: true })
  try {
    return parseJsonReply(content)
  } catch {
    throw new Error('That did not work. Try again.')
  }
}

/** Other words for one text on the website. Nothing is saved. */
export const rewriteSiteText = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      accessToken: token,
      text: z.string().max(4000),
      field: z.string().min(1).max(60),
      section: z.string().max(80),
      around: z.string().max(1200),
    }),
  )
  .handler(async ({ data }) => {
    const me = await owner(data.accessToken)
    const raw = await reply(
      [
        { role: 'system', content: rewritePrompt(me.about, data) },
        { role: 'user', content: data.text.trim() || '(no text yet)' },
      ],
      0.8,
      900,
    )
    const choices = readChoices(raw, data.text)
    if (!choices.length) throw new Error('I could not find other words. Try again.')
    return { choices }
  })

/** One section from a sentence, for the owner to keep or not. Nothing is saved. */
export const makeSiteSection = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      accessToken: token,
      words: z.string().trim().min(1).max(600),
      site: z.unknown(),
      page: z.string().max(80),
      /** The one they did not want. */
      not: z.unknown().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const me = await owner(data.accessToken)
    const site = sanitizeSiteConfig(data.site, { ownerSlug: 'site', businessName: me.name, contactEmail: me.email })
    const raw = await reply(
      [
        { role: 'system', content: sectionPrompt(me.about, site, data.page, (data.not as never) ?? null) },
        { role: 'user', content: data.words },
      ],
      data.not ? 0.9 : 0.5,
      1400,
    )
    const made = readSection(raw, data.words, site)
    return made ? { found: true as const, ...made } : { found: false as const }
  })
