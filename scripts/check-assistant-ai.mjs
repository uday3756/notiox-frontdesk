/**
 * Deterministic checks for Groq model fallback and assistant chat context windows.
 * Run: node scripts/check-assistant-ai.mjs
 */
import assert from 'node:assert/strict'
import {
  buildChatContextWindow,
  messageChars,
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
  assert.ok(messageChars(win.messages) <= 10_000)
})

console.log('All assistant AI checks passed.')