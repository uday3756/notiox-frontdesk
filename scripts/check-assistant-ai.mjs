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

console.log('All assistant AI checks passed.')