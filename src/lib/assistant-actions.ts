import { BIN_DAYS, type BinItem } from '~/lib/bin'
import { bookingStatus, type Booking } from '~/lib/desk'
import type { MediaPlace, Placed } from '~/lib/media-places'
import type { UploadedMedia } from '~/lib/media-files'
import type { IdeaPart, OfferingIdea } from '~/lib/offering-idea'
import type { SiteConfig } from '~/lib/site-config'
import type {
  OfferingVisibility,
  OwnerOffering,
  OwnerOfferingSection,
  OwnerOfferingSession,
} from '~/lib/types'

/**
 * What the assistant may propose. The assistant never does any of these itself: the owner sees a
 * card for each one, and it only runs when they press the button.
 */
export type OfferingFields = Partial<OfferingIdea> & { title: string }

/** Website edits as the model wrote them. They are checked each time they are applied. */
export type SiteEdits = { [key: string]: Json }
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

/** What goes away with an offering, as shown on the card. */
export type RemovalImpact = { sections: number; sessions: number; bookings: number; inGoogle: boolean }

export type AssistantAction =
  | { kind: 'create-offering'; id: string; offering: OfferingFields; guessed?: IdeaPart[] }
  | {
      kind: 'share-offering'
      offeringId: string
      title: string
      now: OfferingVisibility
      /** Not set while the owner is still being asked. */
      to?: OfferingVisibility
    }
  | { kind: 'remove-offering'; offeringId: string; title: string; detail: string; impact: RemovalImpact }
  | { kind: 'bring-back'; binId: string; what: BinItem['kind']; title: string; detail: string }
  | { kind: 'edit-site'; edits: SiteEdits; changes: string[]; words: string[]; colors: string[] }
  | {
      kind: 'place-media'
      media: UploadedMedia
      /** Where it goes, by id. The owner can choose another on the card. */
      place: string
      places: MediaPlace[]
      why: string
      alt: string
    }
  | { kind: 'draft-email'; subject: string; body: string; everyone: boolean; clientIds: string[]; names: string[] }

/** `failed` keeps its button, so the owner can try again. */
export type CardStatus = 'waiting' | 'running' | 'done' | 'undone' | 'opened' | 'declined' | 'failed'

export type AssistantLink = { to: '/offerings' | '/storefront' | '/email'; label: string; focus?: string }

export type ActionCard = {
  id: string
  action: AssistantAction
  status: CardStatus
  note?: string
  link?: AssistantLink
  /** The page to send people, when they can open it. */
  url?: string
  /** Where a photo or video went, so it can be moved and what was there put back. */
  placed?: Placed
  /** What it put in the Bin, for Undo. */
  binned?: string[]
  undoing?: boolean
}

export type AssistantReply = {
  reply: string
  actions: AssistantAction[]
  /** Short answers the owner can tap instead of typing. */
  choices: string[]
  link?: AssistantLink
}

/** The steps the server really takes, in order. */
export const ASSISTANT_STEPS = {
  practice: 'Reading your practice',
  website: 'Reading your website draft',
  thinking: 'Working out an answer',
  checking: 'Checking it against your data',
} as const

export type AssistantStep = keyof typeof ASSISTANT_STEPS

export type AssistantEvent = { step: AssistantStep } | { reply: AssistantReply } | { error: string }

const clean = (text: string) => text.toLowerCase().replace(/[“”"'’]/g, '').replace(/\s+/g, ' ').trim()
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const REMOVE = /\b(remove|delete|get rid of|take (?:down|off|away)|bin|scrap)\b/i
const NOT_REMOVE = /\b(don['’]?t|do not|never|without|undo|un-?delete)\b/i
const SITE_WORDS = /\b(pages?|sections?|website|site|storefront|menu|banner|hero|pop-?up|logo)\b/i

/** Is this the owner asking to remove something from their offerings, rather than from the website? */
export function asksToRemoveOffering(text: string) {
  return REMOVE.test(text) && !NOT_REMOVE.test(text) && !SITE_WORDS.test(text)
}

const BRING_BACK = /\b(undo|un-?delete|restore|recover|(?:bring|put)\b.{0,60}\bback|(?:out of|from) the bin)\b/i

/** Is this the owner asking for something they deleted? */
export function asksToBringBack(text: string) {
  return BRING_BACK.test(text) && !/\b(don['’]?t|do not|never)\b/i.test(text)
}

/** Asked for it back without saying what, so a list to tap is the quickest answer. */
export function asksWhatToBringBack(text: string) {
  return asksToBringBack(text) && (/\b(delet\w*|remov\w*|bin)\b/i.test(text) || text.trim().split(/\s+/).length <= 4)
}

/** “Undo” and nothing else: it means the last thing that was deleted here. */
export function saysUndo(text: string) {
  const said = text.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
  return /^(?:(?:no|oops|please|wait) )*(?:undo|(?:bring|put) (?:it|that|them) back|restore (?:it|that|them))(?: (?:it|that|please|this))*$/.test(said)
}

/** Asks for new colours without saying which, so palettes to tap are the quickest answer. */
export function asksForColours(text: string) {
  return /\b(change|new|different|other|pick|choose)\b.*\bcolou?rs?\b/i.test(text) && !/#[0-9a-f]{3}|\bto\s+\w/i.test(text)
}

/** Offerings named in the owner's own words. A longer title wins over one it contains. */
export function offeringsNamedIn<T extends { title: string }>(text: string, offerings: T[]): T[] {
  let left = ` ${clean(text)} `
  const found: T[] = []
  for (const title of [...new Set(offerings.map((o) => clean(o.title)))].sort((a, b) => b.length - a.length)) {
    if (title.length < 2) continue
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(title)}(?![\\p{L}\\p{N}])`, 'gu')
    if (!pattern.test(left)) continue
    left = left.replace(pattern, ' ')
    found.push(...offerings.filter((o) => clean(o.title) === title))
  }
  return found
}

/** The offering a model means by a title or code. Every match, so two with one name are both shown. */
export function offeringsCalled<T extends { title: string; offering_code: string | null }>(name: string, offerings: T[]): T[] {
  const wanted = clean(name)
  if (!wanted) return []
  const exact = offerings.filter((o) => clean(o.title) === wanted || (o.offering_code && clean(o.offering_code) === wanted))
  if (exact.length) return exact
  const near = offerings.filter((o) => clean(o.title).includes(wanted))
  return near.length === 1 ? near : []
}

export function removalImpact(
  offeringId: string,
  data: { offeringSections?: OwnerOfferingSection[]; offeringSessions?: OwnerOfferingSession[]; bookings?: Booking[] },
  now = Date.now(),
): RemovalImpact {
  const sessions = (data.offeringSessions || []).filter((s) => s.offering_id === offeringId)
  return {
    sections: (data.offeringSections || []).filter((s) => s.offering_id === offeringId).length,
    sessions: sessions.length,
    bookings: (data.bookings || []).filter(
      (b) =>
        b.offering_id === offeringId &&
        bookingStatus(b) !== 'declined' &&
        (!b.starts_at || Date.parse(b.starts_at) > now),
    ).length,
    inGoogle: sessions.some((s) => Boolean(s.google_event_id)),
  }
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Plain sentences for the removal card. */
export function removalLines(impact: RemovalImpact): string[] {
  const parts = [
    impact.sections ? count(impact.sections, 'section') : '',
    impact.sessions ? count(impact.sessions, 'session') : '',
  ].filter(Boolean)
  return [
    parts.length ? `Also removes ${parts.join(' and ')}.` : '',
    impact.bookings
      ? `${count(impact.bookings, 'booking')} ${impact.bookings === 1 ? 'stays' : 'stay'} in Bookings. Nobody is told, so let them know yourself.`
      : '',
    impact.inGoogle ? 'Events already in Google Calendar stay there.' : '',
    'Its plans stay in your Plans list.',
    `It goes to the Bin. You can bring it back for ${BIN_DAYS} days.`,
  ].filter(Boolean)
}

/** True when the offering now holds more than the card said, so the yes was for something else. */
export function impactGrew(before: RemovalImpact, now: RemovalImpact) {
  return now.sections > before.sections || now.sessions > before.sessions || now.bookings > before.bookings
}

export function offeringDetail(o: OwnerOffering) {
  const where = o.mode === 'online' ? 'Online' : o.place || 'In person'
  return [o.is_one_to_one ? 'One to one' : 'Group', where, o.offering_code || '', o.starts_on ? `Starts ${o.starts_on}` : '']
    .filter(Boolean)
    .join(' · ')
}

const SITE_PROBLEM = /^(There is no|Could not find|The last page|That section type|Name the section)/

const PRESENT: Record<string, string> = {
  Added: 'Add',
  Applied: 'Use',
  Set: 'Set',
  Updated: 'Change',
  Renamed: 'Rename',
  Showing: 'Show',
  Hid: 'Hide',
  Deleted: 'Delete',
  Removed: 'Remove',
  Turned: 'Turn',
}

/** Website notes say what was done. The card shows them before anything is, as what will happen. */
export function splitSiteNotes(notes: string[]) {
  return {
    problems: notes.filter((n) => SITE_PROBLEM.test(n)),
    changes: notes
      .filter((n) => !SITE_PROBLEM.test(n))
      .map((n) => n.replace(/^\w+/, (word) => PRESENT[word] ?? word).replace(/” is now the home page/, '” becomes the home page')),
  }
}

const WORD_KEYS = new Set(['title', 'name', 'heading', 'subtitle', 'subheading', 'body', 'description', 'tagline', 'code', 'copyLabel', 'logoUrl', 'faviconUrl', 'imageUrl'])

function wordsIn(site: SiteConfig) {
  const words = new Set<string>()
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (typeof inner !== 'string') walk(inner)
        else if (WORD_KEYS.has(key) && inner.trim()) words.add(inner.trim())
      }
    }
  }
  // Page titles are already in the list of changes.
  for (const page of site.pages) walk(page.sections)
  walk([site.business, site.popup, site.seo, { faviconUrl: site.faviconUrl }])
  return words
}

/** Every word the change would add, read from the changed site itself, so the card shows what the page will. */
export function newWords(before: SiteConfig, after: SiteConfig): string[] {
  const old = wordsIn(before)
  return [...wordsIn(after)]
    .filter((w) => !old.has(w))
    .slice(0, 12)
    .map((w) => (w.length > 280 ? `${w.slice(0, 279)}…` : w))
}

const DID = 'created|added|removed|deleted|updated|changed|sent|emailed|published|cancell?ed'
// "Monday is booked" is an answer, "I have booked Monday" is a claim.
const CLAIM = new RegExp(
  [
    `(?:^|[.!?\\n]\\s*)(?:done|all set|${DID})\\b`,
    `\\bI(?:['’]ve| have)?(?: just| already| now)* (?:${DID}|booked|scheduled|saved|applied|set up)\\b`,
    `\\b(?:has|have) (?:now |just |already )?been (?:${DID})\\b`,
    `\\b(?:is|are) now (?:${DID}|public|private|live|a draft)\\b`,
    `\\b(?:was|were) (?:sent|emailed|removed|deleted|published)\\b`,
  ].join('|'),
  'i',
)

/** The assistant only proposes, so a reply that says the job is finished is wrong. */
export function claimsItIsDone(reply: string) {
  return CLAIM.test(reply)
}

export const NOTHING_CHANGED = 'I have not changed or sent anything.'

const LEAD: Record<AssistantAction['kind'], string> = {
  'create-offering': 'Here is the offering. Check it, then press Create draft.',
  'share-offering': 'Who should see it?',
  'remove-offering': 'Is this the one to remove?',
  'bring-back': 'Is this the one to bring back?',
  'edit-site': 'Here is what I would change on your website.',
  'place-media': 'Here is where I would put it.',
  'draft-email': 'Here is a draft. Nothing is sent until you send it from Email.',
}

/** Words above the cards: the model's own, unless they claim the job is already done. */
export function replyForActions(reply: string, actions: AssistantAction[], somethingInBin = false) {
  if (!actions.length) {
    // “It was deleted” is simply true of what is in the Bin.
    const said = somethingInBin && /\bbin\b/i.test(reply) ? reply.replace(/\b(?:was|were) (?:removed|deleted)\b/gi, '') : reply
    return claimsItIsDone(said) ? `${reply}\n\n${NOTHING_CHANGED}` : reply
  }
  if (reply && !claimsItIsDone(reply)) return reply
  return actions.length === 1 ? LEAD[actions[0]!.kind] : 'Here is what I would do. Each one waits for your yes.'
}

export function actionTitle(action: AssistantAction) {
  if (action.kind === 'create-offering') return `Create “${action.offering.title}”`
  if (action.kind === 'share-offering') {
    if (!action.to) return `Shall I make “${action.title}” public?`
    return action.to === 'draft' ? `Turn “${action.title}” back into a draft` : `Make “${action.title}” ${action.to}`
  }
  if (action.kind === 'remove-offering') return `Remove “${action.title}”`
  if (action.kind === 'bring-back') return `Bring back “${action.title}”`
  if (action.kind === 'edit-site') return 'Change the website draft'
  if (action.kind === 'place-media') return `Place your ${action.media.type === 'video' ? 'video' : 'photo'}`
  return `Email draft: ${action.subject}`
}

const STATUS_WORDS: Record<CardStatus, string> = {
  waiting: 'waiting for the owner, not done',
  running: 'not finished',
  done: 'the owner said yes and it is done',
  undone: 'the owner said yes, then undid it',
  opened: 'the owner opened it to finish it by hand',
  declined: 'the owner said no, not done',
  failed: 'it did not work',
}

/** What the model is told about earlier cards, so it does not guess whether they happened. */
export function turnForModel(turn: { content: string; cards?: ActionCard[]; files?: UploadedMedia[] }) {
  if (turn.files?.length) {
    return `${turn.content.slice(0, 3500)}\n[Attached: ${turn.files.map((f) => `${f.type === 'video' ? 'video' : 'photo'} “${f.name}”`).join(', ')}]`
  }
  if (!turn.cards?.length) return turn.content
  const cards = turn.cards.map((c) => `[Card: ${actionTitle(c.action)}. Status: ${STATUS_WORDS[c.status]}.${filledIn(c.action)}]`)
  return `${turn.content.slice(0, 2200)}\n${cards.join('\n')}`
}

const HAD = ' It had: '

/** What was on the card, so “make it 4,000” can be answered with the whole offering again. */
function filledIn(action: AssistantAction) {
  if (action.kind !== 'create-offering') return ''
  const { imageUrl: _cover, planId: _plan, description, ...offering } = action.offering
  return HAD + JSON.stringify({ ...offering, ...(description ? { description: description.slice(0, 600) } : {}) })
}

const FILL_THE_CARD =
  'Reply with the whole JSON object again. A card only appears when you fill createOffering, shareOffering, removeOfferings, bringBack, email or edits, so fill the right one whenever you offer to do something.'

/** What the model had filled in to get a card with this note. */
function filledFor(note: string): Record<string, unknown> {
  const had = note.split(HAD)[1]
  if (had?.endsWith('}]')) return { createOffering: JSON.parse(had.slice(0, -1)) }
  const title = note.match(/“(.+)”/)?.[1]
  if (/^\[Card: Email draft: /.test(note)) return { email: { subject: note.match(/^\[Card: Email draft: (.*)\. Status: /)?.[1] ?? '' } }
  if (!title) return {}
  if (/^\[Card: Remove /.test(note)) return { removeOfferings: [title] }
  if (/^\[Card: Bring back /.test(note)) return { bringBack: [title] }
  const to = note.match(/^\[Card: (?:Turn|Make) .*” (?:back into a )?(draft|private|public)\. /)?.[1]
  return to ? { shareOffering: [{ title, to }] } : {}
}

/**
 * Earlier replies, written the way the model has to answer now. It copies them: shown plain text with
 * card notes, a model held to JSON can only answer with blanks, and shown the words alone it leaves
 * the action out and no card appears.
 */
export function inReplyFormat<T extends { role: string; content: string }>(turns: T[]) {
  const remind = turns.some((turn) => turn.role === 'assistant')
  return turns.flatMap((turn, i): { role: 'system' | 'user' | 'assistant'; content: string }[] => {
    if (turn.role !== 'assistant') {
      const newest = remind && i === turns.length - 1
      return [...(newest ? [{ role: 'system' as const, content: FILL_THE_CARD }] : []), { role: 'user', content: turn.content }]
    }
    const [reply = '', ...cards] = turn.content.split(/\n(?=\[Card: )/)
    const nothing = { edits: null, createOffering: null, shareOffering: null, removeOfferings: null, bringBack: null, email: null }
    const filled = cards.map(filledFor)
    const removed = filled.flatMap((f) => (f.removeOfferings as string[]) ?? [])
    const answer = { reply, ...nothing, ...Object.assign({}, ...filled), ...(removed.length ? { removeOfferings: removed } : {}) }
    return [
      ...(reply.trim() ? [{ role: 'assistant' as const, content: JSON.stringify(answer) }] : []),
      ...(cards.length ? [{ role: 'system' as const, content: cards.map((c) => c.replace(/ It had: .*/, ']')).join('\n') }] : []),
    ]
  })
}

const YES_WORDS = "(?:yes|yeah|yep|sure|ok|okay|please|do it|go ahead|yes please)"

/** A short typed or spoken answer to “Shall I make it public?”. Anything longer goes to the assistant. */
export function answerToShare(text: string): OfferingVisibility | 'skip' | null {
  const said = text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
  const is = (pattern: string) => new RegExp(`^(?:${YES_WORDS} )*(?:${pattern})(?: please)?$`).test(said)
  if (is('(?:no )?(?:skip(?: it)?|no|nope|not now|not yet|later|leave it|(?:keep|leave) it (?:as|in) (?:a |the )?draft|no thanks)')) return 'skip'
  if (is('(?:make|keep|move|set) it (?:to )?private|private(?: link)?|(?:only )?by link|link only')) return 'private'
  if (is(`${YES_WORDS}|(?:(?:make|move|set) it (?:to )?)?public|(?:go|make it) live|publish it`)) return 'public'
  return null
}

/** An email written as plain text, as the Email page's HTML. */
export function emailBodyHtml(body: string) {
  const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return body
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${safe(part).replace(/\n/g, '<br>')}</p>`)
    .join('\n')
}

export type Suggestion = { ask: string; hint: string }

const SUGGESTIONS: Record<string, Suggestion[]> = {
  home: [
    { ask: 'Summarize my practice this month', hint: 'People, sessions and work, in a few lines' },
    { ask: 'Who has overdue work, and what do they owe?', hint: 'Names and what is late' },
    { ask: 'Which weeks are quiet?', hint: 'From what is on your calendar' },
  ],
  clients: [
    { ask: 'Who should I check in with?', hint: 'People who are late or have gone quiet' },
    { ask: 'Write a warm check-in email', hint: 'I write it, you choose who gets it' },
  ],
  tasks: [
    { ask: 'Who has overdue work, and what do they owe?', hint: 'Names and what is late' },
    { ask: 'Write a reminder for people with overdue work', hint: 'I write it, you send it' },
    { ask: 'What is due this week?', hint: 'In date order' },
  ],
  schedule: [
    { ask: 'What is coming up this week?', hint: 'Every session, in order' },
    { ask: 'Which weeks are quiet?', hint: 'From what is on your calendar' },
  ],
  offerings: [
    { ask: 'Create an offering for this business', hint: 'I fill it in, you check it' },
    { ask: 'Remove an offering', hint: 'You choose which one' },
    { ask: 'Which offerings have no plan?', hint: 'So nobody sees one without a price' },
  ],
  website: [
    { ask: 'Change the colours on my website', hint: 'Choose from ready-made palettes' },
    { ask: 'Write a better headline for my home page', hint: 'You see it before it goes in' },
    { ask: 'Add a Services page to my website', hint: 'It goes in your draft' },
  ],
  email: [
    { ask: 'Write a weekly check-in email', hint: 'I write it, you choose who gets it' },
    { ask: 'Write a reminder for people with overdue work', hint: 'Addressed to the right people' },
  ],
}

export function suggestionsFor(screen: string | undefined): Suggestion[] {
  return SUGGESTIONS[screen || 'home'] ?? SUGGESTIONS.home!
}
