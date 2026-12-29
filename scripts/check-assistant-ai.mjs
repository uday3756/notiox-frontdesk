/**
 * Deterministic checks for Groq model fallback and assistant chat context windows.
 * Run: node scripts/check-assistant-ai.mjs
 */
import assert from 'node:assert/strict'
import {
  ASSISTANT_CHAT_WIRE_MAX,
  buildAssistantChatWire,
  buildChatContextWindow,
  messageChars,
  packChatForTransport,
  summarizeOlderChatTurns,
} from '../src/lib/assistant-context-window.ts'
import {
  assistantBubbleText,
  completeSiteEdits,
  isMachinePayload,
  knownSectionType,
  parseAssistantPayload,
  sectionAddsFromRequest,
} from '../src/lib/assistant-reply.ts'
import { applySiteAssistantEdits } from '../src/lib/site-assistant.ts'
import { defaultSection, defaultSiteConfig, sanitizeSiteConfig } from '../src/lib/site-config.ts'
import { readFileSync } from 'node:fs'
import { ASSISTANT_OWNER_ONLY, canUseAssistant } from '../src/lib/desk.ts'
import {
  buildModelChain,
  isGroqChatProvider,
  modelUnavailableError,
  retryableHttpStatus,
} from '../src/server/ai.ts'

function check(name, fn) {
  try {
    fn()
    console.log(`ok ${name}`)
  } catch (e) {
    console.error(`fail ${name}`)
    throw e
  }
}

check('assistant is owner admin only', () => {
  assert.equal(canUseAssistant('owner'), true)
  assert.equal(canUseAssistant('staff'), false)
  assert.equal(canUseAssistant(null), false)
  assert.match(ASSISTANT_OWNER_ONLY, /owner admin login/)
})

check('staff assistant API is refused before practice data', () => {
  const src = readFileSync(new URL('../src/server/insights.ts', import.meta.url), 'utf8')
  const handler = src.slice(src.indexOf('export const askAssistant'))
  const refuseAt = handler.indexOf('if (!canUseAssistant(desk.role)) throw new Error(ASSISTANT_OWNER_ONLY)')
  const loadAt = handler.indexOf('loadWorkspace')
  assert.ok(refuseAt >= 0, 'askAssistant must refuse non-owner roles')
  assert.ok(loadAt > refuseAt, 'staff refusal must happen before practice data is loaded')
  assert.doesNotMatch(handler, /desk\.role === 'staff'/)
})

check('retryable statuses', () => {
  assert.equal(retryableHttpStatus(429), true)
  assert.equal(retryableHttpStatus(400), false)
  assert.equal(retryableHttpStatus(503), true)
})

check('model unavailable body', () => {
  assert.equal(modelUnavailableError(400, '{"error":"model has been decommissioned"}'), true)
  assert.equal(modelUnavailableError(400, '{"code":"model_not_found"}'), true)
  assert.equal(modelUnavailableError(400, 'bad prompt'), false)
})

check('groq provider detection without groq host', () => {
  assert.equal(isGroqChatProvider('https://edge.vendor.example/v1/chat/completions', 'openai/gpt-oss-120b'), true)
  assert.equal(isGroqChatProvider('https://api.openai.com/v1/chat/completions', 'gpt-4o-mini'), false)
})

check('model chain order', () => {
  const chain = buildModelChain({
    configured: 'openai/gpt-oss-120b',
    fallbackCsv: '',
    chatUrl: 'https://edge.vendor.example/v1/chat/completions',
  })
  assert.deepEqual(chain, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'])
})

check('context window keeps latest user message', () => {
  const turns = [
    { role: 'user', content: 'Add a Services page' },
    { role: 'assistant', content: 'Added the page “Services”.' },
    { role: 'user', content: 'Now make the hero blue' },
  ]
  const win = buildChatContextWindow(turns, 500)
  const last = win.messages[win.messages.length - 1]
  assert.equal(last.role, 'user')
  assert.match(last.content, /hero blue/)
})

check('older turns summarized', () => {
  const long = 'x'.repeat(400)
  const turns = Array.from({ length: 8 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `${long} turn ${i}`,
  }))
  turns[0].content = 'Create a page “Workshops” on my site'
  const win = buildChatContextWindow(turns, 900)
  assert.ok(win.summaryIncluded || win.summarizedTurnCount > 0)
  const summary = summarizeOlderChatTurns(turns.slice(0, 2))
  assert.match(summary, /Workshops|Earlier messages/)
})

check('message char budget helper', () => {
  const turns = [{ role: 'user', content: 'hi' }]
  const win = buildChatContextWindow(turns, 10_000)
  assert.ok(messageChars(win.messages) + (win.leadingSummary?.length ?? 0) <= 10_000)
})

check('summary is not injected as a user turn', () => {
  const turns = [
    { role: 'user', content: 'Add a Services page' },
    { role: 'assistant', content: 'Added the page “Services”.' },
    { role: 'user', content: 'Now make the hero blue' },
  ]
  const win = buildChatContextWindow(turns, 120)
  assert.ok(!win.messages.some((m) => m.role === 'user' && m.content.includes('Earlier messages in this chat')))
  if (win.leadingSummary) assert.match(win.leadingSummary, /Earlier messages/)
})

check('41-turn chat packs for transport and keeps Workshops context', () => {
  const turns = []
  for (let i = 0; i < 20; i++) {
    turns.push({
      role: 'user',
      content: i === 0 ? 'Create a page “Workshops” on my site' : `user ask ${i}`,
    })
    turns.push({ role: 'assistant', content: i === 0 ? 'Added the page “Workshops”.' : `reply ${i}` })
  }
  turns.push({ role: 'user', content: 'Update the Workshops hero text' })
  assert.equal(turns.length, 41)

  const packed = packChatForTransport(turns)
  assert.ok(packed.messages.length <= ASSISTANT_CHAT_WIRE_MAX)
  assert.equal(packed.messages.at(-1)?.role, 'user')
  assert.match(packed.messages.at(-1)?.content || '', /Workshops hero/)
  assert.ok(packed.priorContext)
  assert.match(packed.priorContext, /Workshops/)

  const { modelMessages } = buildAssistantChatWire(turns, 14_000)
  const last = modelMessages.at(-1)
  assert.equal(last?.role, 'user')
  assert.match(last?.content || '', /Workshops hero/)
  const earlier = modelMessages.find((m) => m.role === 'system')
  assert.ok(earlier)
  assert.match(earlier.content, /Workshops/)
})

const siteOpts = {
  ownerSlug: 'focusspark-demo',
  businessName: 'FocusSpark ADHD Coaching (Demo)',
  contactEmail: 'demo@example.com',
}

function workshopsSite() {
  const added = applySiteAssistantEdits(defaultSiteConfig(siteOpts), { addPages: [{ title: 'Workshops' }] }, siteOpts)
  return added.site
}

check('new Workshops page starts empty and accepts hero plus contact', () => {
  const site = workshopsSite()
  const workshops = site.pages.find((page) => page.slug === 'workshops')
  assert.equal(workshops?.sections.length, 0)
  const result = applySiteAssistantEdits(
    site,
    {
      addSections: [
        { page: 'Workshops', type: 'hero' },
        { page: 'Workshops page', type: 'Contact' },
      ],
    },
    siteOpts,
  )
  const next = result.site.pages.find((page) => page.slug === 'workshops')
  assert.deepEqual(
    next?.sections.map((section) => section.type),
    ['hero', 'contact'],
  )
})

check('sections edits on an empty page create the missing sections', () => {
  const result = applySiteAssistantEdits(
    workshopsSite(),
    {
      sections: [
        { page: 'workshops', type: 'hero', title: 'Saturday workshops' },
        { pageTitle: 'Workshops', type: 'contact' },
      ],
    },
    siteOpts,
  )
  const next = result.site.pages.find((page) => page.slug === 'workshops')
  assert.deepEqual(
    next?.sections.map((section) => section.type),
    ['hero', 'contact'],
  )
  assert.equal(next?.sections[0] && 'title' in next.sections[0] ? next.sections[0].title : '', 'Saturday workshops')
})

check('owner request fills hero and contact when the model omits addSections', () => {
  const site = workshopsSite()
  const request = 'Add a hero and a contact section to that new Workshops page'
  assert.deepEqual(sectionAddsFromRequest(request, site.pages), [
    { page: 'Workshops', type: 'hero' },
    { page: 'Workshops', type: 'contact' },
  ])
  const edits = completeSiteEdits({ addSections: [], sections: [] }, request, site.pages)
  const result = applySiteAssistantEdits(site, edits, siteOpts)
  const next = result.site.pages.find((page) => page.slug === 'workshops')
  assert.deepEqual(
    next?.sections.map((section) => section.type),
    ['hero', 'contact'],
  )
})

check('top-level edit JSON is applied and not shown as the chat reply', () => {
  const raw = JSON.stringify({
    addPages: [],
    updatePages: [],
    removePages: [],
    addSections: [
      { page: 'Workshops', type: 'hero' },
      { page: 'Workshops', type: 'contact' },
    ],
    removeSections: [],
    sections: [],
  })
  const parsed = parseAssistantPayload(raw)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.reply, '')
  assert.equal(isMachinePayload(raw), true)
  const bubble = assistantBubbleText(raw, 'Added a hero section to Workshops. Added a contact section to Workshops.')
  assert.equal(isMachinePayload(bubble), false)
  assert.match(bubble, /Added a hero section to Workshops/)
  const result = applySiteAssistantEdits(workshopsSite(), parsed.edits, siteOpts)
  const next = result.site.pages.find((page) => page.slug === 'workshops')
  assert.deepEqual(
    next?.sections.map((section) => section.type),
    ['hero', 'contact'],
  )
})

check('truncated site-edit JSON is not shown in chat', () => {
  const truncated =
    '[], "djAssistPages": [], "addSections": [], "removeSections": [], "addPages": [], "removePages": [], "updatePages": []'
  const parsed = parseAssistantPayload(truncated)
  assert.equal(parsed.reply, '')
  const bubble = assistantBubbleText(truncated)
  assert.equal(isMachinePayload(bubble), false)
  assert.doesNotMatch(bubble, /addSections|djAssistPages/)
})

check('envelope JSON still yields a plain reply', () => {
  const parsed = parseAssistantPayload(
    '{"reply":"Added a hero and a contact section to Workshops.","edits":{"addSections":[{"page":"Workshops","type":"hero"}]},"createOffering":null}',
  )
  assert.equal(parsed.reply, 'Added a hero and a contact section to Workshops.')
  assert.ok(parsed.edits)
})

check('imageCode defaults and sanitize round-trip keep the pasted code as text', () => {
  const defaults = defaultSection('imageCode', 'image-code-1')
  assert.equal(defaults.type, 'imageCode')
  assert.equal(defaults.heading, 'Share this code')
  assert.equal(defaults.code, '')
  assert.equal(defaults.copyLabel, 'Copy code')

  const pasted = '  <script>alert(1)</script>\nSAVE20  '
  const htmlHeading = `${'H'.repeat(130)}`
  const longCode = `${'x'.repeat(4010)}`
  const site = defaultSiteConfig(siteOpts)
  site.pages[0].sections.push({
    id: 'image-code-keep',
    type: 'imageCode',
    heading: htmlHeading,
    code: pasted,
    copyLabel: '   ',
    media: { type: 'image', url: 'https://cdn.example.com/share.png', alt: 'Share card' },
  })
  site.pages[0].sections.push({
    id: 'image-code-long',
    type: 'imageCode',
    heading: 'Share this code',
    code: longCode,
    copyLabel: `${'Copy '.repeat(12)}`,
  })
  site.pages[0].sections.push({
    id: 'hero-keep',
    type: 'hero',
    title: 'Keep this hero',
  })

  const clean = sanitizeSiteConfig(site, siteOpts)
  const kept = clean.pages[0].sections.find((section) => section.id === 'image-code-keep')
  const long = clean.pages[0].sections.find((section) => section.id === 'image-code-long')
  const hero = clean.pages[0].sections.find((section) => section.id === 'hero-keep')

  assert.equal(kept?.type, 'imageCode')
  assert.equal(kept && 'code' in kept ? kept.code : '', '<script>alert(1)</script>\nSAVE20')
  assert.equal(kept && 'heading' in kept ? kept.heading : '', 'H'.repeat(120))
  assert.equal(kept && 'copyLabel' in kept ? kept.copyLabel : '', 'Copy code')
  assert.deepEqual(kept?.media, {
    type: 'image',
    url: 'https://cdn.example.com/share.png',
    alt: 'Share card',
  })
  assert.equal(long?.type, 'imageCode')
  assert.equal(long && 'code' in long ? long.code.length : 0, 4000)
  assert.equal(long && 'copyLabel' in long ? long.copyLabel?.length : 0, 40)
  assert.equal(hero?.type, 'hero')
  assert.equal(hero && 'title' in hero ? hero.title : '', 'Keep this hero')

  const again = sanitizeSiteConfig(clean, siteOpts)
  const roundTrip = again.pages[0].sections.find((section) => section.id === 'image-code-keep')
  assert.equal(roundTrip?.type, 'imageCode')
  assert.equal(roundTrip && 'code' in roundTrip ? roundTrip.code : '', '<script>alert(1)</script>\nSAVE20')
})

check('assistant can add imageCode and request parsing recognizes the label', () => {
  assert.equal(knownSectionType('imageCode'), 'imageCode')
  assert.equal(knownSectionType('Image + code'), 'imageCode')
  const site = workshopsSite()
  assert.deepEqual(sectionAddsFromRequest('Add an image + code section to the Workshops page', site.pages), [
    { page: 'Workshops', type: 'imageCode' },
  ])
  const result = applySiteAssistantEdits(
    site,
    {
      addSections: [
        {
          page: 'Workshops',
          type: 'imageCode',
          heading: 'Share this code',
          code: 'FOCUS-10',
          copyLabel: 'Copy code',
        },
      ],
    },
    siteOpts,
  )
  const next = result.site.pages.find((page) => page.slug === 'workshops')
  assert.equal(next?.sections[0]?.type, 'imageCode')
  assert.equal(next?.sections[0] && 'code' in next.sections[0] ? next.sections[0].code : '', 'FOCUS-10')
})

console.log('All assistant AI checks passed.')