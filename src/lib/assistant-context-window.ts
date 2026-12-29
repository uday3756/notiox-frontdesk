export type WindowChatTurn = { role: 'user' | 'assistant'; content: string }

/** Conservative total prompt size for Groq free-tier chat models (~8k TPM). */
export const ASSISTANT_REQUEST_CHAR_BUDGET = 24_000

/** Rough server overhead for client-side context previews (practice + site + prompts). */
export const ESTIMATED_ASSISTANT_SYSTEM_CHARS = 16_000

/** Max user/assistant turns in one askAssistant request (client trims above this). */
export const ASSISTANT_CHAT_WIRE_MAX = 40

const MAX_SUMMARY_CHARS = 1_800
const MIN_USER_CHARS = 80

const PAGE_RE =
  /\b(?:page|services|home|storefront|website)\s+["“]?([^"”\n.]{2,48})|(?:added|created|updated|renamed)\s+(?:the\s+)?page\s+[“"]([^"”]+)[”"]|page\s+“([^”]+)”/gi
const OFFERING_RE =
  /\b(?:offering|class|program|session)\s+[“"]([^"”]+)[”"]|create(?:d)?\s+an?\s+offering\s+for\s+(.{3,60})/gi

function clip(text: string, max: number) {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`
}

/** Rough char count for budgeting (matches UTF-16 length). */
export function messageChars(messages: { content: string }[]) {
  return messages.reduce((sum, m) => sum + m.content.length, 0)
}

function collectMatches(text: string, re: RegExp): string[] {
  const out: string[] = []
  const flags = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
  let m: RegExpExecArray | null
  while ((m = flags.exec(text))) {
    for (let i = 1; i < m.length; i++) {
      const bit = m[i]?.trim()
      if (bit && bit.length > 1) out.push(clip(bit, 56))
    }
  }
  return out
}

/** Plain summary of chat turns that will not fit in the live window. */
export function summarizeOlderChatTurns(turns: WindowChatTurn[]): string {
  if (!turns.length) return ''
  const pages = new Set<string>()
  const offerings = new Set<string>()
  const asks: string[] = []
  const changes: string[] = []

  for (const turn of turns) {
    const text = turn.content
    for (const p of collectMatches(text, PAGE_RE)) pages.add(p)
    for (const o of collectMatches(text, OFFERING_RE)) offerings.add(o)
    if (turn.role === 'user') {
      const line = clip(text.split('\n')[0] || text, 100)
      if (line) asks.push(line)
    }
    if (turn.role === 'assistant') {
      for (const line of text.split('\n')) {
        if (/^(added|updated|applied|set|created|renamed|removed|deleted)/i.test(line.trim())) {
          changes.push(clip(line.trim(), 90))
        }
      }
    }
  }

  const lines: string[] = ['Earlier messages in this chat (summary):']
  if (asks.length) lines.push(`- Questions: ${asks.slice(-6).join(' · ')}`)
  if (pages.size) lines.push(`- Pages touched: ${[...pages].slice(0, 8).join(', ')}`)
  if (offerings.size) lines.push(`- Offerings: ${[...offerings].slice(0, 6).join(', ')}`)
  if (changes.length) lines.push(`- Changes: ${changes.slice(-5).join(' · ')}`)
  if (lines.length === 1) {
    for (const turn of turns.slice(-4)) {
      const prefix = turn.role === 'user' ? 'User' : 'Assistant'
      lines.push(`- ${prefix}: ${clip(turn.content, 100)}`)
    }
  }
  return clip(lines.join('\n'), MAX_SUMMARY_CHARS)
}

export function combineEarlierSummaries(...parts: Array<string | null | undefined>) {
  return parts.map((p) => p?.trim()).filter(Boolean).join('\n\n')
}

/** System message for earlier chat context (not a user utterance). */
export function earlierChatSystemMessage(summary: string) {
  return `Earlier in this assistant chat:\n${summary.trim()}`
}

export type PackedChatForTransport = {
  messages: WindowChatTurn[]
  priorContext: string | null
  totalTurnCount: number
}

/**
 * Bounds the wire payload for askAssistant. Older turns become `priorContext` so validation
 * stays under ASSISTANT_CHAT_WIRE_MAX while the server still sees named pages/offerings.
 */
export function packChatForTransport(
  allTurns: WindowChatTurn[],
  maxMessages = ASSISTANT_CHAT_WIRE_MAX,
): PackedChatForTransport {
  const clipped = allTurns.map((t) => ({
    role: t.role,
    content: t.content.slice(0, 4000),
  }))
  const totalTurnCount = clipped.length
  if (totalTurnCount <= maxMessages) {
    return { messages: clipped, priorContext: null, totalTurnCount }
  }
  const messages = clipped.slice(-maxMessages)
  const dropped = clipped.slice(0, totalTurnCount - maxMessages)
  const priorContext = summarizeOlderChatTurns(dropped)
  return { messages, priorContext: priorContext || null, totalTurnCount }
}

export type ChatContextWindow = {
  messages: WindowChatTurn[]
  leadingSummary: string | null
  recentTurnCount: number
  summarizedTurnCount: number
  totalTurnCount: number
  summaryIncluded: boolean
}

function shrinkUserTurn(turns: WindowChatTurn[], lastUserIndex: number, len: number): WindowChatTurn[] {
  return turns.map((t, i) => (i === lastUserIndex ? { ...t, content: clip(t.content, len) } : t))
}

function windowCharSize(tail: WindowChatTurn[], leadingSummary: string | null) {
  return messageChars(tail) + (leadingSummary?.length ?? 0)
}

/**
 * Builds a bounded context window for one assistant chat. Always keeps the latest user message.
 * Summaries are returned separately — inject as a system message, not as a user turn.
 */
export function buildChatContextWindow(allTurns: WindowChatTurn[], budgetChars: number): ChatContextWindow {
  const totalTurnCount = allTurns.length
  if (!totalTurnCount) {
    return {
      messages: [],
      leadingSummary: null,
      recentTurnCount: 0,
      summarizedTurnCount: 0,
      totalTurnCount: 0,
      summaryIncluded: false,
    }
  }

  let lastUserIndex = -1
  for (let i = allTurns.length - 1; i >= 0; i--) {
    if (allTurns[i].role === 'user') {
      lastUserIndex = i
      break
    }
  }
  if (lastUserIndex < 0) {
    const messages = allTurns.slice(-2)
    return {
      messages,
      leadingSummary: null,
      recentTurnCount: messages.length,
      summarizedTurnCount: totalTurnCount - messages.length,
      totalTurnCount,
      summaryIncluded: false,
    }
  }

  let working = allTurns
  let startIndex = 0
  let leadingSummary: string | null = null
  let summaryIncluded = false

  const fits = (turns: WindowChatTurn[], start: number, summary: string | null) =>
    windowCharSize(turns.slice(start), summary) <= budgetChars

  while (!fits(working, startIndex, leadingSummary)) {
    if (startIndex < lastUserIndex) {
      startIndex += 1
      leadingSummary = summarizeOlderChatTurns(working.slice(0, startIndex))
      summaryIncluded = Boolean(leadingSummary)
      continue
    }
    if (leadingSummary && leadingSummary.length > 240) {
      leadingSummary = clip(leadingSummary, leadingSummary.length - 400)
      continue
    }
    const userLen = working[lastUserIndex].content.length
    if (userLen > MIN_USER_CHARS) {
      working = shrinkUserTurn(working, lastUserIndex, Math.max(MIN_USER_CHARS, userLen - 250))
      continue
    }
    break
  }

  const messages = working.slice(startIndex)
  return {
    messages,
    leadingSummary,
    recentTurnCount: totalTurnCount - startIndex,
    summarizedTurnCount: startIndex,
    totalTurnCount,
    summaryIncluded,
  }
}

export function chatTurnBudget(totalBudget: number, systemCharCount: number) {
  return Math.max(1_200, totalBudget - systemCharCount)
}

/** Client-side estimate of which turns will be sent for the open chat. */
export function previewChatContextWindow(turns: WindowChatTurn[]) {
  const packed = packChatForTransport(turns)
  const priorLen = packed.priorContext?.length ?? 0
  const budget = chatTurnBudget(ASSISTANT_REQUEST_CHAR_BUDGET, ESTIMATED_ASSISTANT_SYSTEM_CHARS + priorLen)
  const window = buildChatContextWindow(packed.messages, budget)
  const wireDropped = packed.totalTurnCount - packed.messages.length
  return {
    messages: window.messages,
    leadingSummary: combineEarlierSummaries(packed.priorContext, window.leadingSummary) || null,
    recentTurnCount: Math.max(0, packed.totalTurnCount - wireDropped - window.summarizedTurnCount),
    summarizedTurnCount: wireDropped + window.summarizedTurnCount,
    totalTurnCount: packed.totalTurnCount,
    summaryIncluded: Boolean(packed.priorContext || window.leadingSummary),
  }
}

/** Builds the chat slice that askAssistant validates and the model receives (for tests). */
export function buildAssistantChatWire(
  allTurns: WindowChatTurn[],
  systemCharCount: number,
): { wire: PackedChatForTransport; modelMessages: Array<WindowChatTurn | { role: 'system'; content: string }> } {
  const wire = packChatForTransport(allTurns)
  const priorLen = wire.priorContext?.length ?? 0
  const budget = chatTurnBudget(ASSISTANT_REQUEST_CHAR_BUDGET, systemCharCount + priorLen)
  const window = buildChatContextWindow(wire.messages, budget)
  const earlier = combineEarlierSummaries(wire.priorContext, window.leadingSummary)
  const modelMessages: Array<WindowChatTurn | { role: 'system'; content: string }> = [
    ...(earlier ? [{ role: 'system' as const, content: earlierChatSystemMessage(earlier) }] : []),
    ...window.messages,
  ]
  return { wire, modelMessages }
}