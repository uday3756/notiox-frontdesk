import { env, envSoft } from '~/lib/env'
import { getSupabaseAdmin } from '~/lib/supabase.server'

/** quick: everyday writing, at the lowest price. thinking: planning, counting, website changes. */
export type AiJob = 'quick' | 'thinking' | 'voice'
export type Think = 'off' | 'low' | 'high' | 'max'
/** One place to send a request. `base` has no trailing slash and no endpoint. */
export type AiRoute = { base: string; key: string; model: string; think: Think }

type Saved = Partial<Record<AiJob, AiRoute>>

/** A change in the back office reaches every running server within this time. */
const KEEP_MS = 60_000
let kept: { at: number; saved: Promise<Saved> } | null = null

export function forgetSavedAi() {
  kept = null
}

/** What was chosen in the back office. Empty when nothing was, or its tables are not there yet. */
async function readSaved(): Promise<Saved> {
  const db = getSupabaseAdmin()
  if (!db) return {}
  const [jobs, connections] = await Promise.all([
    db.from('ai_jobs').select('job,connection_id,model,think'),
    db.from('ai_connections').select('id,base_url,api_key'),
  ])
  const error = jobs.error ?? connections.error
  if (error) {
    // PGRST205 and 42P01: the migration has not been run, so the server's own settings apply.
    if (!/PGRST205|42P01/.test(error.code)) console.error('[ai] saved settings not read:', error.message)
    return {}
  }
  const saved: Saved = {}
  for (const job of jobs.data ?? []) {
    const connection = connections.data?.find((c) => c.id === job.connection_id)
    if (connection) {
      saved[job.job as AiJob] = {
        base: connection.base_url.replace(/\/+$/, ''),
        key: connection.api_key,
        model: job.model,
        think: job.think as Think,
      }
    }
  }
  return saved
}

function savedAi() {
  if (!kept || Date.now() - kept.at > KEEP_MS) kept = { at: Date.now(), saved: readSaved().catch(() => ({})) }
  return kept.saved
}

export const isDeepSeek = (base: string) => /(^|\.)deepseek\.com$/i.test(URL.parse(base)?.hostname ?? '')

/** Used until something is chosen in the back office: DEEPSEEK_API_KEY alone is enough. */
function deepSeekFromEnv(job: AiJob): AiRoute | undefined {
  const key = envSoft('DEEPSEEK_API_KEY')
  if (!key) return undefined
  const base = 'https://api.deepseek.com'
  if (job === 'thinking') return { base, key, model: 'deepseek-v4-pro', think: 'low' }
  return { base, key, model: job === 'voice' ? 'asr' : 'deepseek-flash', think: 'off' }
}

/** The first choice for a job, then what to try when it fails. The older AI_* settings come after these. */
export async function chosenRoutes(job: AiJob): Promise<AiRoute[]> {
  const saved = await savedAi()
  const pick = (which: AiJob) => saved[which] ?? deepSeekFromEnv(which)
  const routes = [pick(job), job === 'thinking' ? pick('quick') : undefined]
  return routes.filter((r): r is AiRoute => Boolean(r))
}

export const envBase = () => env.aiChatUrl().replace(/\/chat\/completions$/, '')

const THINKING = [
  // Counting and comparing across the practice.
  /\b(how many|how much|count|total|average|compare|which|who|why|summar\w+|trend|forecast|predict|quiet|busiest|overdue|analy\w+)\b/i,
  // Planning, and advice worth getting right.
  /\b(plan|strategy|should i|best way|ideas?|improve|suggest|recommend|price|pricing)\b/i,
  // Work that ends in a card with several parts.
  /\b(website|site|page|section|banner|headline|menu|colou?rs?|palette|font|design)\b/i,
  /\b(create|make|add|build|set up|design)\b.*\b(offering|program|course|class|workshop|session)\b/i,
]

/** Is this worth the stronger, dearer model? Everyday writing and short answers are not. */
export function needsThinking(text: string) {
  return text.length > 600 || THINKING.some((pattern) => pattern.test(text))
}
