import { homePage, isGaMeasurementId, sectionName, sortedPages, type LinkTarget, type Page, type Section, type SiteConfig } from '~/lib/site-config'
import type { SitePick } from '~/lib/site-edit'

type Row = Record<string, unknown>
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A setting that was never touched and one that was emptied look the same on the site. */
const nothing = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) ? !v.length : isRow(v) && Object.values(v).every(nothing))

/** The same to a visitor: the order the settings were written in does not count. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b || (nothing(a) && nothing(b))) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  if (isRow(a) && isRow(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]))
  return false
}

/** Where the one thing that changed is, when it is something that is typed or slid. Else ''. */
export function typedPath(before: SiteConfig, after: SiteConfig): string {
  const found: string[] = []
  const typed = (v: unknown) => v === undefined || typeof v === 'string' || typeof v === 'number' || (Array.isArray(v) && v.every((x) => typeof x === 'string'))
  const look = (a: unknown, b: unknown, path: string) => {
    if (found.length > 1 || a === b || same(a, b)) return
    if (isRow(a) && isRow(b)) for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) look(a[k], b[k], `${path}.${k}`)
    else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(isRow)) a.forEach((x, i) => look(x, b[i], `${path}.${i}`))
    else found.push(typed(a) && typed(b) ? path : '')
  }
  look(before, after, '')
  return found.length === 1 ? found[0]! : ''
}

export type SiteChange = { text: string; at: SitePick }

const PARTS: [string, string[]][] = [
  ['words', ['eyebrow', 'title', 'subtitle', 'heading', 'subheading', 'body', 'description', 'note', 'signature', 'highlights', 'bullets', 'code', 'copyLabel', 'emptyNote']],
  ['steps', ['items']],
  ['picture or video', ['media']],
  ['buttons', ['primaryButton', 'secondaryButton']],
  ['contact details', ['details']],
  ['message form', ['form']],
  ['text style and colours', ['typography']],
]
const NOT_SHOWN = new Set(['id', 'type', 'label', 'hidden'])

function sectionParts(before: Section, after: Section): string[] {
  const a = before as unknown as Row
  const b = after as unknown as Row
  const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !NOT_SHOWN.has(k) && !same(a[k], b[k]))
  const known = PARTS.filter(([, keys]) => keys.some((k) => changed.includes(k))).map(([name]) => name)
  const other = changed.filter((k) => !PARTS.some(([, keys]) => keys.includes(k)))
  // `columns` is a list of blocks in one kind of section, and a number in the others.
  if (other.includes('columns') && Array.isArray(b.columns)) known.push('columns')
  if (other.some((k) => k !== 'columns' || !Array.isArray(b.columns))) known.push('layout')
  return known
}

const quoted = (words: string) => `“${words}”`
const joined = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)
const order = (ids: string[], kept: Set<string>) => ids.filter((id) => kept.has(id)).join('|')

/** Every page of `after` with the page it was in `before`, also when its address changed. */
function pairPages(before: SiteConfig, after: SiteConfig): { was: Page | undefined; now: Page }[] {
  const taken = new Set(after.pages.map((p) => p.slug))
  const free = before.pages.filter((p) => !taken.has(p.slug))
  return sortedPages(after).map((now) => {
    const was =
      before.pages.find((p) => p.slug === now.slug) ??
      free.find((p) => (p.sections.length ? p.sections.some((s) => now.sections.some((x) => x.id === s.id)) : p.title === now.title && !now.sections.length))
    return { was, now }
  })
}

/**
 * What is different, in the owner's words, one line for each thing that can be opened. `names` adds
 * the names sections have in the builder, which visitors never see.
 */
export function siteChanges(before: SiteConfig, after: SiteConfig, names = false): SiteChange[] {
  const out: SiteChange[] = []
  const add = (text: string, at: SitePick) => out.push({ text, at })
  const pairs = pairPages(before, after)
  const home = homePage(after)

  for (const { was, now } of pairs) {
    const page: SitePick = { kind: 'page', page: now.slug }
    if (!was) {
      add(`New page ${quoted(now.title)}`, page)
      continue
    }
    const about = [
      was.title !== now.title && 'name',
      was.slug !== now.slug && 'address',
      was.showInNav !== now.showInNav && (now.showInNav ? 'shown in the menu' : 'left out of the menu'),
      !same(was.seo, now.seo) && 'how it looks in Google',
    ].filter((x): x is string => Boolean(x))
    if (about.length) add(`Page ${quoted(now.title)}: ${joined(about)}`, page)

    const at = (id: string): SitePick => ({ kind: 'section', page: now.slug, id })
    for (const section of now.sections) {
      const old = was.sections.find((s) => s.id === section.id)
      const name = quoted(sectionName(section))
      if (!old) {
        add(`New on ${now.title}: ${name}`, at(section.id))
        continue
      }
      if (Boolean(old.hidden) !== Boolean(section.hidden)) add(`${name} on ${now.title} ${section.hidden ? 'is hidden' : 'shows again'}`, at(section.id))
      const parts = sectionParts(old, section)
      if (parts.length) add(`${name} on ${now.title}: ${joined(parts)}`, at(section.id))
      else if (names && !same(old.label, section.label)) add(`${name} on ${now.title}: its name`, at(section.id))
    }
    for (const gone of was.sections.filter((s) => !now.sections.some((x) => x.id === s.id))) add(`${quoted(sectionName(gone))} is gone from ${now.title}`, page)
    const kept = new Set(now.sections.map((s) => s.id).filter((id) => was.sections.some((s) => s.id === id)))
    if (order(was.sections.map((s) => s.id), kept) !== order(now.sections.map((s) => s.id), kept)) add(`Sections on ${now.title} are in a new order`, page)
  }

  const stayed = new Set(pairs.map((p) => p.was?.slug))
  for (const gone of sortedPages(before).filter((p) => !stayed.has(p.slug))) add(`Page ${quoted(gone.title)} is gone`, { kind: 'page', page: home.slug })
  const oldHome = homePage(before)
  if (pairs.find((p) => p.now === home)?.was?.slug !== oldHome.slug) add(`${quoted(home.title)} is the home page now`, { kind: 'page', page: home.slug })
  const inMenu = pairs.filter((p) => p.was)
  const oldOrder = sortedPages(before).map((p) => p.slug)
  const nowOrder = inMenu.map((p) => p.was!.slug)
  if (order(oldOrder, new Set(nowOrder)) !== nowOrder.join('|')) add('The menu is in a new order', { kind: 'header' })

  const settings: SitePick = { kind: 'settings' }
  const old = before.business
  const now = after.business
  if (![old.name, old.logoUrl, old.logoText, old.tagline].every((v, i) => same(v, [now.name, now.logoUrl, now.logoText, now.tagline][i]))) add('Business name, line or logo', { kind: 'header' })
  if (![old.location, old.contactEmail, old.contactPhone, old.timezone].every((v, i) => same(v, [now.location, now.contactEmail, now.contactPhone, now.timezone][i]))) add('Contact details', settings)
  if (!same(before.theme, after.theme)) add('Colours, fonts or theme', settings)
  if (!same(before.footer, after.footer)) add('Bottom of every page', { kind: 'footer' })
  if (!same(before.popup, after.popup)) {
    const on = after.popup?.enabled
    add(Boolean(before.popup?.enabled) === Boolean(on) ? 'Pop-up' : on ? 'The pop-up is on' : 'The pop-up is off', { kind: 'popup' })
  }
  if (!same(before.seo, after.seo) || !same(before.faviconUrl, after.faviconUrl)) add('How the site looks in Google, in a tab and when shared', settings)
  if (!same(before.analytics, after.analytics)) add('Visit counting', settings)

  const offer = (list: SiteConfig['offerings'], other: SiteConfig['offerings']) => list.filter((o) => !other.some((x) => x.id === o.id)).map((o) => quoted(o.title))
  const fresh = offer(after.offerings, before.offerings)
  const gone = offer(before.offerings, after.offerings)
  const edited = after.offerings.filter((o) => before.offerings.some((x) => x.id === o.id && !same(x, o))).map((o) => quoted(o.title))
  const few = (list: string[]) => (list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} more` : joined(list))
  const lines = [fresh.length && `${few(fresh)} added`, gone.length && `${few(gone)} taken off`, edited.length && `${few(edited)} updated`].filter(Boolean)
  if (lines.length) add(`Offerings: ${lines.join('; ')}`, settings)
  return out
}

/** Short words for an Undo button. */
export function changeWords(before: SiteConfig, after: SiteConfig): string {
  const all = siteChanges(before, after, true)
  if (!all.length) return 'Last change'
  return all.length === 1 ? all[0]!.text : `${all[0]!.text}, and ${all.length - 1} more`
}

/** What the AI left for the owner to fill in, written as [something]. */
function gaps(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return /^(id|url|href|pageSlug|offeringId)$/.test(key) ? [] : (value.match(/\[[^\][\n]*\p{L}[^\][\n]*\]/gu) ?? [])
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([k, v]) => gaps(v, Array.isArray(value) ? key : k))
}

/** Things worth a look before the site goes live. None of them stops it. */
export function siteWarnings(site: SiteConfig): SiteChange[] {
  const out: SiteChange[] = []
  const slugs = new Set(site.pages.map((p) => p.slug))
  const offerings = new Set(site.offerings.map((o) => o.id))
  const wrong = (link: LinkTarget | undefined): string | null => {
    if (!link) return null
    if (link.kind === 'page' && !slugs.has(link.pageSlug ?? '')) return 'goes to a page that is gone, so it will open the home page'
    if (link.kind === 'offering' && !offerings.has(link.offeringId ?? '')) return 'goes to an offering that is not on the site'
    if (link.kind === 'url' && !/^(https?:\/\/[^\s/]+\.[^\s]+|mailto:.+|tel:.+|#.+)/i.test(link.href?.trim() ?? '')) return 'has no web address yet'
    return null
  }
  const button = (link: LinkTarget | undefined, where: string, at: SitePick) => {
    const why = wrong(link)
    if (why) out.push({ text: `The button ${quoted(link!.label || 'without words')} ${where} ${why}.`, at })
  }
  for (const page of sortedPages(site)) {
    for (const section of page.sections) {
      if (section.hidden) continue
      const at: SitePick = { kind: 'section', page: page.slug, id: section.id }
      const where = `in ${quoted(sectionName(section))} on ${page.title}`
      if (section.type === 'hero' && !section.title.trim()) out.push({ text: `The headline ${where} is empty. It will say “Welcome”.`, at })
      if ((section.type === 'cta' || section.type === 'imageText') && !section.heading.trim()) out.push({ text: `The heading ${where} is empty.`, at })
      const [gap, ...others] = gaps({ ...section, label: undefined })
      if (gap) {
        const short = gap.length > 42 ? `${gap.slice(0, 40).trimEnd()}…]` : gap
        out.push({ text: `${quoted(sectionName(section))} on ${page.title} still has a gap to fill: ${short}${others.length ? `, and ${others.length} more` : ''}.`, at })
      }
      if ('primaryButton' in section) button(section.primaryButton, where, at)
      if ('secondaryButton' in section) button(section.secondaryButton, where, at)
      if (section.type === 'columns') section.columns.forEach((c) => button(c.button, where, { ...at, part: c.id }))
    }
  }
  site.footer?.links.forEach((l) => button(l, 'at the bottom of every page', { kind: 'footer' }))
  if (site.popup?.enabled) button(site.popup.button, 'in the pop-up', { kind: 'popup' })
  const ga = site.analytics?.googleMeasurementId
  if (ga && !isGaMeasurementId(ga)) out.push({ text: 'The Google Analytics number is not right. It starts with G-.', at: { kind: 'settings' } })
  return out
}
