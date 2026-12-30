import { knownSectionType } from '~/lib/assistant-reply'
import {
  FONT_OPTIONS,
  SITE_COLOR_KEYS,
  SITE_PALETTES,
  defaultPage,
  defaultSection,
  pageSlugify,
  reindexPages,
  sanitizeSiteConfig,
  uniquePageSlug,
  type Section,
  type SectionType,
  type SiteColorKey,
  type SiteConfig,
  type SitePopup,
} from '~/lib/site-config'

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

export interface SiteAssistantEdits {
  paletteId?: string
  themeId?: string
  colors?: Partial<Record<SiteColorKey, string>>
  headingFont?: string
  bodyFont?: string
  radius?: string
  faviconUrl?: string
  logoUrl?: string
  shareImageUrl?: string
  businessName?: string
  tagline?: string
  popup?: Partial<Pick<SitePopup, 'enabled' | 'title' | 'description' | 'trigger' | 'delaySeconds'>>
  addPages?: { title: string }[]
  updatePages?: { page?: string; title?: string; showInNav?: boolean }[]
  removePages?: { page?: string }[]
  sections?: {
    page?: string
    sectionId?: string
    type?: string
    title?: string
    heading?: string
    subtitle?: string
    subheading?: string
    body?: string
    description?: string
    code?: string
    copyLabel?: string
    textColor?: string
    backgroundColor?: string
    align?: 'left' | 'center'
    fontFamily?: string
    headingSize?: string
    height?: string
  }[]
  addSections?: {
    page?: string
    type?: string
    title?: string
    heading?: string
    subtitle?: string
    body?: string
    code?: string
    copyLabel?: string
  }[]
  removeSections?: { page?: string; sectionId?: string; type?: string }[]
}

function hex(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return HEX.test(trimmed) ? trimmed : null
}

function shortText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, max)
}

function fontValue(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const known = FONT_OPTIONS.find((font) => font.value === trimmed || font.label === trimmed)
  if (known) return known.value || null
  if (trimmed.length > 120) return null
  return trimmed
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') return [value]
  return []
}

function pageKeyFrom(edit: Record<string, unknown>): string | null {
  return shortText(edit.page, 80) || shortText(edit.pageTitle, 80) || shortText(edit.slug, 80)
}

function findPage(site: SiteConfig, pageKey: string | null) {
  if (!pageKey) return site.pages.find((entry) => entry.isHome) || site.pages[0]
  const key = pageKey
    .toLowerCase()
    .replace(/["“”']/g, '')
    .replace(/\s+page$/, '')
    .trim()
  const slug = pageSlugify(key)
  return site.pages.find(
    (entry) =>
      entry.slug === key ||
      entry.slug === slug ||
      entry.title.toLowerCase() === key ||
      entry.title.toLowerCase() === pageKey.toLowerCase(),
  )
}

function addSectionToPage(
  page: SiteConfig['pages'][number],
  type: SectionType,
  edit: Record<string, unknown>,
  notes: string[],
) {
  let section = defaultSection(type)
  section = patchSection(section, edit)
  page.sections = [...page.sections, section]
  notes.push(`Added a ${type} section to ${page.title}.`)
}

function sectionLabel(section: Section) {
  const record = section as Section & Record<string, unknown>
  const bits = [section.id, section.type]
  for (const key of ['title', 'heading', 'subtitle', 'subheading', 'body', 'description', 'code', 'copyLabel']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) bits.push(`${key}=${value.trim().slice(0, 90)}`)
  }
  return bits.join(' ')
}

const SIZES = ['xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const
const HEIGHTS = ['sm', 'md', 'lg', 'full'] as const

type TextKey = 'title' | 'heading' | 'subtitle' | 'subheading' | 'body' | 'description'

function patchSection(section: Section, edit: Record<string, unknown>): Section {
  const patched = { ...section } as Section & {
    title?: string
    heading?: string
    subtitle?: string
    subheading?: string
    body?: string
    description?: string
    code?: string
    copyLabel?: string
    height?: string
    typography?: Section['typography']
  }
  // Sections name the same line differently (a banner has a title, others a heading), so words
  // sent under the other name still land instead of being dropped.
  const put = (key: TextKey, other: TextKey, max: number) => {
    const own = shortText(edit[key], max)
    const borrowed = other in patched ? null : shortText(edit[other], max)
    const words = own || borrowed
    if (words && key in patched) patched[key] = words
  }
  put('title', 'heading', 120)
  put('heading', 'title', 120)
  put('subtitle', 'subheading', 240)
  put('subheading', 'subtitle', 240)
  put('body', 'description', 600)
  put('description', 'body', 400)
  if (patched.type === 'imageCode' && typeof edit.code === 'string') {
    patched.code = edit.code.trim().slice(0, 4000)
  }
  const copyLabel = shortText(edit.copyLabel, 40)
  if (copyLabel && patched.type === 'imageCode') patched.copyLabel = copyLabel
  const height = shortText(edit.height, 8)
  if (
    (height === 'sm' || height === 'md' || height === 'lg' || height === 'full') &&
    patched.type === 'hero'
  ) {
    patched.height = height
  }
  const textColor = hex(edit.textColor)
  const backgroundColor = hex(edit.backgroundColor)
  const fontFamily = fontValue(edit.fontFamily)
  const align = edit.align === 'left' || edit.align === 'center' ? edit.align : undefined
  const headingSize = shortText(edit.headingSize, 4)
  if (textColor || backgroundColor || fontFamily || align || headingSize) {
    patched.typography = {
      ...(patched.typography || {}),
      ...(textColor ? { textColor } : {}),
      ...(backgroundColor ? { backgroundColor } : {}),
      ...(fontFamily ? { family: fontFamily } : {}),
      ...(align ? { align } : {}),
      ...(headingSize && SIZES.includes(headingSize as (typeof SIZES)[number])
        ? { headingSize: headingSize as (typeof SIZES)[number] }
        : {}),
    }
  }
  return patched
}

export function siteAssistantSummary(site: SiteConfig): string {
  const colors = site.theme.overrides?.colors || {}
  const fonts = site.theme.overrides?.fonts || {}
  const pages = site.pages.map((page) => {
    const sections = page.sections.map((section) => sectionLabel(section)).join('; ')
    return `- ${page.slug} (${page.title})${page.isHome ? ' home' : ''}: ${sections || 'no sections'}`
  })
  return [
    `Business: ${site.business.name}`,
    `Tagline: ${site.business.tagline || '(none)'}`,
    `Logo: ${site.business.logoUrl || '(none)'}`,
    `Favicon: ${site.faviconUrl || '(falls back to the logo)'}`,
    `Share image: ${site.seo?.imageUrl || '(none)'}`,
    `Theme: ${site.theme.id}`,
    `Colours: ${SITE_COLOR_KEYS.map((key) => `${key}=${colors[key] || 'theme'}`).join(', ')}`,
    `Fonts: heading=${fonts.heading || 'theme'}, body=${fonts.body || 'theme'}`,
    `Radius: ${site.theme.overrides?.radius || 'theme'}`,
    `Pop-up: ${site.popup?.enabled ? 'on' : 'off'} “${site.popup?.title || ''}”`,
    'Pages:',
    ...pages,
    `Palettes: ${SITE_PALETTES.map((palette) => `${palette.id} (${palette.name})`).join(', ')}`,
  ].join('\n')
}

export function applySiteAssistantEdits(
  site: SiteConfig,
  rawEdits: unknown,
  opts: { ownerSlug: string; businessName: string; contactEmail: string; timezone?: string },
): { site: SiteConfig; notes: string[] } {
  const edits = asRecord(rawEdits) as SiteAssistantEdits
  const notes: string[] = []
  let next: SiteConfig = {
    ...site,
    business: { ...site.business },
    theme: { ...site.theme, overrides: site.theme.overrides ? { ...site.theme.overrides } : undefined },
    pages: site.pages.map((page) => ({ ...page, sections: page.sections.map((section) => ({ ...section })) })),
    seo: { ...(site.seo || {}) },
    popup: site.popup ? { ...site.popup } : undefined,
  }

  const paletteId = shortText(edits.paletteId, 40)
  const palette = paletteId ? SITE_PALETTES.find((item) => item.id === paletteId) : undefined
  if (paletteId && !palette) notes.push(`There is no palette called ${paletteId}.`)
  if (palette) {
    next.theme.overrides = {
      ...next.theme.overrides,
      colors: { ...palette.colors },
    }
    notes.push(`Applied the ${palette.name} palette.`)
  }

  const themeId = shortText(edits.themeId, 40)
  if (themeId) {
    next.theme.id = themeId
    notes.push(`Set the theme to ${themeId}.`)
  }

  const colorEdits = asRecord(edits.colors)
  const colors = { ...(next.theme.overrides?.colors || {}) }
  let colorChanged = false
  for (const key of SITE_COLOR_KEYS) {
    const value = hex(colorEdits[key])
    if (!value) continue
    colors[key] = value
    colorChanged = true
  }
  if (colorChanged) {
    next.theme.overrides = { ...next.theme.overrides, colors }
    notes.push('Updated site colours.')
  }

  const headingFont = fontValue(edits.headingFont)
  const bodyFont = fontValue(edits.bodyFont)
  if (headingFont || bodyFont) {
    next.theme.overrides = {
      ...next.theme.overrides,
      fonts: {
        ...(next.theme.overrides?.fonts || {}),
        ...(headingFont ? { heading: headingFont } : {}),
        ...(bodyFont ? { body: bodyFont } : {}),
      },
    }
    notes.push('Updated typography.')
  }

  const radius = shortText(edits.radius, 16)
  if (radius) {
    next.theme.overrides = { ...next.theme.overrides, radius }
    notes.push(`Set corner radius to ${radius}.`)
  }

  const logoUrl = shortText(edits.logoUrl, 500)
  if (logoUrl) {
    next.business.logoUrl = logoUrl
    notes.push('Updated the business logo.')
  }
  const faviconUrl = shortText(edits.faviconUrl, 500)
  if (faviconUrl) {
    next.faviconUrl = faviconUrl
    notes.push('Updated the favicon.')
  }
  const shareImageUrl = shortText(edits.shareImageUrl, 500)
  if (shareImageUrl) {
    next.seo = { ...next.seo, imageUrl: shareImageUrl }
    notes.push('Updated the share image.')
  }

  const businessName = shortText(edits.businessName, 80)
  if (businessName) {
    next.business.name = businessName
    notes.push('Updated the business name.')
  }
  const tagline = shortText(edits.tagline, 160)
  if (tagline) {
    next.business.tagline = tagline
    notes.push('Updated the tagline.')
  }

  const popupEdit = asRecord(edits.popup)
  if (Object.keys(popupEdit).length) {
    const popup: SitePopup = next.popup ?? {
      enabled: false,
      title: '',
      description: '',
      trigger: 'delay',
      delaySeconds: 5,
      frequency: 'once-per-visitor',
      dismissible: true,
    }
    if (typeof popupEdit.enabled === 'boolean') popup.enabled = popupEdit.enabled
    const title = shortText(popupEdit.title, 80)
    if (title) popup.title = title
    const description = shortText(popupEdit.description, 240)
    if (description) popup.description = description
    if (popupEdit.trigger === 'load' || popupEdit.trigger === 'delay') popup.trigger = popupEdit.trigger
    if (typeof popupEdit.delaySeconds === 'number' && Number.isFinite(popupEdit.delaySeconds)) {
      popup.delaySeconds = Math.min(120, Math.max(0, Math.round(popupEdit.delaySeconds)))
    }
    next.popup = popup
    notes.push(popup.enabled ? 'Updated the pop-up.' : 'Turned the pop-up off.')
  }

  const addPages = asList(edits.addPages)
  for (const item of addPages.slice(0, 5)) {
    const title = shortText(asRecord(item).title, 60)
    if (!title) continue
    const page = defaultPage(uniquePageSlug(title, next.pages), title, next.pages.length, false)
    next.pages = reindexPages([...next.pages, page])
    notes.push(`Added the page “${page.title}”.`)
  }

  const updatePages = asList(edits.updatePages)
  for (const item of updatePages.slice(0, 5)) {
    const edit = asRecord(item)
    const key = pageKeyFrom(edit)
    const page = key ? findPage(next, key) : undefined
    if (!page) {
      notes.push(`Could not find the page ${key || ''}.`.trim())
      continue
    }
    const title = shortText(edit.title, 60)
    const showInNav = typeof edit.showInNav === 'boolean' ? edit.showInNav : page.showInNav
    const slug = title ? uniquePageSlug(title, next.pages, page.slug) : page.slug
    next.pages = reindexPages(
      next.pages.map((entry) =>
        entry.slug === page.slug ? { ...entry, title: title || entry.title, slug, showInNav } : entry,
      ),
    )
    if (title) notes.push(`Renamed the page “${page.title}” to “${title}”.`)
    else if (showInNav !== page.showInNav) {
      notes.push(showInNav ? `Showing “${page.title}” in the menu.` : `Hid “${page.title}” from the menu.`)
    }
  }

  const removePages = asList(edits.removePages)
  for (const item of removePages.slice(0, 5)) {
    const key = pageKeyFrom(asRecord(item))
    const page = key ? findPage(next, key) : undefined
    if (!page) {
      notes.push(`Could not find the page ${key || ''}.`.trim())
      continue
    }
    if (next.pages.length <= 1) {
      notes.push('The last page cannot be deleted.')
      continue
    }
    const remaining = next.pages.filter((entry) => entry.slug !== page.slug)
    next.pages = reindexPages(remaining, page.isHome ? remaining[0]?.slug : undefined)
    notes.push(
      page.isHome
        ? `Deleted the page “${page.title}”. “${remaining[0]?.title}” is now the home page.`
        : `Deleted the page “${page.title}”.`,
    )
  }

  const addSections = asList(edits.addSections)
  for (const item of addSections.slice(0, 5)) {
    const edit = asRecord(item)
    const type = knownSectionType(edit.type)
    if (!type) {
      notes.push('That section type is not available.')
      continue
    }
    const pageKey = pageKeyFrom(edit)
    const page = findPage(next, pageKey)
    if (!page) {
      notes.push(`Could not find the page ${pageKey || ''}.`.trim())
      continue
    }
    addSectionToPage(page, type, edit, notes)
  }

  const removeSections = asList(edits.removeSections)
  for (const item of removeSections.slice(0, 5)) {
    const edit = asRecord(item)
    const pageKey = pageKeyFrom(edit)
    const page = findPage(next, pageKey)
    if (!page) {
      notes.push(`Could not find the page ${pageKey || ''}.`.trim())
      continue
    }
    const sectionId = shortText(edit.sectionId, 40)
    const type = knownSectionType(edit.type)
    if (!sectionId && !type) {
      notes.push(`Name the section to remove from ${page.title}.`)
      continue
    }
    const before = page.sections.length
    page.sections = page.sections.filter(
      (entry) => !((sectionId && entry.id === sectionId) || (!sectionId && type && entry.type === type)),
    )
    if (page.sections.length < before) notes.push(`Removed a section from ${page.title}.`)
    else notes.push(`Could not find that section on ${page.title}.`)
  }

  const sectionEdits = asList(edits.sections)
  for (const item of sectionEdits.slice(0, 8)) {
    const edit = asRecord(item)
    const pageKey = pageKeyFrom(edit)
    const page = findPage(next, pageKey)
    if (!page) {
      notes.push(`Could not find the page ${pageKey || ''}.`.trim())
      continue
    }
    const sectionId = shortText(edit.sectionId, 40)
    const type = knownSectionType(edit.type)
    const section = page.sections.find(
      (entry) => (sectionId && entry.id === sectionId) || (!sectionId && type && entry.type === type),
    )
    if (!section) {
      // A new page starts empty, so a typed section edit creates that section.
      if (!sectionId && type) {
        addSectionToPage(page, type, edit, notes)
        continue
      }
      notes.push(`Could not find that section on ${page.title}.`)
      continue
    }
    const patched = patchSection(section, edit)
    page.sections = page.sections.map((entry) => (entry.id === section.id ? patched : entry))
    notes.push(`Updated a section on ${page.title}.`)
  }

  return {
    site: sanitizeSiteConfig(next, opts),
    notes,
  }
}
