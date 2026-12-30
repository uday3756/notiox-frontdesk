import { isMachinePayload, parseAssistantPayload } from '~/lib/assistant-reply'
import { env, envSoft } from '~/lib/env'
import { chosenRoutes, envBase, isDeepSeek, type AiJob, type AiRoute } from '~/server/ai-settings'

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

/** Free-tier Groq chat models (not classifiers / speech / TTS). */
export const GROQ_FREE_CHAT_MODELS = [
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
] as const

const GROQ_FALLBACK_AFTER_CONFIGURED = ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'] as const

/** Every place to try for a job, best first: the chosen one, then the server's own AI_* settings. */
async function routesFor(job: AiJob): Promise<AiRoute[]> {
  const key = env.aiApiKey()
  const older = key ? buildModelChain().map((model) => ({ base: envBase(), key, model, think: 'off' as const })) : []
  return [...(await chosenRoutes(job)), ...older]
}

export async function aiConfigured() {
  return (await routesFor('quick')).length > 0
}

/** True when we should fall through Groq's free chat model list. */
export function isGroqChatProvider(chatUrl?: string, configuredModel?: string) {
  const url = chatUrl ?? env.aiChatUrl()
  if (/groq/i.test(url)) return true
  const model = configuredModel ?? env.aiModel()
  return GROQ_FREE_CHAT_MODELS.some((id) => id === model) || model.includes('gpt-oss') || model.startsWith('qwen/')
}

export function buildModelChain(opts: { configured?: string; fallbackCsv?: string; chatUrl?: string } = {}) {
  const configured = opts.configured ?? env.aiModel()
  const extra = (opts.fallbackCsv ?? envSoft('AI_FALLBACK_MODELS'))
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
  const ordered = [configured, ...extra]
  if (isGroqChatProvider(opts.chatUrl, configured)) {
    for (const m of GROQ_FALLBACK_AFTER_CONFIGURED) {
      if (m !== configured && !ordered.includes(m)) ordered.push(m)
    }
  }
  return [...new Set(ordered)]
}

/** Retrying with another model can help; a bad key or a bad request cannot. */
export function retryableHttpStatus(status: number) {
  return status === 404 || status === 408 || status === 413 || status === 429 || status >= 500
}

/** Provider said the model is gone or unusable — try the next free model. */
export function modelUnavailableError(status: number, body: string) {
  if (retryableHttpStatus(status)) return true
  if (status !== 400) return false
  const lower = body.toLowerCase()
  return (
    /decommission|no longer (supported|available)|does not exist|not found|invalid model|unknown model|model.*not exist|model has been|was removed/.test(
      lower,
    ) || /"code"\s*:\s*"model_not_found"/.test(lower)
  )
}

function requestBody(
  { base: at, model, think }: AiRoute,
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; jsonObject?: boolean },
) {
  if (isDeepSeek(at)) {
    // Thinking counts towards the same limit, so it gets room on top of the answer.
    const room = think === 'off' ? 0 : think === 'low' ? 6000 : 16000
    return {
      model,
      messages,
      max_tokens: (opts.maxTokens ?? 1200) + room,
      thinking: { type: think === 'off' ? 'disabled' : 'enabled' },
      ...(think === 'off' ? { temperature: opts.temperature ?? 0.5 } : { reasoning_effort: think }),
      ...(opts.jsonObject ? { response_format: { type: 'json_object' } } : {}),
    }
  }
  const base: Record<string, unknown> = {
    model,
    temperature: opts.temperature ?? 0.5,
    max_completion_tokens: opts.maxTokens ?? 1200,
    messages,
  }
  if (opts.jsonObject) base.response_format = { type: 'json_object' }
  if (model.includes('gpt-oss') && !model.includes('safeguard')) {
    base.reasoning_effort = 'low'
    // Keep reasoning available so a truncated JSON reply can be recovered.
    base.include_reasoning = Boolean(opts.jsonObject)
  }
  if (model.startsWith('qwen/')) {
    base.reasoning_effort = 'none'
  }
  return base
}

function jsonLooksComplete(text: string) {
  const parsed = parseAssistantPayload(text)
  return parsed.ok && !isMachinePayload(parsed.reply || '')
}

function extractAssistantText(
  json: {
    choices?: { message?: { content?: string | null; reasoning?: string | null } }[]
  },
  preferJson = false,
) {
  const msg = json.choices?.[0]?.message
  const content = msg?.content?.trim() || ''
  const reasoning = msg?.reasoning?.trim() || ''
  if (preferJson) {
    if (content && jsonLooksComplete(content)) return content
    if (reasoning && jsonLooksComplete(reasoning)) return reasoning
  }
  if (content) return content
  return reasoning
}

const BUSY_MESSAGE =
  'The AI is busy right now. Please wait a minute and try again.'

/**
 * One chat completion, shared by Email, Insights and the assistant. Tries each place in turn, so a
 * busy or broken choice falls through to the next one.
 */
export async function chatComplete(
  messages: ChatMessage[],
  opts: { job?: AiJob; temperature?: number; maxTokens?: number; timeoutMs?: number; jsonObject?: boolean } = {},
): Promise<{ content: string; model: string }> {
  const routes = await routesFor(opts.job ?? 'quick')
  if (!routes.length) throw new Error('No AI key configured on this deployment')
  let lastError = 'AI provider failed'
  let message = BUSY_MESSAGE
  for (const [i, route] of routes.entries()) {
    const { model } = route
    const failed = (reason: string, shown = BUSY_MESSAGE) => {
      lastError = `${model}: ${reason.slice(0, 500)}`
      message = shown
      if (i < routes.length - 1) console.warn('[chatComplete]', lastError)
    }
    const send = (jsonObject: boolean) =>
      fetch(`${route.base}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${route.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody(route, messages, { ...opts, jsonObject })),
        signal: AbortSignal.timeout((opts.timeoutMs ?? 25000) * (route.think === 'off' ? 1 : 2)),
      })
    try {
      let res = await send(Boolean(opts.jsonObject))
      let text = res.ok ? '' : await res.text().catch(() => '')
      if (res.status === 400 && opts.jsonObject && /response_format|json_object|json mode/i.test(text)) {
        res = await send(false)
        text = res.ok ? '' : await res.text().catch(() => '')
      }
      if (!res.ok) {
        failed(
          `error ${res.status} ${text}`,
          res.status === 401 || res.status === 403
            ? 'AI is not authorized on this deployment.'
            : res.status === 402
              ? 'The AI account has run out of credit. Add some, or choose another in the back office.'
              : modelUnavailableError(res.status, text)
                ? BUSY_MESSAGE
                : 'The assistant could not get a reply. Try again shortly.',
        )
        continue
      }
      let content = extractAssistantText(await res.json(), Boolean(opts.jsonObject))
      if (!content) {
        // A blank reply is a matter of chance, so the same question is worth one more try.
        res = await send(Boolean(opts.jsonObject))
        if (res.ok) content = extractAssistantText(await res.json(), Boolean(opts.jsonObject))
      }
      if (content) return { content, model }
      failed('empty reply')
    } catch (e) {
      failed(e instanceof Error ? e.message : 'request failed')
    }
  }
  console.error('[chatComplete] nothing answered:', lastError)
  throw new Error(message)
}

/** Parses the first JSON object out of a model reply. */
export function parseJsonReply<T>(content: string): T {
  const match = content.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('AI did not return JSON')
  return JSON.parse(match[0]) as T
}