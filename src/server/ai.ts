import { env, envSoft } from '~/lib/env'

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

/** Free-tier Groq models, tried in order after the configured `AI_MODEL`. */
const GROQ_FREE_MODELS = ['openai/gpt-oss-20b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b']

export function aiConfigured() {
  return Boolean(env.aiApiKey())
}

function modelChain() {
  const configured = env.aiModel()
  const extra = envSoft('AI_FALLBACK_MODELS')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
  const groq = /api\.groq\.com/i.test(env.aiChatUrl()) ? GROQ_FREE_MODELS : []
  return [...new Set([configured, ...extra, ...groq])]
}

/** Retrying with another model can help; a bad key or a bad request cannot. */
function retryable(status: number) {
  return status === 404 || status === 408 || status === 413 || status === 429 || status >= 500
}

/**
 * One chat completion through the OpenAI-compatible endpoint shared by AI Studio,
 * Insights and the assistant. Falls through the free model chain on rate limits,
 * missing models and provider errors.
 */
export async function chatComplete(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {},
): Promise<{ content: string; model: string }> {
  const apiKey = env.aiApiKey()
  if (!apiKey) throw new Error('No AI key configured on this deployment')
  const url = env.aiChatUrl()
  let lastError = 'AI provider failed'
  for (const model of modelChain()) {
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: opts.temperature ?? 0.5,
          max_completion_tokens: opts.maxTokens ?? 1200,
          ...(model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
          messages,
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 25000),
      })
    } catch (e) {
      lastError = e instanceof Error ? `${model}: ${e.message}` : `${model}: request failed`
      continue
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      lastError = `AI provider error (${res.status}) on ${model}: ${text.slice(0, 160)}`
      if (retryable(res.status)) continue
      throw new Error(lastError)
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] }
    const content = json.choices?.[0]?.message?.content?.trim() || ''
    if (content) return { content, model }
    lastError = `${model} returned an empty reply`
  }
  throw new Error(lastError)
}

/** Parses the first JSON object out of a model reply. */
export function parseJsonReply<T>(content: string): T {
  const match = content.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('AI did not return JSON')
  return JSON.parse(match[0]) as T
}
