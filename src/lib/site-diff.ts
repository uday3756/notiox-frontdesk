import type { Page, Section, SiteConfig } from '~/lib/site-config'

/**
 * Structural equality for plain JSON values. `JSON.stringify` is not safe here:
 * object key order follows insertion order, and a spread that adds a key can
 * reorder the rest.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b) return false
  if (a === null || b === null) return false
  if (typeof a !== 'object') {
    // NaN never equals itself; treat it as equal so a stray NaN does not count as a change.
    return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, index) => deepEqual(item, b[index]))
  }

  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined)
  const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined)
  if (leftKeys.length !== rightKeys.length) return false

  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false
    if (!deepEqual(left[key], right[key])) return false
  }
  return true
}


/**
 * One unit of change between two site documents. The builder shows these as the
 * "N unpublished changes" count, the change list behind that pill, and the
 * one-line summary stored with each Site History revision.
 */
export type ChangeScope = 'page' | 'section' | 'site'

export type ChangeKind =
  | 'added'
  | 'removed'
  | 'renamed'
  | 'moved'
  | 'reordered'
  | 'edited'
  | 'hidden'
  | 'shown'

export interface SiteChange {
  /** Stable key, unique within one diff result. */
  key: string
  scope: ChangeScope
  kind: ChangeKind
  label: string
  pageSlug?: string
  pageTitle?: string
  sectionId?: string
  /** Short "what changed" for the change list, e.g. "Hero · Title". */
  detail?: string
}

const SITE_BLOCK_LABELS: Record<string, string> = {
  business: 'Business details',
  theme: 'Site design',
  footer: 'Footer',
  popup: 'Popup',
  popups: 'Popups',
  seo: 'Search settings',
  faviconUrl: 'Favicon',
  shell: 'Header',
  nav: 'Navigation',
  offeringsDisplay: 'Offering display',
  tracking: 'Tracking',
  enquiries: 'Enquiries',
  maintenance: 'Maintenance mode',
  credits: 'NotioX credit',
  embedding: 'Embedding',
}

/**
 * Diff two normalised site documents. Ordering follows the document so the change
 * list reads top-to-bottom the way the site does: site-level blocks, then pages in
 * order, then sections in order.
 *
 * Section content is compared as a whole rather than field by field: the builder
 * edits one section at a time, and a per-field diff would turn a single typed
 * sentence into a dozen rows.
 */
export function diffSiteConfig(before: SiteConfig | null, after: SiteConfig): SiteChange[] {
  if (!before) {
    return [
      {
        key: 'site:created',
        scope: 'site',
        kind: 'added',
        label: 'Storefront created',
      },
    ]
  }

  const changes: SiteChange[] = []

  for (const key of Object.keys(SITE_BLOCK_LABELS)) {
    const left = (before as unknown as Record<string, unknown>)[key]
    const right = (after as unknown as Record<string, unknown>)[key]
    if (!deepEqual(left, right)) {
      changes.push({
        key: `site:${key}`,
        scope: 'site',
        kind: 'edited',
        label: SITE_BLOCK_LABELS[key]!,
      })
    }
  }

  const beforePages = new Map(before.pages.map((page) => [page.slug, page]))
  const afterPages = new Map(after.pages.map((page) => [page.slug, page]))

  for (const page of after.pages) {
    const prior = beforePages.get(page.slug)
    if (!prior) {
      changes.push({
        key: `page:${page.slug}:added`,
        scope: 'page',
        kind: 'added',
        label: page.title,
        pageSlug: page.slug,
        pageTitle: page.title,
      })
      continue
    }
    if (prior.title !== page.title) {
      changes.push({
        key: `page:${page.slug}:renamed`,
        scope: 'page',
        kind: 'renamed',
        label: page.title,
        pageSlug: page.slug,
        pageTitle: page.title,
        detail: `Renamed from “${prior.title}”`,
      })
    }
    if (prior.showInNav !== page.showInNav) {
      changes.push({
        key: `page:${page.slug}:nav`,
        scope: 'page',
        kind: page.showInNav ? 'shown' : 'hidden',
        label: page.title,
        pageSlug: page.slug,
        pageTitle: page.title,
        detail: page.showInNav ? 'Shown in the menu' : 'Hidden from the menu',
      })
    }
    if (!deepEqual(prior.seo, page.seo)) {
      changes.push({
        key: `page:${page.slug}:seo`,
        scope: 'page',
        kind: 'edited',
        label: page.title,
        pageSlug: page.slug,
        pageTitle: page.title,
        detail: 'Search settings',
      })
    }
    changes.push(...diffSections(page, prior.sections))
  }

  for (const page of before.pages) {
    if (afterPages.has(page.slug)) continue
    changes.push({
      key: `page:${page.slug}:removed`,
      scope: 'page',
      kind: 'removed',
      label: page.title,
      pageSlug: page.slug,
      pageTitle: page.title,
    })
  }

  const beforeOrder = before.pages.map((page) => page.slug)
  const afterOrder = after.pages.map((page) => page.slug)
  const survivingBefore = beforeOrder.filter((slug) => afterPages.has(slug))
  const survivingAfter = afterOrder.filter((slug) => beforePages.has(slug))
  if (!deepEqual(survivingBefore, survivingAfter)) {
    changes.push({
      key: 'pages:reordered',
      scope: 'site',
      kind: 'reordered',
      label: 'Page order',
    })
  }

  const beforeHome = before.pages.find((page) => page.isHome)?.slug
  const afterHome = after.pages.find((page) => page.isHome)?.slug
  if (beforeHome !== afterHome) {
    const title = after.pages.find((page) => page.isHome)?.title ?? ''
    changes.push({
      key: 'pages:home',
      scope: 'site',
      kind: 'edited',
      label: 'Landing page',
      detail: title ? `Now ${title}` : undefined,
    })
  }

  return changes
}

function diffSections(page: Page, beforeSections: Section[]): SiteChange[] {
  const changes: SiteChange[] = []
  const beforeById = new Map(beforeSections.map((section) => [section.id, section]))
  const afterById = new Map(page.sections.map((section) => [section.id, section]))

  for (const section of page.sections) {
    const prior = beforeById.get(section.id)
    const name = sectionLabel(section)
    const base = {
      sectionId: section.id,
      pageSlug: page.slug,
      pageTitle: page.title,
    }
    if (!prior) {
      changes.push({
        key: `section:${page.slug}:${section.id}:added`,
        scope: 'section',
        kind: 'added',
        label: name,
        ...base,
      })
      continue
    }
    if (prior.hidden !== section.hidden) {
      changes.push({
        key: `section:${page.slug}:${section.id}:hidden`,
        scope: 'section',
        kind: section.hidden ? 'hidden' : 'shown',
        label: name,
        ...base,
      })
      continue
    }
    if (prior.type !== section.type) {
      changes.push({
        key: `section:${page.slug}:${section.id}:type`,
        scope: 'section',
        kind: 'edited',
        label: name,
        detail: `Changed from ${prior.type}`,
        ...base,
      })
      continue
    }
    if (!deepEqual(prior, section)) {
      changes.push({
        key: `section:${page.slug}:${section.id}:edited`,
        scope: 'section',
        kind: 'edited',
        label: name,
        detail: sectionDetail(section),
        ...base,
      })
    }
  }

  for (const section of beforeSections) {
    if (afterById.has(section.id)) continue
    changes.push({
      key: `section:${page.slug}:${section.id}:removed`,
      scope: 'section',
      kind: 'removed',
      label: sectionLabel(section),
      pageSlug: page.slug,
      pageTitle: page.title,
      sectionId: section.id,
    })
  }

  const beforeOrder = beforeSections
    .map((section) => section.id)
    .filter((id) => afterById.has(id))
  const afterOrder = page.sections.map((section) => section.id).filter((id) => beforeById.has(id))
  if (!deepEqual(beforeOrder, afterOrder)) {
    changes.push({
      key: `sections:${page.slug}:reordered`,
      scope: 'page',
      kind: 'reordered',
      label: page.title,
      pageSlug: page.slug,
      pageTitle: page.title,
      detail: 'Section order',
    })
  }

  return changes
}

/** Display name for a section: its heading where it has one, else the type name. */
export function sectionLabel(section: Section): string {
  const heading = (section as { heading?: string; title?: string }).heading
  const title = (section as { title?: string }).title
  const text = (heading || title || '').trim()
  if (text) return text.length > 40 ? `${text.slice(0, 40).trimEnd()}…` : text
  return SECTION_NAMES[section.type] ?? section.type
}

const SECTION_NAMES: Record<Section['type'], string> = {
  hero: 'Hero',
  offerings: 'Offerings',
  category: 'Categories',
  timeline: 'Timeline',
  cta: 'Call to action',
  columns: 'Columns',
  imageText: 'Text and image',
  contact: 'Contact',
}

/** One-line "what this section is made of", used under the section name. */
export function sectionDetail(section: Section): string | undefined {
  switch (section.type) {
    case 'hero': {
      const parts = ['Hero']
      if (section.eyebrow) parts.push('eyebrow')
      const buttons = [section.primaryButton, section.secondaryButton].filter(Boolean).length
      if (buttons) parts.push(`${buttons} button${buttons === 1 ? '' : 's'}`)
      return parts.slice(1).join(', ') || undefined
    }
    case 'offerings':
      return section.selection.mode === 'selected'
        ? `${section.selection.ids.length} picked`
        : undefined
    case 'category':
      return section.categories?.length ? `${section.categories.length} categories` : undefined
    case 'timeline':
      return `${section.items.length} item${section.items.length === 1 ? '' : 's'}`
    case 'columns':
      return `${section.columns.length} column${section.columns.length === 1 ? '' : 's'}`
    default:
      return undefined
  }
}

/** "3 changes · Hero, Footer" — the label Omnify shows beside a save point. */
export function summariseChanges(changes: SiteChange[], max = 48): string {
  if (!changes.length) return 'No changes'
  const names = [...new Set(changes.map((change) => change.label))]
  const head = names.slice(0, 2).join(', ')
  const rest = names.length - 2
  const text = rest > 0 ? `${head} and ${rest} more` : head
  const count = `${changes.length} change${changes.length === 1 ? '' : 's'}`
  const summary = `${count} · ${text}`
  return summary.length > max ? `${summary.slice(0, max - 1).trimEnd()}…` : summary
}
