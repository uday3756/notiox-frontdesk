import {
  homePage,
  reindexPages,
  SECTION_LABELS,
  sortedPages,
  uniquePageSlug,
  type Page,
  type Section,
  type SiteConfig,
} from '~/lib/site-config'
import type {
  OwnerOffering,
  OwnerOfferingPlanLink,
  OwnerOfferingSection,
  OwnerOfferingSession,
  OwnerPlan,
} from '~/lib/types'

/** How long a deleted thing can be brought back. */
export const BIN_DAYS = 30

/** A page or section taken off the website draft, and where it was. */
export type SitePart =
  | { kind: 'site-page'; page: Page; index: number }
  | { kind: 'site-section'; section: Section; pageSlug: string; pageTitle: string; index: number }

/** Everything needed to put a deleted thing back as it was. `index` is its place in the list. */
export type BinItem =
  | {
      kind: 'offering'
      offering: OwnerOffering
      index: number
      sections: OwnerOfferingSection[]
      sessions: OwnerOfferingSession[]
      links: OwnerOfferingPlanLink[]
    }
  | { kind: 'plan'; plan: OwnerPlan; index: number; links: OwnerOfferingPlanLink[] }
  | { kind: 'section'; section: OwnerOfferingSection; index: number; from: string; sessionIds: string[] }
  | { kind: 'session'; session: OwnerOfferingSession; index: number; from: string }
  | SitePart

export type BinEntry = { id: string; deleted_at: string; item: BinItem }

/** What the Bin shows for an entry. */
export type BinView = {
  id: string
  kind: BinItem['kind']
  title: string
  detail: string
  /** When a session was due. The browser writes it in the owner's own time. */
  startsAt?: string
  deletedAt: string
  /** Website sections in it, to tell when they are back in the open draft. */
  sectionIds?: string[]
}

export const isSitePart = (item: BinItem): item is SitePart => item.kind === 'site-page' || item.kind === 'site-section'

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export function binTitle(item: BinItem): string {
  if (item.kind === 'offering') return item.offering.title
  if (item.kind === 'plan') return item.plan.name
  if (item.kind === 'section') return item.section.title
  if (item.kind === 'session') return item.session.title
  if (item.kind === 'site-page') return item.page.title
  const heading = 'heading' in item.section ? item.section.heading?.trim() : ''
  return item.section.label?.trim() || heading || SECTION_LABELS[item.section.type]
}

function binDetail(item: BinItem): string {
  if (item.kind === 'offering') {
    const inside = [
      item.sections.length ? count(item.sections.length, 'section') : '',
      item.sessions.length ? count(item.sessions.length, 'session') : '',
    ].filter(Boolean)
    return inside.length ? `Offering with ${inside.join(' and ')}` : 'Offering'
  }
  if (item.kind === 'plan') return item.links.length ? `Plan on ${count(item.links.length, 'offering')}` : 'Plan'
  if (item.kind === 'section') return `Section of “${item.from}”`
  if (item.kind === 'session') return `Session of “${item.from}”`
  if (item.kind === 'site-page') return `Website page with ${count(item.page.sections.length, 'section')}`
  return `${SECTION_LABELS[item.section.type]} on your website page “${item.pageTitle}”`
}

export function binView(entry: BinEntry): BinView {
  const { item } = entry
  return {
    id: entry.id,
    kind: item.kind,
    title: binTitle(item),
    detail: binDetail(item),
    deletedAt: entry.deleted_at,
    ...(item.kind === 'session' ? { startsAt: item.session.starts_at } : {}),
    ...(isSitePart(item) ? { sectionIds: partSections(item).map((s) => s.id) } : {}),
  }
}

export const partSections = (part: SitePart) => (part.kind === 'site-page' ? part.page.sections : [part.section])

export const siteSectionIds = (site: SiteConfig) => new Set(site.pages.flatMap((p) => p.sections.map((s) => s.id)))

/** Pages and sections in `before` that `after` no longer has. A renamed page is not a deleted one. */
export function removedSiteParts(before: SiteConfig, after: SiteConfig): SitePart[] {
  const kept = siteSectionIds(after)
  const slugs = new Set(after.pages.map((p) => p.slug))
  const fewer = after.pages.length < before.pages.length
  const parts: SitePart[] = []
  sortedPages(before).forEach((page, index) => {
    const lost = page.sections.filter((s) => !kept.has(s.id))
    const gone = !slugs.has(page.slug) && lost.length === page.sections.length && (lost.length > 0 || fewer)
    if (gone) {
      parts.push({ kind: 'site-page', page, index })
      return
    }
    const now = after.pages.find((p) => p.slug === page.slug) ?? after.pages.find((p) => p.sections.some((s) => page.sections.some((x) => x.id === s.id)))
    for (const section of lost) {
      parts.push({
        kind: 'site-section',
        section,
        pageSlug: now?.slug ?? page.slug,
        pageTitle: now?.title ?? page.title,
        index: page.sections.indexOf(section),
      })
    }
  })
  return parts
}

/** Is any of it on the website already? */
export function partOnSite(site: SiteConfig, part: SitePart): boolean {
  const sections = partSections(part)
  if (!sections.length && part.kind === 'site-page') return site.pages.some((p) => p.slug === part.page.slug)
  const ids = siteSectionIds(site)
  return sections.some((s) => ids.has(s.id))
}

/**
 * The website with a deleted page or section back where it was. `justNow` is an Undo straight after
 * the delete, so a deleted home page becomes the home page again. `at` is the page it is on.
 */
export function putPartBack(site: SiteConfig, part: SitePart, justNow = false): { site: SiteConfig; at: Page; moved: boolean } | null {
  if (partOnSite(site, part)) return null
  const pages = sortedPages(site)
  if (part.kind === 'site-page') {
    const slug = uniquePageSlug(part.page.slug, pages)
    const back = { ...part.page, slug, isHome: false }
    const next = [...pages]
    next.splice(Math.min(part.index, next.length), 0, back)
    const home = justNow && part.page.isHome ? slug : undefined
    return { site: { ...site, pages: reindexPages(next, home) }, at: back, moved: false }
  }
  const same = pages.find((p) => p.slug === part.pageSlug)
  const page = same ?? homePage(site)
  const sections = [...page.sections]
  sections.splice(same ? Math.min(part.index, sections.length) : sections.length, 0, part.section)
  return {
    site: { ...site, pages: site.pages.map((p) => (p.slug === page.slug ? { ...p, sections } : p)) },
    at: page,
    moved: !same,
  }
}
