export type WindowChatTurn = { role: 'user' | 'assistant'; content: string }

/** Conservative total prompt size for Groq free-tier chat models (~8k TPM). */
export const ASSISTANT_REQUEST_CHAR_BUDGET = 24_000

/** Rough server overhead for client-side context previews (practice + site + prompts). */
export const ESTIMATED_ASSISTANT_SYSTEM_CHARS = 16_000

export function chatTurnBudget(totalBudget: number, systemCharCount: number) {
  return Math.max(1_200, totalBudget - systemCharCount)
}

/** Client-side estimate of which turns will be sent for the open chat. */
export function previewChatContextWindow(turns: WindowChatTurn[]) {
  return buildChatContextWindow(turns, chatTurnBudget(ASSISTANT_REQUEST_CHAR_BUDGET, ESTIMATED_ASSISTANT_SYSTEM_CHARS))
}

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

export type ChatContextWindow = {
  messages: WindowChatTurn[]
  recentTurnCount: number
  summarizedTurnCount: number
  totalTurnCount: number
  summaryIncluded: boolean
}

function withOptionalSummary(startIndex: number, turns: WindowChatTurn[], summary: string | null) {
  const tail = turns.slice(startIndex)
  if (!summary) return tail
  return [{ role: 'user' as const, content: summary }, ...tail]
}

function shrinkUserTurn(turns: WindowChatTurn[], lastUserIndex: number, len: number): WindowChatTurn[] {
  return turns.map((t, i) => (i === lastUserIndex ? { ...t, content: clip(t.content, len) } : t))
}

/**
 * Builds a bounded context window for one assistant chat. Always keeps the latest user message.
 */
export function buildChatContextWindow(allTurns: WindowChatTurn[], budgetChars: number): ChatContextWindow {
  const totalTurnCount = allTurns.length
  if (!totalTurnCount) {
    return { messages: [], recentTurnCount: 0, summarizedTurnCount: 0, totalTurnCount: 0, summaryIncluded: false }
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
      recentTurnCount: messages.length,
      summarizedTurnCount: totalTurnCount - messages.length,
      totalTurnCount,
      summaryIncluded: false,
    }
  }

  let working = allTurns
  let startIndex = 0
  let summaryText: string | null = null
  let summaryIncluded = false

  const fits = (turns: WindowChatTurn[], start: number, summary: string | null) =>
    messageChars(withOptionalSummary(start, turns, summary)) <= budgetChars

  while (!fits(working, startIndex, summaryText)) {
    if (startIndex < lastUserIndex) {
      startIndex += 1
      summaryText = summarizeOlderChatTurns(working.slice(0, startIndex))
      summaryIncluded = Boolean(summaryText)
      continue
    }
    if (summaryText && summaryText.length > 240) {
      summaryText = clip(summaryText, summaryText.length - 400)
      continue
    }
    const userLen = working[lastUserIndex].content.length
    if (userLen > MIN_USER_CHARS) {
      working = shrinkUserTurn(working, lastUserIndex, Math.max(MIN_USER_CHARS, userLen - 250))
      continue
    }
    break
  }

  const messages = withOptionalSummary(startIndex, working, summaryText)
  return {
    messages,
    recentTurnCount: totalTurnCount - startIndex,
    summarizedTurnCount: startIndex,
    totalTurnCount,
    summaryIncluded,
  }
}