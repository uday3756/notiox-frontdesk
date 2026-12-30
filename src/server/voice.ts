import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { ASSISTANT_OWNER_ONLY, canUseAssistant } from '~/lib/desk'
import { env, envSoft } from '~/lib/env'
import { resolveDeskFromToken } from '~/server/desk-scope'

/** The host refuses requests over about 4.5 MB. Ninety seconds of speech fits under this. */
const MAX_BASE64 = 4_000_000

type Heard = { text?: string; segments?: { text?: string; no_speech_prob?: number; avg_logprob?: number }[] }

/** Whisper makes words up for silence, and marks those parts as probably not speech. */
export function spokenWords(heard: Heard) {
  const parts = heard.segments?.filter((s) => !((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.7))
  return (parts ? parts.map((s) => s.text ?? '').join('') : heard.text ?? '').replace(/\s+/g, ' ').trim()
}

/** Turns a recording into text for the message box. The recording is not kept here. */
export const transcribeVoice = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      accessToken: z.string().min(10).optional(),
      /** A WAV file as base64. */
      data: z.string().min(1).max(MAX_BASE64),
    }),
  )
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const desk = await resolveDeskFromToken(data.accessToken)
    if (!canUseAssistant(desk.role)) throw new Error(ASSISTANT_OWNER_ONLY)
    const apiKey = env.aiApiKey()
    if (!apiKey) throw new Error('Voice needs the AI key. You can type for now.')

    const url = env.aiChatUrl().replace(/\/chat\/completions$/, '/audio/transcriptions')
    const model = envSoft('AI_VOICE_MODEL', /groq/i.test(url) ? 'whisper-large-v3-turbo' : 'whisper-1')
    const form = new FormData()
    form.set('file', new Blob([Buffer.from(data.data, 'base64')], { type: 'audio/wav' }), 'voice.wav')
    form.set('model', model)
    form.set('temperature', '0')
    form.set('response_format', /whisper/i.test(model) ? 'verbose_json' : 'json')

    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(30000),
      })
    } catch {
      throw new Error('That took too long. Try again, or type it.')
    }
    if (!res.ok) {
      console.error('[transcribeVoice]', res.status, (await res.text().catch(() => '')).slice(0, 300))
      throw new Error(
        res.status === 429 || res.status >= 500
          ? 'Voice is busy right now. Try again in a minute, or type it.'
          : 'Voice is not switched on for this AI account. You can type for now.',
      )
    }
    return { text: spokenWords((await res.json()) as Heard).slice(0, 4000) }
  })
