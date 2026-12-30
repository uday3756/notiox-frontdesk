import { SECTION_TYPES, type SectionType } from '~/lib/site-config'

const EDIT_KEYS = [
  'paletteId',
  'themeId',
  'colors',
  'headingFont',
  'bodyFont',
  'radius',
  'faviconUrl',
  'logoUrl',
  'shareImageUrl',
  'businessName',
  'tagline',
  'popup',
  'addPages',
  'updatePages',
  'removePages',
  'addSections',
  'removeSections',
  'sections',
] as const

const TYPE_PATTERNS: [SectionType, RegExp][] = [
  ['hero', /\bhero(?:\s+banner)?\b/i],
  ['contact', /\bcontact(?:\s+(?:section|form))?\b/i],
  ['offerings', /\bofferings?\s+section\b/i],
  ['category', /\bcategor(?:y|ies)\s+section\b/i],
  ['timeline', /\btimeline\s+section\b/i],
  ['cta', /\bcta(?:\s+(?:banner|section))?\b/i],
  ['columns', /\bcolumns?\s+section\b/i],
  ['imageText', /\bimage\s*\+?\s*text\s+section\b/i],
  ['imageCode', /\bimage\s*(?:\+|and)?\s*code(?:\s+section)?\b/i],
]

export type AssistantPageRef = { title: string; slug: string }

export type AssistantPayload = {
  ok: boolean
  reply: string
  edits: unknown
  createOffering: unknown
  /** Who should see an offering: { title, to } or a list of them. */
  shareOffering: unknown
  removeOfferings: unknown
  bringBack: unknown
  email: unknown
  choices: string[]
  /** Place ids for attached files, in order. */
  places: string[]
}

/** Up to four short answers for the owner to tap. */
function choiceList(value: unknown): string[] {
  const texts = asList(value)
    .map((item) => (typeof item === 'string' ? plainText(item).replace(/\s+/g, ' ') : ''))
    .filter((item) => item && item.length <= 120 && !isMachinePayload(item))
  return [...new Set(texts)].slice(0, 4)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') return [value]
  return []
}

function plainText(content: string) {
  return content.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').trim()
}

/** True when a chat bubble would show JSON or a site-edit dump instead of a sentence. */
export function isMachinePayload(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('{') || trimmed.startsWith('[') || /^```(?:json)?/i.test(trimmed)) return true
  return /"(?:addSections|addPages|removeSections|removePages|updatePages|createOffering|shareOffering|removeOfferings|bringBack|edits|djAssistPages)"\s*:/.test(
    trimmed,
  )
}

function extractBalancedObjects(text: string): string[] {
  const objects: string[] = []
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '{') continue
    let depth = 0
    let inString = false
    let escape = false
    for (let j = i; j < text.length; j += 1) {
      const ch = text[j]
      if (inString) {
        if (escape) escape = false
        else if (ch === '\\') escape = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') inString = true
      else if (ch === '{') depth += 1
      else if (ch === '}') {
        depth -= 1
        if (depth === 0) {
          objects.push(text.slice(i, j + 1))
          i = j
          break
        }
      }
    }
  }
  return objects
}

function parseJsonValue(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function scorePayload(value: unknown): number {
  const record = asRecord(value)
  if (!Object.keys(record).length) return 0
  let score = 1
  if (typeof record.reply === 'string') score += 4
  if ('edits' in record) score += 3
  for (const key of ['createOffering', 'shareOffering', 'removeOfferings', 'bringBack', 'email', 'choices']) if (key in record) score += 2
  if (EDIT_KEYS.some((key) => key in record)) score += 3
  return score
}

function liftEdits(record: Record<string, unknown>): unknown {
  if (record.edits != null && record.edits !== '') {
    if (typeof record.edits === 'string') {
      const parsed = parseJsonValue(record.edits)
      if (parsed && typeof parsed === 'object') return parsed
    } else if (typeof record.edits === 'object') {
      return record.edits
    }
  }
  if (!EDIT_KEYS.some((key) => key in record)) return null
  const edits: Record<string, unknown> = {}
  for (const key of EDIT_KEYS) {
    if (key in record) edits[key] = record[key]
  }
  return edits
}

function replyFromRecord(record: Record<string, unknown>, fallback: string): string {
  if (typeof record.reply === 'string') {
    const reply = plainText(record.reply)
    return isMachinePayload(reply) ? '' : reply
  }
  if (typeof record.message === 'string') {
    const reply = plainText(record.message)
    return isMachinePayload(reply) ? '' : reply
  }
  return isMachinePayload(fallback) ? '' : plainText(fallback)
}

/** Pull the owner reply and website edits out of a model message. */
export function parseAssistantPayload(content: string): AssistantPayload {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const candidates = [trimmed, ...extractBalancedObjects(trimmed)]
  let best: { value: unknown; score: number } | null = null
  for (const candidate of candidates) {
    const parsed = parseJsonValue(candidate)
    const score = scorePayload(parsed)
    if (score > (best?.score ?? 0)) best = { value: parsed, score }
  }
  if (!best) {
    return {
      ok: false,
      reply: isMachinePayload(content) ? '' : plainText(content),
      edits: null,
      createOffering: null,
      shareOffering: null,
      removeOfferings: null,
      bringBack: null,
      email: null,
      choices: [],
      places: [],
    }
  }
  const record = asRecord(best.value)
  return {
    ok: true,
    reply: replyFromRecord(record, content),
    edits: liftEdits(record),
    createOffering: record.createOffering ?? null,
    shareOffering: record.shareOffering ?? null,
    removeOfferings: record.removeOfferings ?? null,
    bringBack: record.bringBack ?? null,
    email: record.email ?? null,
    choices: choiceList(record.choices),
    places: (Array.isArray(record.places) ? record.places : [record.places]).map((p) => (typeof p === 'string' ? p : '')),
  }
}

export function ownerFacingReply(reply: string, notes: string[] = []): string {
  const clean = reply.trim()
  if (clean && !isMachinePayload(clean)) return clean
  const useful = notes.map((note) => note.trim()).filter(Boolean)
  if (useful.length) return useful.join(' ')
  return 'I could not finish that website change. Please try again.'
}

export function assistantBubbleText(reply: string, siteNote?: string): string {
  const note = (siteNote || '').trim()
  const clean = isMachinePayload(reply) ? '' : reply.trim()
  return [clean, note].filter(Boolean).join('\n\n') || ownerFacingReply('', note ? [note] : [])
}

function namedPage(text: string, pages: AssistantPageRef[]): AssistantPageRef | null {
  let best: AssistantPageRef | null = null
  for (const page of pages) {
    const names = [page.title, page.slug.replace(/-/g, ' ')].filter((name) => name.trim().length > 1)
    for (const name of names) {
      const pattern = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
      if (!pattern.test(text)) continue
      if (!best || name.length > Math.max(best.title.length, best.slug.length)) best = page
    }
  }
  return best
}

/** Section adds the owner asked for on a named page, used when the model omits them. */
export function sectionAddsFromRequest(
  text: string,
  pages: AssistantPageRef[],
): { page: string; type: SectionType }[] {
  if (!/\b(add|create|insert|include|put)\b/i.test(text)) return []
  if (/\bofferings?\b/i.test(text) && !/\b(section|hero|contact)\b/i.test(text)) return []
  const types = TYPE_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([type]) => type)
  if (!types.length) return []
  const page = namedPage(text, pages)
  if (!page) return []
  return types.map((type) => ({ page: page.title, type }))
}

function editItems(edits: Record<string, unknown>, key: 'addSections' | 'sections') {
  return asList(edits[key]).map((item) => asRecord(item))
}

function alreadyCovered(
  edits: Record<string, unknown>,
  page: string,
  type: SectionType,
  pages: AssistantPageRef[],
) {
  const wanted = namedPage(page, pages)
  const matchesPage = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) return false
    const found = namedPage(value, pages)
    return Boolean(wanted && found && found.slug === wanted.slug)
  }
  const matchesType = (value: unknown) =>
    typeof value === 'string' && value.trim().toLowerCase().replace(/[\s_-]+/g, '') === type.toLowerCase()
  return [...editItems(edits, 'addSections'), ...editItems(edits, 'sections')].some(
    (item) => matchesType(item.type) && (matchesPage(item.page) || matchesPage(item.pageTitle) || matchesPage(item.slug)),
  )
}

/** Fill in section adds the owner named when the model left them out or used the wrong shape. */
export function completeSiteEdits(
  rawEdits: unknown,
  request: string,
  pages: AssistantPageRef[],
): Record<string, unknown> | null {
  const inferred = sectionAddsFromRequest(request, pages)
  const edits = { ...asRecord(rawEdits) }
  const page = namedPage(request, pages)
  if (page) {
    for (const key of ['addSections', 'sections'] as const) {
      const items = asList(edits[key]).map((item) => {
        const record = { ...asRecord(item) }
        if (!record.page && !record.pageTitle && !record.slug) record.page = page.title
        return record
      })
      if (items.length) edits[key] = items
    }
  }
  const missing = inferred.filter((item) => !alreadyCovered(edits, item.page, item.type, pages))
  if (missing.length) {
    edits.addSections = [...asList(edits.addSections), ...missing]
  }
  return Object.keys(edits).length ? edits : rawEdits && typeof rawEdits === 'object' ? asRecord(rawEdits) : null
}

export function requestedSectionTypes(text: string): SectionType[] {
  return TYPE_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([type]) => type)
}

export function knownSectionType(value: unknown): SectionType | null {
  if (typeof value !== 'string') return null
  const key = value.trim().toLowerCase().replace(/[\s_-]+/g, '')
  if (!key) return null
  const aliases: Record<string, SectionType> = {
    hero: 'hero',
    herobanner: 'hero',
    contact: 'contact',
    contactform: 'contact',
    contactsection: 'contact',
    offerings: 'offerings',
    offering: 'offerings',
    category: 'category',
    categories: 'category',
    timeline: 'timeline',
    cta: 'cta',
    ctabanner: 'cta',
    columns: 'columns',
    column: 'columns',
    imagetext: 'imageText',
    imageandtext: 'imageText',
    imagecode: 'imageCode',
    imageandcode: 'imageCode',
    'image+code': 'imageCode',
  }
  if (aliases[key]) return aliases[key]
  return SECTION_TYPES.find((type) => type.toLowerCase() === value.trim().toLowerCase()) ?? null
}
