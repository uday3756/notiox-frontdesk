import { isMachinePayload, parseAssistantPayload } from '~/lib/assistant-reply'
import { env, envSoft } from '~/lib/env'

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

/** Free-tier Groq chat models (not classifiers / speech / TTS). */
export const GROQ_FREE_CHAT_MODELS = [
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
] as const

const GROQ_FALLBACK_AFTER_CONFIGURED = ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'] as const

export function aiConfigured() {
  return Boolean(env.aiApiKey())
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

function modelChain() {
  return buildModelChain()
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

function requestBodyForModel(
  model: string,
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; jsonObject?: boolean },
) {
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
  'The free AI models are busy right now. Please wait a minute and try again.'

/**
 * One chat completion through the OpenAI-compatible endpoint shared by Email,
 * Insights and the assistant. Falls through the free model chain on rate limits,
 * missing models and provider errors.
 */
export async function chatComplete(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; timeoutMs?: number; jsonObject?: boolean } = {},
): Promise<{ content: string; model: string }> {
  const apiKey = env.aiApiKey()
  if (!apiKey) throw new Error('No AI key configured on this deployment')
  const url = env.aiChatUrl()
  let lastError = 'AI provider failed'
  const chain = modelChain()
  for (const model of chain) {
    let jsonObject = Boolean(opts.jsonObject)
    let res: Response
    const send = () =>
      fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBodyForModel(model, messages, { ...opts, jsonObject })),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 25000),
      })
    try {
      res = await send()
    } catch (e) {
      lastError = e instanceof Error ? `${model}: ${e.message}` : `${model}: request failed`
      continue
    }
    if (!res.ok && jsonObject && res.status === 400) {
      const text = await res.text().catch(() => '')
      if (/response_format|json_object|json mode/i.test(text)) {
        jsonObject = false
        try {
          res = await send()
        } catch (e) {
          lastError = e instanceof Error ? `${model}: ${e.message}` : `${model}: request failed`
          continue
        }
      } else {
        lastError = `AI provider error (${res.status}) on ${model}: ${text}`
        if (modelUnavailableError(res.status, text)) continue
        throw new Error('The assistant could not get a reply. Try again shortly.')
      }
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      lastError = `AI provider error (${res.status}) on ${model}: ${text}`
      if (modelUnavailableError(res.status, text)) continue
      if (res.status === 401 || res.status === 403) {
        throw new Error('AI is not authorized on this deployment.')
      }
      throw new Error('The assistant could not get a reply. Try again shortly.')
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string | null; reasoning?: string | null } }[]
    }
    const content = extractAssistantText(json, Boolean(opts.jsonObject))
    if (content) return { content, model }
    lastError = `${model} returned an empty reply`
  }
  console.error('[chatComplete] all models failed:', lastError)
  throw new Error(BUSY_MESSAGE)
}

/** Parses the first JSON object out of a model reply. */
export function parseJsonReply<T>(content: string): T {
  const match = content.match(/\{[\s\S]*\}/)
  if (!match) throw new Error('AI did not return JSON')
  return JSON.parse(match[0]) as T
}