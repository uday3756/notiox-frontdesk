import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startFrontDesk } from './helpers/front-desk'

vi.mock('@tanstack/react-start', () => import('./helpers/server-functions'))
const { chatComplete, aiConfigured } = await import('~/server/ai')
const { forgetSavedAi, needsThinking } = await import('~/server/ai-settings')
const { transcribeVoice } = await import('~/server/voice')

type Call = { url: string; key: string; body: any }
let desk: Awaited<ReturnType<typeof startFrontDesk>>
let calls: Call[]
let answer: (call: Call) => Response
const says = (content: string) => Response.json({ choices: [{ message: { content } }] })

beforeAll(async () => void (desk = await startFrontDesk()))
afterAll(() => desk.stop())
beforeEach(async () => {
  desk.useSettings()
  for (const name of ['AI_API_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY']) vi.stubEnv(name, '')
  for (const kind of ['error', 'warn'] as const) vi.spyOn(console, kind).mockImplementation(() => undefined)
  await desk.reset()
  forgetSavedAi()
  calls = []
  answer = () => says('Hello.')
  const real = globalThis.fetch
  vi.stubGlobal('fetch', async (input: any, init: any) => {
    const url = String(input?.url ?? input)
    if (url.startsWith(desk.supa.url)) return real(input, init)
    const body = init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(init.body)
    const call = { url, key: init.headers.Authorization.replace('Bearer ', ''), body }
    calls.push(call)
    return answer(call)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const hi = [{ role: 'user' as const, content: 'hi' }]
async function choose(job: string, model: string, think = 'off', key = 'saved-key-1234', base = 'https://api.deepseek.com') {
  const [{ id }] = await desk.sql('insert into public.ai_connections (name, base_url, api_key) values ($1, $2, $3) returning id', ['One', base, key])
  await desk.sql('insert into public.ai_jobs (job, connection_id, model, think) values ($1, $2, $3, $4)', [job, id, model, think])
  forgetSavedAi()
}

describe('which AI answers', () => {
  it('writes with the cheap model and thinks with the strong one, from one key', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
    await chatComplete(hi, { job: 'quick', temperature: 0.4, maxTokens: 500, jsonObject: true })
    await chatComplete(hi, { job: 'thinking', maxTokens: 500 })
    expect(calls.map((c) => c.url)).toEqual(Array(2).fill('https://api.deepseek.com/chat/completions'))
    expect(calls[0]!.body).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' }, temperature: 0.4, max_tokens: 500, response_format: { type: 'json_object' } })
    expect(calls[1]!.body).toMatchObject({ model: 'deepseek-v4-pro', thinking: { type: 'enabled' }, reasoning_effort: 'low', max_tokens: 6500 })
  })

  it('uses what the back office chose, over the server’s own key', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
    await choose('quick', 'llama-small', 'off', 'groq-key-1', 'https://api.groq.com/openai/v1/')
    await chatComplete(hi, { job: 'quick' })
    expect(calls[0]).toMatchObject({ url: 'https://api.groq.com/openai/v1/chat/completions', key: 'groq-key-1', body: { model: 'llama-small' } })
    await chatComplete(hi, { job: 'thinking' })
    expect(calls[1]).toMatchObject({ key: 'env-key', body: { model: 'deepseek-v4-pro' } })
  })

  it('falls through to the cheap model, then to the older key', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
    vi.stubEnv('AI_API_KEY', 'groq')
    answer = (c) => (c.key === 'groq' ? says('From Groq.') : c.body.model === 'deepseek-flash' ? says('   ') : new Response('busy', { status: 503 }))
    expect(await chatComplete(hi, { job: 'thinking' })).toMatchObject({ content: 'From Groq.' })
    expect(calls.map((c) => c.body.model)).toEqual(['deepseek-v4-pro', 'deepseek-flash', 'deepseek-flash', 'openai/gpt-oss-20b'])
  })

  it('asks once more when the reply is blank', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
    answer = () => says(calls.length === 1 ? '  \n ' : 'Hello.')
    expect(await chatComplete(hi, { job: 'quick' })).toEqual({ content: 'Hello.', model: 'deepseek-flash' })
    calls = []
    answer = () => says(' ')
    await expect(chatComplete(hi, { job: 'quick' })).rejects.toThrow('busy')
    expect(calls).toHaveLength(2)
  })

  it('says plainly when the credit has run out or the key is wrong, and never shows a key', async () => {
    await choose('quick', 'deepseek-flash')
    answer = () => new Response('Insufficient Balance', { status: 402 })
    await expect(chatComplete(hi)).rejects.toThrow('run out of credit')
    answer = () => new Response('no', { status: 401 })
    await expect(chatComplete(hi)).rejects.toThrow('not authorized')
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('saved-key')
  })

  it('works as before when the tables are not there', async () => {
    await desk.sql('alter table public.ai_jobs rename to ai_jobs_away')
    try {
      expect(await aiConfigured()).toBe(false)
      vi.stubEnv('AI_API_KEY', 'groq')
      expect(await chatComplete(hi)).toMatchObject({ content: 'Hello.', model: 'openai/gpt-oss-20b' })
    } finally {
      await desk.sql('alter table public.ai_jobs_away rename to ai_jobs')
    }
  })

  it('keeps saved keys away from everyone who signs in', async () => {
    await choose('quick', 'deepseek-flash')
    const { accessToken } = await desk.addOwner()
    for (const token of [accessToken, desk.supa.anonKey]) {
      for (const table of ['ai_connections', 'ai_jobs']) {
        const res = await fetch(`${desk.supa.url}/rest/v1/${table}?select=*`, { headers: { apikey: desk.supa.anonKey, authorization: `Bearer ${token}` } })
        expect(res.status).toBe(403)
        expect(await res.text()).not.toContain('saved-key')
      }
    }
  })

  it('knows writing from thinking', () => {
    for (const text of ['Write a warm check-in email', 'Make this shorter', 'hello', 'remove Focus Sprint', 'put this photo there']) expect(needsThinking(text)).toBe(false)
    for (const text of ['Who has overdue work?', 'How many sessions this month?', 'Add a Services page', 'Create an offering for this business', 'Which weeks are quiet?']) {
      expect(needsThinking(text)).toBe(true)
    }
  })
})

it('sends speech to DeepSeek’s own address, and to the usual one elsewhere', async () => {
  const { accessToken } = await desk.addOwner({ features: { offerings: true } })
  vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
  vi.stubEnv('AI_API_KEY', 'groq')
  answer = (c) => (c.key === 'groq' ? Response.json({ text: 'From Groq.' }) : Response.json({ text: 'Put this in the banner.', duration_ms: 900 }))
  const speak = () => transcribeVoice({ data: { accessToken, data: 'AAAA' } } as any)
  expect(await speak()).toEqual({ text: 'Put this in the banner.' })
  expect(calls[0]!.url).toBe('https://api.deepseek.com/v1/tools/asr')
  expect(Object.keys(calls[0]!.body)).toEqual(['file'])
  answer = (c) => (c.key === 'groq' ? Response.json({ text: 'From Groq.' }) : new Response('', { status: 503 }))
  expect(await speak()).toEqual({ text: 'From Groq.' })
  expect(calls.at(-1)).toMatchObject({ url: 'https://api.groq.com/openai/v1/audio/transcriptions', body: { model: 'whisper-large-v3-turbo' } })
})
