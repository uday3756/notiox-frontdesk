import { isHttpUrl } from '~/lib/offering-format'
import type { OfferingKind, OfferingMode, OfferingTerm, OwnerOffering, OwnerPlan, OwnerPlanPrice } from '~/lib/types'

/**
 * A new offering as the AI understood it, before it is saved. The AI only says what it read in the
 * owner's words: dates are worked out here, and a price, place or link it made up does not get in.
 */

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type Day = (typeof DAYS)[number]
export type DayTime = { day: Day; at: string }
export type PriceFor = 'whole' | 'session' | 'month'

export type OfferingIdea = {
  title: string
  description: string
  kind: OfferingKind
  isOneToOne: boolean
  mode: OfferingMode
  place: string
  onlineUrl: string
  imageUrl: string
  /** Null until the owner names one. */
  price: OwnerPlanPrice | null
  priceFor: PriceFor
  /** A plan the owner already has, used instead of a new price. */
  planId: string
  /** YYYY-MM-DD, or '' when not set. */
  startsOn: string
  endsOn: string
  times: DayTime[]
  minutes: number
}

/** What can carry a “my guess” mark. */
export const IDEA_PARTS = ['title', 'price', 'who', 'mode', 'where', 'start', 'times', 'length'] as const
export type IdeaPart = (typeof IDEA_PARTS)[number]

export const PART_WORDS: Record<IdeaPart, string> = {
  title: 'the name',
  price: 'the price',
  who: 'group or one to one',
  mode: 'online or in person',
  where: 'the place or link',
  start: 'the first day',
  times: 'the days and times',
  length: 'how long it lasts',
}

export const listWords = (parts: string[]) =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`

const EMPTY: OfferingIdea = {
  title: '',
  description: '',
  kind: 'class',
  isOneToOne: false,
  mode: 'onsite',
  place: '',
  onlineUrl: '',
  imageUrl: '',
  price: null,
  priceFor: 'whole',
  planId: '',
  startsOn: '',
  endsOn: '',
  times: [],
  minutes: 60,
}

/** Fills what is missing, such as on a card kept from before offerings had a price here. */
export const fullIdea = (idea: Partial<OfferingIdea>): OfferingIdea => ({ ...EMPTY, ...idea })

/** Most sessions one offering can start with. */
export const MAX_SESSIONS = 60
/** Without an end date, this many days get sessions. */
const OPEN_ENDED_DAYS = 28

const DAY_MS = 86_400_000
const utc = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`)
export const addDays = (ymd: string, n: number) => new Date(utc(ymd) + n * DAY_MS).toISOString().slice(0, 10)
export const dayOf = (ymd: string): Day => DAYS[(new Date(utc(ymd)).getUTCDay() + 6) % 7]!

/** Today as YYYY-MM-DD where the owner is. */
export function todayIn(timeZone: string | undefined, now = new Date()) {
  const format = (tz: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  try {
    return format(timeZone || 'UTC')
  } catch {
    return format('UTC')
  }
}

type When = Pick<OfferingIdea, 'startsOn' | 'endsOn' | 'times'>

/** The day and time of each session, in order. */
export function sessionDates({ startsOn, endsOn, times }: When) {
  const dates: { on: string; at: string }[] = []
  if (!startsOn || !times.length) return dates
  const last = endsOn || addDays(startsOn, OPEN_ENDED_DAYS - 1)
  const inOrder = [...times].sort((a, b) => a.at.localeCompare(b.at))
  for (let on = startsOn; on <= last && dates.length < MAX_SESSIONS; on = addDays(on, 1)) {
    for (const { day, at } of inOrder) if (day === dayOf(on) && dates.length < MAX_SESSIONS) dates.push({ on, at })
  }
  return dates
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()

/** Are all of these words among the owner's words? */
function wasSaid(part: string, words: string) {
  const said = new Set(plain(words).split(' '))
  return plain(part)
    .split(' ')
    .every((word) => said.has(word))
}

const TIMES_AS_MUCH: Record<string, number> = { k: 1000, thousand: 1000, hundred: 100, lakh: 100_000, lac: 100_000 }

/** Every number in the owner's words, so “3k” and “₹3,000” both give 3000. */
function numbersIn(words: string) {
  return [...words.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|hundred|lakh|lac)?\b/gi)].map(
    ([, digits, unit]) => Number(digits!.replace(/,/g, '')) * (TIMES_AS_MUCH[unit?.toLowerCase() ?? ''] ?? 1),
  )
}

const SAID = {
  free: /\bfree\b|no (?:charge|cost|fee)|complimentary/i,
  currency: /[₹$€£¥]|(?:\b|\d)(?:rs|inr|rupees?|usd|dollars?|bucks|eur|euros?|gbp|pounds?|aed|dirhams?|aud|cad|sgd|nzd|zar)\b|रु/i,
  who: /\b(?:1|one)(?:\s*[:–-]\s*|[\s-]*(?:to|on)[\s-]*)(?:1|one)\b|\bindividual|\bprivate|\bpersonal|\bgroup|\bclass|\bworkshop|\bcircle|\bcouple|\bfamil|\bteam/i,
  mode: /\bonline|\bvirtual|\bremote|\bzoom|\bmeet\b|\bwebinar|\bin[\s-]person|\bon[\s-]?site|\boffline|\bat (?:the|my|our)\b|\bstudio|\bclinic|\boffice|\broom|\bhall|\bcent(?:re|er)/i,
  length: /min(?:ute)?s?\b|\bhours?\b|\d\s*hrs?\b|\d\s*(?:am|pm)?\s*(?:-|–|to|till|until)\s*\d/i,
}

const record = (value: unknown) =>
  (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const count = (value: unknown, max: number) => {
  const n = Math.round(Number(value))
  return n >= 1 && n <= max ? n : 0
}

function readDate(value: unknown) {
  const date = text(value, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(utc(date)) && addDays(date, 0) === date ? date : ''
}

/** The model may name last year's date for “5 January”. A recent day can be a real past start. */
function readStart(value: unknown, today: string) {
  const date = readDate(value)
  if (!date || date >= addDays(today, -60)) return date
  return readDate(`${Number(today.slice(0, 4)) + (date.slice(5) < today.slice(5) ? 1 : 0)}${date.slice(4)}`)
}

function readTimes(value: unknown, startsOn: string): DayTime[] {
  const found = new Map<string, DayTime>()
  for (const item of Array.isArray(value) ? value : []) {
    const { day: named, at: clock } = record(item)
    const at = text(clock, 5).match(/^(\d{1,2}):([0-5]\d)$/)
    if (!at || Number(at[1]) > 23) continue
    const day = DAYS.find((d) => d === text(named, 20).toLowerCase().slice(0, 3)) ?? (startsOn ? dayOf(startsOn) : null)
    if (day) found.set(day, { day, at: `${at[1]!.padStart(2, '0')}:${at[2]}` })
  }
  return DAYS.flatMap((day) => found.get(day) ?? [])
}

const DOLLARS = ['USD', 'AUD', 'CAD', 'SGD', 'NZD']

/** A sign the owner wrote settles the currency, whatever the AI made of it. */
function currencyIn(words: string, read: string, usual: string) {
  const signs = [...new Set(words.match(/[₹$€£]/g))]
  if (signs.length !== 1) return read
  if (signs[0] === '$') return [read, usual].find((code) => DOLLARS.includes(code)) ?? 'USD'
  return { '₹': 'INR', '€': 'EUR', '£': 'GBP' }[signs[0]!] ?? read
}

function readPrice(value: unknown, words: string, usual: string) {
  const { amount: raw, currency } = record(value)
  const amount = Math.round(Number(typeof raw === 'string' && raw.trim() ? raw.replace(/,/g, '') : (raw ?? NaN)) * 100) / 100
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) return null
  // Asked for a price it was not given, a model may answer 0.
  if (!amount && !SAID.free.test(words) && !numbersIn(words).includes(0)) return null
  const code = text(currency, 3).toUpperCase()
  return { amount, currency: currencyIn(words, /^[A-Z]{3}$/.test(code) ? code : usual, usual) }
}

/** The currency this business already uses. */
export const usualCurrency = (plans: OwnerPlan[]) => plans[0]?.price.currency ?? 'INR'

type Known = { words: string; today: string; offerings: OwnerOffering[]; plans: OwnerPlan[] }

/** Checks what the AI wrote against what the owner said. Null when there is no offering in it. */
export function readIdea(raw: unknown, known: Known): { idea: OfferingIdea; guessed: IdeaPart[] } | null {
  const v = record(raw)
  const { words, today, offerings } = known
  const title = text(v.title, 120)
  if (!title) return null
  const admitted = new Set(Array.isArray(v.guessed) ? v.guessed : [])
  const guessed = new Set<IdeaPart>()
  const guess = (part: IdeaPart, when: boolean) => {
    if (when) guessed.add(part)
  }

  guess('title', !wasSaid(title, words))
  const isOneToOne = v.isOneToOne === true
  guess('who', admitted.has('who') || !SAID.who.test(words))
  const mode: OfferingMode = v.mode === 'online' ? 'online' : 'onsite'
  guess('mode', admitted.has('mode') || !SAID.mode.test(words))

  // A place or link is the owner's own words, or one they already use.
  let place = ''
  let onlineUrl = ''
  if (mode === 'onsite') {
    const said = text(v.place, 200)
    place = said && wasSaid(said, words) ? said : ''
    if (!place) {
      place = (offerings.find((o) => o.place && o.place === said) ?? offerings.find((o) => o.mode === 'onsite' && o.place))?.place ?? ''
      guess('where', Boolean(place))
    }
  } else {
    const said = text(v.onlineUrl, 500)
    onlineUrl = isHttpUrl(said) && words.toLowerCase().includes(said.toLowerCase().replace(/^https?:\/\/|\/$/g, '')) ? said : ''
    if (!onlineUrl) {
      onlineUrl = offerings.find((o) => o.mode === 'online' && o.online_url)?.online_url ?? ''
      guess('where', Boolean(onlineUrl))
    }
  }

  const price = admitted.has('price') ? null : readPrice(v.price, words, usualCurrency(known.plans))
  if (price) guess('price', price.amount > 0 && (!numbersIn(words).includes(price.amount) || !SAID.currency.test(words)))

  let startsOn = readStart(v.startsOn, today)
  const times = readTimes(v.times, startsOn)
  if (startsOn) guess('start', admitted.has('start'))
  else if (times.length) {
    startsOn = Array.from({ length: 7 }, (_, i) => addDays(today, i + 1)).find((d) => times.some((t) => t.day === dayOf(d)))!
    guess('start', true)
  }
  let endsOn = readDate(v.endsOn)
  if (!startsOn || endsOn < startsOn) endsOn = ''
  if (v.repeats === false && !endsOn) endsOn = startsOn
  const sessions = count(v.sessions, MAX_SESSIONS)
  const weeks = count(v.weeks, 104)
  if (startsOn && !endsOn && (sessions || weeks)) {
    const until = addDays(startsOn, (sessions && times.length ? sessions : weeks || 1) * 7 - 1)
    const dates = sessionDates({ startsOn, endsOn: until, times })
    endsOn = (sessions ? dates[sessions - 1] : dates.at(-1))?.on ?? until
  }
  const minutes = count(v.minutes, 24 * 60)
  const saidNumbers = new Set(words.match(/\d+/g)?.map(Number))
  guess('times', times.some(({ at }) => !saidNumbers.has(Number(at.slice(0, 2))) && !saidNumbers.has(Number(at.slice(0, 2)) % 12 || 12)))
  if (times.length) guess('length', !minutes || admitted.has('length') || !SAID.length.test(words))

  const kinds: OfferingKind[] = ['class', 'session', 'meeting', 'program', 'other']
  return {
    idea: fullIdea({
      title,
      description: text(v.description, 2000),
      kind: kinds.find((k) => k === v.kind) ?? (isOneToOne ? 'session' : 'class'),
      isOneToOne,
      mode,
      place,
      onlineUrl,
      price,
      priceFor: v.priceFor === 'session' || v.priceFor === 'month' ? v.priceFor : 'whole',
      startsOn,
      endsOn,
      times,
      minutes: minutes || EMPTY.minutes,
    }),
    guessed: IDEA_PARTS.filter((part) => guessed.has(part)),
  }
}

/** What to write for each field, for the AI. The assistant and the sentence box ask for the same ones. */
export function ideaFieldsPrompt(today: string) {
  const coming = Array.from({ length: 15 }, (_, i) => addDays(today, i)).map((d) => `${dayOf(d)} ${d}`)
  return `title: short, in the owner's own words when they gave a name.
description: two or three warm, plain sentences for clients: who it is for and what happens. Put in anything the owner said that has no field, such as a limit on places. Leave out the price, days, dates, times and address, even when they said them: those are shown beside it and can change. Never add a result or fact they did not say.
kind: class, session, meeting, program or other. isOneToOne: true only when one person comes at a time.
mode: online or onsite. onsite unless they said online or named a video call. place and onlineUrl: only what they wrote, else null. Never invent one.
price: {amount, currency}, with a 3-letter currency code, only when they said a price. {"amount":0} only when they said it is free. Else null. priceFor: "month" when it is paid every month, "session" when every session is paid for separately, else "whole". Per person or per child is "whole".
times: one {day, at} for each weekday it happens. day is mon, tue, wed, thu, fri, sat or sun. at is the 24-hour start time such as "19:00". "Weekdays at 5pm" is five of them, "every day at 6am" is seven. Use [] only when they gave no time.
repeats: false when it happens once, such as "this Saturday" or "on 5 March". true when it comes back every week.
minutes: how long one session lasts, or null when they did not say. weeks and sessions: how many, when they said so, else null.
startsOn and endsOn: YYYY-MM-DD when they said a date or a day such as "this Saturday", else null. Today is ${coming[0]}. Next days: ${coming.slice(1).join(', ')}.
guessed: a list of which of "price", "who" (isOneToOne), "mode", "start" and "length" they did not say and you chose yourself.`
}

const PER: Record<PriceFor, string> = { whole: '', session: ' · per session', month: ' · per month' }

export const ideaPlanName = (idea: Pick<OfferingIdea, 'title' | 'priceFor'>) => `${idea.title.trim().slice(0, 150)}${PER[idea.priceFor]}`

export const ideaTerm = (idea: Pick<OfferingIdea, 'priceFor' | 'startsOn' | 'endsOn'>): OfferingTerm | null =>
  idea.priceFor === 'month' ? 'monthly' : idea.startsOn || idea.endsOn ? 'fixed' : null

/** Start and end of each session in this browser's time zone. */
export function sessionTimes(when: When & Pick<OfferingIdea, 'minutes'>) {
  return sessionDates(when).map(({ on, at }) => {
    const start = new Date(`${on}T${at}:00`)
    return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + when.minutes * 60_000).toISOString() }
  })
}

/** The idea as it is saved. Runs in the browser, because session times are in the owner's time zone. */
export function ideaToSave(from: Partial<OfferingIdea>) {
  const idea = fullIdea(from)
  const online = idea.mode === 'online'
  return {
    title: idea.title.trim(),
    description: idea.description.trim(),
    kind: idea.kind,
    imageUrl: idea.imageUrl,
    isOneToOne: idea.isOneToOne,
    mode: idea.mode,
    place: online ? '' : idea.place,
    onlineUrl: online ? idea.onlineUrl : '',
    startsOn: idea.startsOn,
    endsOn: idea.endsOn,
    term: ideaTerm(idea) ?? ('' as const),
    planIds: idea.planId ? [idea.planId] : [],
    ...(idea.price && !idea.planId ? { newPlan: { name: ideaPlanName(idea), price: idea.price } } : {}),
    sessions: sessionTimes(idea),
  }
}

/** Why it cannot be saved yet, or null. */
export function ideaProblem(idea: Pick<OfferingIdea, 'title' | 'mode' | 'onlineUrl' | 'startsOn' | 'endsOn'>) {
  if (!idea.title.trim()) return 'Give it a title first.'
  if (idea.mode === 'online' && idea.onlineUrl.trim() && !isHttpUrl(idea.onlineUrl.trim())) {
    return 'The online link has to start with https://. You can also leave it empty for now.'
  }
  if (idea.startsOn && idea.endsOn && idea.endsOn < idea.startsOn) return 'The last day is before the first day.'
  return null
}

/** What people will miss when it opens like this. */
export function stillToAdd(idea: OfferingIdea) {
  return [
    !idea.price && !idea.planId ? 'a price' : '',
    idea.mode === 'online' && !idea.onlineUrl.trim() ? 'the online link' : '',
    idea.mode === 'onsite' && !idea.place.trim() ? 'the place' : '',
  ].filter(Boolean)
}

const clockAt = (at: string) =>
  new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(`2026-01-01T${at}:00`))
const dayAt = (ymd: string) =>
  new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${ymd}T00:00:00`))

export function lengthWords(minutes: number) {
  const hours = minutes / 60
  return minutes < 60 || hours * 2 !== Math.round(hours * 2) ? `${minutes} minutes` : hours === 1 ? '1 hour' : `${hours} hours`
}

/** When it runs, in one line. Empty when nothing is set. */
export function whenWords(when: When & Pick<OfferingIdea, 'minutes'>) {
  const dates = sessionDates(when)
  const [first] = dates
  if (!first) {
    if (!when.startsOn) return ''
    return !when.endsOn ? `From ${dayAt(when.startsOn)}` : when.endsOn === when.startsOn ? dayAt(when.startsOn) : `${dayAt(when.startsOn)} to ${dayAt(when.endsOn)}`
  }
  const clocks = [...new Set(when.times.map((t) => t.at))]
  const hours = `${clocks.length === 1 ? clockAt(clocks[0]!) : when.times.map((t) => `${t.day[0]!.toUpperCase()}${t.day.slice(1)} ${clockAt(t.at)}`).join(', ')}, ${lengthWords(when.minutes)}`
  if (dates.length === 1) return `${dayAt(first.on)}, ${hours}`
  return `${dates.length} sessions, ${dayAt(first.on)} to ${dayAt(dates.at(-1)!.on)}. ${hours} each`
}
