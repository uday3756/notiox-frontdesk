import {
  defaultPage,
  homePage,
  moveItem,
  newId,
  reindexPages,
  sortedPages,
  uniquePageSlug,
  type ColumnBlock,
  type LinkTarget,
  type Page,
  type Section,
  type SiteConfig,
  type TimelineItem,
} from '~/lib/site-config'

/** What the builder has open. `page` is the page's address, `part` a column or a step. */
export type SitePick =
  | { kind: 'page'; page: string }
  | { kind: 'section'; page: string; id: string; part?: string }
  | { kind: 'header' }
  | { kind: 'footer' }
  | { kind: 'popup' }
  | { kind: 'settings' }

const withPages = (site: SiteConfig, pages: Page[]): SiteConfig => ({ ...site, pages: reindexPages(pages) })

export const patchPage = (site: SiteConfig, slug: string, patch: Partial<Page>): SiteConfig => ({
  ...site,
  pages: site.pages.map((p) => (p.slug === slug ? { ...p, ...patch } : p)),
})

export const findSection = (site: SiteConfig, slug: string, id: string) =>
  site.pages.find((p) => p.slug === slug)?.sections.find((s) => s.id === id)

const withSections = (site: SiteConfig, slug: string, change: (sections: Section[]) => Section[]): SiteConfig => ({
  ...site,
  pages: site.pages.map((p) => (p.slug === slug ? { ...p, sections: change(p.sections) } : p)),
})

export const patchSection = (site: SiteConfig, slug: string, id: string, patch: Partial<Section>): SiteConfig =>
  withSections(site, slug, (all) => all.map((s) => (s.id === id ? ({ ...s, ...patch } as Section) : s)))

export const replaceSection = (site: SiteConfig, slug: string, next: Section): SiteConfig =>
  withSections(site, slug, (all) => all.map((s) => (s.id === next.id ? next : s)))

/** One column, or one step. */
export const patchPart = (site: SiteConfig, slug: string, id: string, part: string, patch: Partial<ColumnBlock> | Partial<TimelineItem>): SiteConfig =>
  withSections(site, slug, (all) =>
    all.map((s) => {
      if (s.id !== id) return s
      if (s.type === 'columns') return { ...s, columns: s.columns.map((c) => (c.id === part ? { ...c, ...(patch as Partial<ColumnBlock>) } : c)) }
      if (s.type === 'timeline') return { ...s, items: s.items.map((i) => (i.id === part ? { ...i, ...(patch as Partial<TimelineItem>) } : i)) }
      return s
    }),
  )

export const MAX_COLUMNS = 3

export function addPart(site: SiteConfig, slug: string, id: string): { site: SiteConfig; part: string } | null {
  const section = findSection(site, slug, id)
  if (section?.type === 'timeline') {
    const item: TimelineItem = { id: newId('item'), title: 'New step' }
    return { site: patchSection(site, slug, id, { items: [...section.items, item] }), part: item.id }
  }
  if (section?.type === 'columns' && section.columns.length < MAX_COLUMNS) {
    const column: ColumnBlock = { id: newId('col'), heading: `Column ${section.columns.length + 1}` }
    return { site: patchSection(site, slug, id, { columns: [...section.columns, column] }), part: column.id }
  }
  return null
}

/** The last step or column stays: a section of them needs one. */
export function removePart(site: SiteConfig, slug: string, id: string, part: string): SiteConfig {
  const section = findSection(site, slug, id)
  if (section?.type === 'timeline' && section.items.length > 1) return patchSection(site, slug, id, { items: section.items.filter((i) => i.id !== part) })
  if (section?.type === 'columns' && section.columns.length > 1) return patchSection(site, slug, id, { columns: section.columns.filter((c) => c.id !== part) })
  return site
}

export function movePart(site: SiteConfig, slug: string, id: string, part: string, by: -1 | 1): SiteConfig {
  const section = findSection(site, slug, id)
  if (section?.type === 'timeline') {
    const at = section.items.findIndex((i) => i.id === part)
    return patchSection(site, slug, id, { items: moveItem(section.items, at, at + by) })
  }
  if (section?.type === 'columns') {
    const at = section.columns.findIndex((c) => c.id === part)
    return patchSection(site, slug, id, { columns: moveItem(section.columns, at, at + by) })
  }
  return site
}

/* ---------------- sections ---------------- */

export const insertSection = (site: SiteConfig, slug: string, section: Section, at: number): SiteConfig =>
  withSections(site, slug, (all) => [...all.slice(0, at), section, ...all.slice(at)])

export const moveSection = (site: SiteConfig, slug: string, id: string, to: number): SiteConfig =>
  withSections(site, slug, (all) => moveItem(all, all.findIndex((s) => s.id === id), to))

export const removeSection = (site: SiteConfig, slug: string, id: string): SiteConfig =>
  withSections(site, slug, (all) => all.filter((s) => s.id !== id))

export function copySection(site: SiteConfig, slug: string, id: string): { site: SiteConfig; id: string } | null {
  const page = site.pages.find((p) => p.slug === slug)
  const at = page?.sections.findIndex((s) => s.id === id) ?? -1
  if (!page || at < 0) return null
  const copy = structuredClone(page.sections[at]!)
  copy.id = newId(copy.type)
  if (copy.type === 'timeline') copy.items = copy.items.map((i) => ({ ...i, id: newId('item') }))
  if (copy.type === 'columns') copy.columns = copy.columns.map((c) => ({ ...c, id: newId('col') }))
  return { site: insertSection(site, slug, copy, at + 1), id: copy.id }
}

export const setHidden = (site: SiteConfig, slug: string, id: string, hidden: boolean): SiteConfig =>
  patchSection(site, slug, id, { hidden: hidden || undefined })

/* ---------------- pages ---------------- */

export function addPage(site: SiteConfig, title: string): { site: SiteConfig; slug: string } {
  const pages = sortedPages(site)
  const name = title.trim() || 'New page'
  const slug = uniquePageSlug(name, pages)
  return { site: withPages(site, [...pages, defaultPage(slug, name, pages.length)]), slug }
}

/** Changes a page's address, and every button that points to it. */
export function setPageAddress(site: SiteConfig, from: string, wanted: string): { site: SiteConfig; slug: string } {
  const slug = uniquePageSlug(wanted, site.pages, from)
  if (slug === from) return { site, slug }
  const link = <T extends LinkTarget | undefined>(target: T): T =>
    target?.kind === 'page' && target.pageSlug === from ? { ...target, pageSlug: slug } : target
  const links = <T extends object>(holder: T, keys: string[]): T => {
    const row = holder as Record<string, unknown>
    const changed = keys.filter((k) => link(row[k] as LinkTarget | undefined) !== row[k])
    return changed.length ? { ...holder, ...Object.fromEntries(changed.map((k) => [k, link(row[k] as LinkTarget)])) } : holder
  }
  return {
    slug,
    site: {
      ...site,
      ...(site.footer ? { footer: { ...site.footer, links: site.footer.links.map((l) => link(l)) } } : {}),
      ...(site.popup ? { popup: links(site.popup, ['button']) } : {}),
      pages: site.pages.map((p) => ({
        ...p,
        ...(p.slug === from ? { slug } : {}),
        sections: p.sections.map((s) => {
          const next = links(s, ['primaryButton', 'secondaryButton'])
          return next.type === 'columns' ? { ...next, columns: next.columns.map((c) => links(c, ['button'])) } : next
        }),
      })),
    },
  }
}

export function removePage(site: SiteConfig, slug: string): SiteConfig {
  const pages = sortedPages(site)
  const left = pages.filter((p) => p.slug !== slug)
  if (!left.length || left.length === pages.length) return site
  const wasHome = homePage(site).slug === slug
  return { ...site, pages: reindexPages(left, wasHome ? left[0]!.slug : undefined) }
}

export function movePage(site: SiteConfig, slug: string, by: -1 | 1): SiteConfig {
  const pages = sortedPages(site)
  const at = pages.findIndex((p) => p.slug === slug)
  return withPages(site, moveItem(pages, at, at + by))
}

export const makeHome = (site: SiteConfig, slug: string): SiteConfig => ({
  ...site,
  pages: site.pages.map((p) => ({ ...p, isHome: p.slug === slug })),
})

/* ---------------- words typed in the preview ---------------- */

const WORDS = new Set(['eyebrow', 'title', 'subtitle', 'heading', 'subheading', 'body', 'note', 'signature', 'description', 'date', 'copyLabel'])
const LISTS = new Set(['highlights', 'bullets'])
const BUTTONS = new Set(['primaryButton', 'secondaryButton', 'button'])

/** Puts words typed in the preview into the draft. Only fields that hold words can be reached. */
export function setWords(site: SiteConfig, page: string, at: { id: string; part?: string }, field: string, index: number | undefined, value: string): SiteConfig {
  const section = findSection(site, page, at.id)
  if (!section) return site
  const parts: (ColumnBlock | TimelineItem)[] = section.type === 'columns' ? section.columns : section.type === 'timeline' ? section.items : []
  const holder = (at.part ? parts.find((p) => p.id === at.part) : section) as Record<string, unknown> | undefined
  if (!holder) return site
  const words = value.slice(0, 2000)
  let patch: Record<string, unknown> | null = null
  const [name, inner] = field.split('.') as [string, string | undefined]
  if (!inner && WORDS.has(name)) patch = { [name]: words }
  else if (LISTS.has(name) && index !== undefined) {
    const rows = Array.isArray(holder[name]) ? (holder[name] as string[]) : []
    if (index < rows.length) patch = { [name]: rows.map((row, i) => (i === index ? words : row)) }
  } else if (inner === 'label' && BUTTONS.has(name) && holder[name]) patch = { [name]: { ...(holder[name] as LinkTarget), label: words } }
  if (!patch) return site
  return at.part ? patchPart(site, page, at.id, at.part, patch) : patchSection(site, page, at.id, patch as Partial<Section>)
}
