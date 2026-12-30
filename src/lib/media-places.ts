import type { UploadedMedia } from '~/lib/media-files'
import { defaultSection, sanitizeSiteConfig, type Media, type Section, type SiteConfig } from '~/lib/site-config'
import type { OwnerOffering } from '~/lib/types'

/** Somewhere a photo or video can go. `has` is what is there now. */
export type MediaPlace = { id: string; label: string; has?: 'photo' | 'video' }

/** Where it went and what was there, so moving it puts things back. */
export type Placed = { place: string; before?: Media; sectionId?: string }

const SECTION_NAME: Partial<Record<Section['type'], string>> = {
  hero: 'Top banner',
  imageText: 'Photo and text',
  imageCode: 'Photo and code',
}

const words = (section: Section) => {
  const s = section as { title?: string; heading?: string }
  return (s.title || s.heading || '').trim()
}

const shown = (media?: Media) => (media?.url ? { has: media.type === 'video' ? ('video' as const) : ('photo' as const) } : {})

export function mediaPlaces(media: Pick<UploadedMedia, 'type'>, site: SiteConfig | null, offerings: OwnerOffering[]): MediaPlace[] {
  const places: MediaPlace[] = []
  for (const page of site ? [...site.pages].sort((a, b) => Number(b.isHome) - Number(a.isHome)) : []) {
    for (const section of page.sections) {
      const name = SECTION_NAME[section.type]
      if (!name || section.hidden) continue
      const title = words(section)
      places.push({
        id: `section:${page.slug}:${section.id}`,
        label: `${name} on ${page.title}${title ? `: ${title.length > 40 ? `${title.slice(0, 39)}…` : title}` : ''}`,
        ...shown(section.media),
      })
    }
    places.push({ id: `new:${page.slug}`, label: `A new section on ${page.title}` })
  }
  if (media.type === 'image') {
    if (site) places.push({ id: 'logo', label: 'Your logo', ...(site.business.logoUrl ? { has: 'photo' as const } : {}) })
    for (const o of offerings.slice(0, 40)) {
      places.push({ id: `offering:${o.id}`, label: `Cover of ${o.title}`, ...(o.image_url ? { has: 'photo' as const } : {}) })
    }
  }
  return places
}

/** Best place, and the reason in plain words. The owner's own words win over the model's pick. */
export function choosePlace(input: {
  text: string
  media: Pick<UploadedMedia, 'type'>
  places: MediaPlace[]
  site: SiteConfig | null
  /** Offerings the owner named. */
  named: OwnerOffering[]
  /** The model's pick, if any. */
  suggested?: string
  /** Places other files in the same message already have. */
  taken: string[]
}): { place: string; why: string } | null {
  const { text, places, site, taken } = input
  const free = (id: string | undefined) => (id && !taken.includes(id) ? places.find((p) => p.id === id) : undefined)
  const pages = site?.pages ?? []
  const pageSaid = [...pages]
    .sort((a, b) => b.title.length - a.title.length)
    .find((p) => new RegExp(`(?<![\\p{L}\\p{N}])${p.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text))
  const home = pages.find((p) => p.isHome) ?? pages[0]
  const page = pageSaid ?? home
  const first = (pageSlug: string | undefined, type: Section['type'], emptyOnly = false) => {
    const target = pages.find((p) => p.slug === pageSlug)
    return target?.sections
      .filter((s) => s.type === type && !s.hidden && !(emptyOnly && s.media?.url))
      .map((s) => free(`section:${target.slug}:${s.id}`))
      .find(Boolean)
  }

  for (const o of input.named) {
    const cover = free(`offering:${o.id}`)
    if (cover) return { place: cover.id, why: `You named ${o.title}.` }
  }
  if (/\blogo\b/i.test(text) && free('logo')) return { place: 'logo', why: 'You asked for your logo.' }
  if (/\b(banner|hero|header|top of)\b/i.test(text)) {
    const banner = first(page?.slug, 'hero')
    if (banner) return { place: banner.id, why: 'You asked for the banner.' }
  }
  if (/\b(new section|own section|add a section)\b/i.test(text) && page) {
    return { place: `new:${page.slug}`, why: 'You asked for a new section.' }
  }
  if (pageSaid && !pageSaid.isHome) {
    const spot = first(pageSaid.slug, 'hero', true) ?? first(pageSaid.slug, 'imageText', true)
    return { place: spot?.id ?? `new:${pageSaid.slug}`, why: `You named the ${pageSaid.title} page.` }
  }
  const pick = free(input.suggested)
  if (pick) return { place: pick.id, why: pick.has ? 'It looked like the closest match to what you asked.' : 'It fits there, and nothing is there yet.' }
  const empty = first(home?.slug, 'hero', true)
  if (empty) return { place: empty.id, why: 'It is the first thing visitors see, and it has no picture yet.' }
  const beside = first(home?.slug, 'imageText', true)
  if (beside) return { place: beside.id, why: 'This section is made for a picture and has none yet.' }
  if (home) return { place: `new:${home.slug}`, why: 'Your banner already has a picture, so nothing is replaced.' }
  return null
}

/** A section must have a heading, so a new one starts with the business name. */
export const newSectionHeading = (site: SiteConfig) => site.business.name || 'About us'

type SiteOpts = Parameters<typeof sanitizeSiteConfig>[1]

/** Puts a file somewhere on the website. Null when the place has gone. */
export function placeOnSite(site: SiteConfig, place: string, media: Media, opts: SiteOpts): { site: SiteConfig; placed: Placed } | null {
  if (place === 'logo') {
    const old = site.business.logoUrl
    return {
      site: sanitizeSiteConfig({ ...site, business: { ...site.business, logoUrl: media.url } }, opts),
      placed: { place, ...(old ? { before: { type: 'image', url: old, alt: '' } } : {}) },
    }
  }
  const [kind, slug, sectionId] = place.split(':')
  const page = site.pages.find((p) => p.slug === slug)
  if (!page) return null
  let sections: Section[]
  let placed: Placed
  if (kind === 'new') {
    const section = { ...defaultSection('imageText'), heading: newSectionHeading(site), body: '', media } as Section
    sections = [...page.sections, section]
    placed = { place, sectionId: section.id }
  } else {
    const section = page.sections.find((s) => s.id === sectionId)
    if (!section) return null
    sections = page.sections.map((s) => (s.id === sectionId ? { ...s, media } : s))
    placed = { place, ...(section.media?.url ? { before: section.media } : {}) }
  }
  return {
    site: sanitizeSiteConfig({ ...site, pages: site.pages.map((p) => (p.slug === slug ? { ...p, sections } : p)) }, opts),
    placed,
  }
}

/** Takes a file out of where it was put and puts back what was there. Leaves later changes alone. */
export function takeOffSite(site: SiteConfig, from: Placed, url: string, opts: SiteOpts): SiteConfig {
  if (from.place === 'logo') {
    if (site.business.logoUrl !== url) return site
    return sanitizeSiteConfig({ ...site, business: { ...site.business, logoUrl: from.before?.url } }, opts)
  }
  const [kind, slug, id] = from.place.split(':')
  const sectionId = kind === 'new' ? from.sectionId : id
  const pages = site.pages.map((page) => {
    if (page.slug !== slug) return page
    const section = page.sections.find((s) => s.id === sectionId)
    if (!section || section.media?.url !== url) return page
    // A section made for this file goes with it, unless words were added to it since.
    const drop = kind === 'new' && words(section) === newSectionHeading(site) && !(section as { body?: string }).body?.trim()
    return {
      ...page,
      sections: drop
        ? page.sections.filter((s) => s !== section)
        : page.sections.map((s) => (s === section ? { ...s, media: from.before } : s)),
    }
  })
  return sanitizeSiteConfig({ ...site, pages }, opts)
}

const PHOTO_WORDS = /\b(photos?|pictures?|images?|videos?|clips?)\b/i
const POINTS_AT_IT = /\b(put|use|place|move|set|show)\b.{0,20}\b(it|this|that|them|these)\b/i

/** Is a later message still about the files sent earlier? */
export const talksAboutFiles = (text: string) =>
  POINTS_AT_IT.test(text) || (PHOTO_WORDS.test(text) && /\b(put|use|place|move|add|set)\b/i.test(text))
