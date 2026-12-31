/**
 * Storefront v2 — pages + sections.
 *
 * This is the builder-side mirror of `notio-teams/shared/schema.ts` v2 (see
 * `internal/storefront-section-schema.md`). The renderer is the authority: it
 * strips unknown keys and rejects invalid shapes, so every value we send must be
 * normalised here first.
 *
 * Two rules from that contract drive the whole file:
 *  1. `offerings` is never mutated by section edits — sections only hold ids.
 *  2. Section / item ids are generated once and never re-derived from text.
 */

import { isPublic } from '~/lib/offering-format'
import type { OwnerOffering, OfferingKind } from '~/lib/types'

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

export type SiteOfferingKind = '1v1' | 'class' | 'tutoring' | 'product'
export type SiteOfferingUnit = 'session' | 'class' | 'package' | 'item' | 'hour'
export type Size = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'
export type SiteColorKey =
  | 'background'
  | 'surface'
  | 'text'
  | 'muted'
  | 'primary'
  | 'primaryText'
  | 'accent'
  | 'border'

export type SectionType =
  | 'hero'
  | 'offerings'
  | 'category'
  | 'timeline'
  | 'cta'
  | 'columns'
  | 'imageText'
  | 'imageCode'
  | 'contact'

export interface Media {
  type: 'image' | 'video'
  url: string
  alt: string
  posterUrl?: string
}

export interface Typography {
  family?: string
  headingSize?: Size
  bodySize?: Size
  align?: 'left' | 'center'
  /** Per-section overrides; both fall back to the theme tokens when absent. */
  textColor?: string
  backgroundColor?: string
}

export interface LinkTarget {
  label: string
  kind: 'offering' | 'page' | 'url' | 'contact'
  offeringId?: string
  pageSlug?: string
  href?: string
  hash?: string
  newTab?: boolean
}

export interface TimelineItem {
  id: string
  date?: string
  title: string
  description?: string
  media?: Media
}

export interface ColumnBlock {
  id: string
  media?: Media
  heading?: string
  body?: string
  bullets?: string[]
  button?: LinkTarget
}

interface SectionCommon {
  id: string
  /** What the owner calls it in the builder. Never shown to visitors. */
  label?: string
  hidden?: boolean
  media?: Media
  typography?: Typography
}

export interface HeroSection extends SectionCommon {
  type: 'hero'
  eyebrow?: string
  title: string
  subtitle?: string
  overlay?: 'none' | 'light' | 'dark' | 'primary'
  height?: 'sm' | 'md' | 'lg' | 'full'
  align?: 'left' | 'center'
  primaryButton?: LinkTarget
  secondaryButton?: LinkTarget
  highlights?: string[]
}

export interface OfferingsSection extends SectionCommon {
  type: 'offerings'
  heading?: string
  subheading?: string
  selection: { mode: 'all' | 'selected'; ids: string[] }
  layout?: 'grid' | 'list'
  /** Desktop column count. */
  columns?: 1 | 2 | 3
  /** Tablet and mobile are fixed at one column by the renderer. */
  tabletColumns?: 1
  mobileColumns?: 1
  showPrice?: boolean
  emptyNote?: string
}

export interface CategorySection extends SectionCommon {
  type: 'category'
  heading?: string
  subheading?: string
  categories?: string[]
  columns?: 1 | 2 | 3
  showPrice?: boolean
  emptyNote?: string
}

export interface TimelineSection extends SectionCommon {
  type: 'timeline'
  heading?: string
  subheading?: string
  variant?: 'steps' | 'sessions'
  items: TimelineItem[]
}

export interface CtaSection extends SectionCommon {
  type: 'cta'
  heading: string
  body?: string
  primaryButton?: LinkTarget
  secondaryButton?: LinkTarget
  note?: string
  layout?: 'banner' | 'boxed'
}

export interface ColumnsSection extends SectionCommon {
  type: 'columns'
  heading?: string
  subheading?: string
  columns: ColumnBlock[]
  gap?: 'sm' | 'md' | 'lg'
}

export interface ImageTextSection extends SectionCommon {
  type: 'imageText'
  heading: string
  body?: string
  bullets?: string[]
  imagePosition?: 'left' | 'right'
  signature?: string
  primaryButton?: LinkTarget
}

export interface ImageCodeSection extends SectionCommon {
  type: 'imageCode'
  heading?: string
  code: string
  copyLabel?: string
}

export interface ContactSection extends SectionCommon {
  type: 'contact'
  heading?: string
  description?: string
  details?: { email?: string; phone?: string; address?: string; hours?: string[] }
  form?: {
    enabled: boolean
    fields?: Array<'name' | 'email' | 'message'>
    submitLabel?: string
    successMessage?: string
    submit?: { kind: 'mailto' | 'endpoint'; endpoint?: string }
  }
  primaryButton?: LinkTarget
}

export type Section =
  | HeroSection
  | OfferingsSection
  | CategorySection
  | TimelineSection
  | CtaSection
  | ColumnsSection
  | ImageTextSection
  | ImageCodeSection
  | ContactSection

export interface Page {
  slug: string
  title: string
  order: number
  isHome: boolean
  showInNav: boolean
  seo?: { title?: string; description?: string }
  sections: Section[]
}

export interface SiteOffering {
  id: string
  kind: SiteOfferingKind
  category?: string
  title: string
  summary: string
  detail?: string
  price: { amount: number; currency: string; unit: SiteOfferingUnit }
  durationMinutes?: number
  format?: string
  bullets: string[]
  badge?: string
  featured: boolean
  action: 'book' | 'inquire'
  /** First image is the card image; the rest fill the detail-page gallery. */
  images?: { url: string; alt: string }[]
  code?: string
  place?: string
  /** YYYY-MM-DD */
  startsOn?: string
  endsOn?: string
  term?: 'monthly' | 'fixed'
  plans?: SiteOfferingPlan[]
}

export interface SiteOfferingPlan {
  id: string
  name: string
  amount: number
  currency: string
  note?: string
}

export interface SiteFooter {
  note: string
  links: LinkTarget[]
  showContact: boolean
}

export interface SitePopup {
  enabled: boolean
  title: string
  description: string
  media?: Media
  button?: LinkTarget
  trigger: 'load' | 'delay'
  delaySeconds: number
  frequency: 'once-per-visitor' | 'every-visit'
  dismissible: boolean
}

export interface SiteThemeOverrides {
  colors?: Partial<Record<SiteColorKey, string>>
  fonts?: { heading?: string; body?: string }
  radius?: string
}

export interface SiteConfig {
  version: 2
  ownerSlug: string
  business: {
    name: string
    tagline: string
    logoText: string
    logoUrl?: string
    location: string
    contactEmail: string
    contactPhone: string
    timezone: string
  }
  theme: { id: string; overrides?: SiteThemeOverrides }
  pages: Page[]
  offerings: SiteOffering[]
  footer?: SiteFooter
  popup?: SitePopup
  /** Square icon for the browser tab; falls back to the logo when absent. */
  faviconUrl?: string
  seo?: { title?: string; description?: string; imageUrl?: string }
  /** Loaded by the public storefront only, never by the builder preview. */
  analytics?: { googleMeasurementId?: string }
}

export function isGaMeasurementId(value: string): boolean {
  return /^G-[A-Z0-9]{4,20}$/.test(value)
}

export interface ThemeSummary {
  id: string
  name: string
  description: string
}

/* ------------------------------------------------------------------ */
/* Constants                                                          */
/* ------------------------------------------------------------------ */

export const SECTION_TYPES: SectionType[] = [
  'hero',
  'offerings',
  'category',
  'timeline',
  'cta',
  'columns',
  'imageText',
  'imageCode',
  'contact',
]

export const SECTION_LABELS: Record<SectionType, string> = {
  hero: 'Top banner',
  offerings: 'Offerings',
  category: 'Offerings by group',
  timeline: 'Steps or timeline',
  cta: 'Call to action',
  columns: 'Columns',
  imageText: 'Picture and text',
  imageCode: 'Picture and code',
  contact: 'Contact',
}

export const SECTION_HINTS: Record<SectionType, string> = {
  hero: 'A big headline with buttons, over a picture or video.',
  offerings: 'Cards for what you offer. Each card opens its own page.',
  category: 'What you offer, sorted into groups.',
  timeline: 'Numbered steps, or a plan with dates.',
  cta: 'A band that asks people to do one thing.',
  columns: 'One to three blocks side by side.',
  imageText: 'A picture beside a few words. Good for “About me”.',
  imageCode: 'A code people can copy, such as a discount code.',
  contact: 'How to reach you, with a message form.',
}

/** What a section is called: the owner's own name for it, or what kind it is. */
export const sectionName = (section: Section) => section.label?.trim() || SECTION_LABELS[section.type]

export const SIZE_OPTIONS: Size[] = ['xs', 'sm', 'md', 'lg', 'xl', '2xl']

export const SIZE_LABELS: Record<Size, string> = {
  xs: 'XS',
  sm: 'Small',
  md: 'Medium',
  lg: 'Large',
  xl: 'Extra large',
  '2xl': 'Display',
}

/** CSS stacks offered per-section; free text is also accepted. */
export const FONT_OPTIONS: { label: string; value: string }[] = [
  { label: 'Theme default', value: '' },
  { label: 'Fraunces (serif)', value: '"Fraunces", "Iowan Old Style", Georgia, serif' },
  { label: 'Inter (sans)', value: '"Inter", ui-sans-serif, system-ui, sans-serif' },
  { label: 'Georgia (serif)', value: 'Georgia, "Times New Roman", serif' },
  { label: 'IBM Plex Sans', value: '"IBM Plex Sans", "Segoe UI", sans-serif' },
  { label: 'Libre Franklin', value: '"Libre Franklin", "Segoe UI", sans-serif' },
]

export const SITE_OFFERING_KINDS: SiteOfferingKind[] = ['1v1', 'class', 'tutoring', 'product']
export const SITE_OFFERING_UNITS: SiteOfferingUnit[] = [
  'session',
  'class',
  'package',
  'item',
  'hour',
]
export const SITE_COLOR_KEYS: SiteColorKey[] = [
  'background',
  'surface',
  'text',
  'muted',
  'primary',
  'primaryText',
  'accent',
  'border',
]

export const SITE_COLOR_LABELS: Record<SiteColorKey, string> = {
  background: 'Page background',
  surface: 'Cards and panels',
  text: 'Main text',
  muted: 'Secondary text',
  primary: 'Buttons',
  primaryText: 'Button text',
  accent: 'Accent',
  border: 'Borders',
}

export interface SitePalette {
  id: string
  name: string
  description: string
  colors: Record<SiteColorKey, string>
}

/** One-click palettes for coaching and clinic sites. Owners can still edit each colour. */
export const SITE_PALETTES: SitePalette[] = [
  {
    id: 'warm-paper',
    name: 'Warm paper',
    description: 'Soft cream and ink, for coaching studios.',
    colors: {
      background: '#fbf7f2',
      surface: '#ffffff',
      text: '#1f1a17',
      muted: '#6f675f',
      primary: '#9a4d32',
      primaryText: '#fffaf6',
      accent: '#c4a484',
      border: '#e7ddd2',
    },
  },
  {
    id: 'calm-clinic',
    name: 'Calm clinic',
    description: 'Quiet blue and white, for clinics.',
    colors: {
      background: '#f4f8fb',
      surface: '#ffffff',
      text: '#163044',
      muted: '#5d7384',
      primary: '#1f6f8b',
      primaryText: '#f7fcfe',
      accent: '#7eb6c9',
      border: '#d5e3ea',
    },
  },
  {
    id: 'soft-sage',
    name: 'Soft sage',
    description: 'Green and warm grey, for education coaches.',
    colors: {
      background: '#f5f7f3',
      surface: '#ffffff',
      text: '#1c2820',
      muted: '#5f6d64',
      primary: '#2f6b4f',
      primaryText: '#f6fbf8',
      accent: '#b7c9a8',
      border: '#dce4d8',
    },
  },
  {
    id: 'deep-ink',
    name: 'Deep ink',
    description: 'Dark ground with a clear light button.',
    colors: {
      background: '#14181d',
      surface: '#1d242c',
      text: '#f4f1ea',
      muted: '#b7c0c8',
      primary: '#e7c27a',
      primaryText: '#1a140c',
      accent: '#8fb4c4',
      border: '#2c3640',
    },
  },
]

export const SITE_KIND_LABELS: Record<SiteOfferingKind, string> = {
  '1v1': '1:1 session',
  class: 'Group class',
  tutoring: 'Tutoring',
  product: 'Product',
}

/** Mirrors `/api/themes`; used when that call is unavailable. */
export const FALLBACK_THEMES: ThemeSummary[] = [
  { id: 'default', name: 'Default — warm studio', description: 'Editorial serif on warm paper.' },
  { id: 'clinic', name: 'Clinic — calm blue', description: 'Sans-serif, list-forward offerings.' },
]

export const RESERVED_SLUGS = new Set([
  'sandbox',
  'site',
  's',
  'api',
  'admin',
  'themes',
  'new',
])

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/* ------------------------------------------------------------------ */
/* Ids                                                                */
/* ------------------------------------------------------------------ */

export function newId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `${prefix}-${rand}`
}

/* ------------------------------------------------------------------ */
/* Slugs                                                              */
/* ------------------------------------------------------------------ */

export function slugify(input: string): string {
  const base = (input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '')
  if (base.length < 2) return ''
  return base
}

export function ownerSlugify(input: string): string {
  const base = slugify(input)
  if (!base) return ''
  return RESERVED_SLUGS.has(base) ? `${base}-site` : base
}

/** Page slugs are URL segments under the owner slug, so reserved words are fine. */
export function pageSlugify(input: string): string {
  const base = slugify(input)
  return base || 'page'
}

export function uniquePageSlug(desired: string, pages: Page[], ignoreSlug?: string): string {
  const base = pageSlugify(desired)
  const taken = new Set(pages.filter((p) => p.slug !== ignoreSlug).map((p) => p.slug))
  if (!taken.has(base)) return base
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base}-${n}`
    if (!taken.has(candidate)) return candidate
  }
  return `${base}-${newId('p').slice(2, 6)}`
}

/** Stable 4-char suffix so two owners with the same business name can coexist. */
export function slugSuffix(seed: string): string {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  }
  return hash.toString(36).padStart(4, '0').slice(-4)
}

export function preferredSlugs(businessName: string, email: string, seed: string): string[] {
  const fromName = ownerSlugify(businessName)
  const fromEmail = ownerSlugify((email || '').split('@')[0] || '')
  const base = fromName || fromEmail || 'owner'
  const candidates = [base, `${base}-${slugSuffix(seed)}`]
  for (let n = 2; n <= 9; n += 1) candidates.push(`${base}-${n}`)
  return [...new Set(candidates.map((c) => c.slice(0, 64).replace(/-+$/g, '')))].filter(
    (c) => c.length >= 2,
  )
}

/* ------------------------------------------------------------------ */
/* Small coercions                                                    */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function required(value: unknown, fallback: string): string {
  return text(value) || fallback
}

function list(value: unknown, max = 24): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => text(item))
    .filter(Boolean)
    .slice(0, max)
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const raw = text(value) as T
  return allowed.includes(raw) ? raw : fallback
}

function optionalOneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  const raw = text(value) as T
  return allowed.includes(raw) ? raw : undefined
}

function money(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(text(value))
  return Number.isFinite(num) && num >= 0 ? num : fallback
}

function positiveInt(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : Number(text(value))
  return Number.isInteger(num) && num > 0 ? num : undefined
}

function isoCurrency(value: unknown, fallback = 'INR'): string {
  const raw = text(value).toUpperCase()
  return /^[A-Z]{3}$/.test(raw) ? raw : fallback
}

function columns1to3(value: unknown): 1 | 2 | 3 {
  const num = Number(value)
  return num === 1 ? 1 : num === 2 ? 2 : 3
}

export function initials(input: string): string {
  const parts = (input || '')
    .split(/[\s-]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (!parts.length) return 'FD'
  const first = parts[0]!.charAt(0)
  const second = parts.length > 1 ? parts[1]!.charAt(0) : parts[0]!.charAt(1) || ''
  return `${first}${second}`.toUpperCase()
}

/* ------------------------------------------------------------------ */
/* Normalisation                                                      */
/* ------------------------------------------------------------------ */

function media(value: unknown): Media | undefined {
  const raw = asRecord(value)
  const url = text(raw.url)
  if (!url) return undefined
  const type = oneOf(raw.type, ['image', 'video'] as const, 'image')
  const posterUrl = text(raw.posterUrl)
  return {
    type,
    url,
    alt: text(raw.alt),
    ...(type === 'video' && posterUrl ? { posterUrl } : {}),
  }
}

function typography(value: unknown): Typography | undefined {
  const raw = asRecord(value)
  const family = text(raw.family)
  const headingSize = optionalOneOf(raw.headingSize, SIZE_OPTIONS)
  const bodySize = optionalOneOf(raw.bodySize, SIZE_OPTIONS)
  const align = optionalOneOf(raw.align, ['left', 'center'] as const)
  const textColor = text(raw.textColor)
  const backgroundColor = text(raw.backgroundColor)
  if (!family && !headingSize && !bodySize && !align && !textColor && !backgroundColor) {
    return undefined
  }
  return {
    ...(family ? { family } : {}),
    ...(headingSize ? { headingSize } : {}),
    ...(bodySize ? { bodySize } : {}),
    ...(align ? { align } : {}),
    ...(textColor ? { textColor } : {}),
    ...(backgroundColor ? { backgroundColor } : {}),
  }
}

function themeOverrides(value: unknown): SiteThemeOverrides | undefined {
  const raw = asRecord(value)
  const colorsRaw = asRecord(raw.colors)
  const colors: Partial<Record<SiteColorKey, string>> = {}
  for (const key of SITE_COLOR_KEYS) {
    const color = text(colorsRaw[key])
    if (color) colors[key] = color
  }
  const fontsRaw = asRecord(raw.fonts)
  const fonts: { heading?: string; body?: string } = {}
  if (text(fontsRaw.heading)) fonts.heading = text(fontsRaw.heading)
  if (text(fontsRaw.body)) fonts.body = text(fontsRaw.body)
  const radius = text(raw.radius)
  if (!Object.keys(colors).length && !Object.keys(fonts).length && !radius) return undefined
  return {
    ...(Object.keys(colors).length ? { colors } : {}),
    ...(Object.keys(fonts).length ? { fonts } : {}),
    ...(radius ? { radius } : {}),
  }
}

export interface LinkTargetContext {
  knownOfferingIds?: Set<string>
  pageSlugs?: Set<string>
}

function linkTargetOrDefaults(value: unknown, fallbackLabel: string): LinkTarget | undefined {
  const raw = asRecord(value)
  const label = text(raw.label)
  const kindRaw = text(raw.kind)
  if (!label && !kindRaw && !text(raw.href) && !text(raw.offeringId) && !text(raw.pageSlug)) {
    return undefined
  }
  const kind = oneOf(kindRaw, ['offering', 'page', 'url', 'contact'] as const, 'url')
  const hash = text(raw.hash)
  const newTab = raw.newTab === true
  if (kind === 'offering') {
    const offeringId = text(raw.offeringId)
    if (!offeringId) return undefined
    return { label: required(label, fallbackLabel), kind, offeringId, ...(hash ? { hash } : {}) }
  }
  if (kind === 'page') {
    const pageSlug = text(raw.pageSlug)
    if (!pageSlug) return undefined
    return { label: required(label, fallbackLabel), kind, pageSlug, ...(hash ? { hash } : {}) }
  }
  if (kind === 'contact') {
    return { label: required(label, fallbackLabel), kind, ...(hash ? { hash } : {}) }
  }
  const href = text(raw.href)
  if (!href) return undefined
  return {
    label: required(label, fallbackLabel),
    kind: 'url',
    href,
    ...(newTab ? { newTab } : {}),
  }
}

function heroSection(raw: Record<string, unknown>, id: string): HeroSection {
  return {
    id,
    type: 'hero',
    title: required(raw.title, 'Welcome'),
    ...commonOut(raw),
    ...(text(raw.eyebrow) ? { eyebrow: text(raw.eyebrow) } : {}),
    ...(text(raw.subtitle) ? { subtitle: text(raw.subtitle) } : {}),
    ...(optionalOneOf(raw.overlay, ['none', 'light', 'dark', 'primary'] as const)
      ? { overlay: optionalOneOf(raw.overlay, ['none', 'light', 'dark', 'primary'] as const) }
      : {}),
    ...(optionalOneOf(raw.height, ['sm', 'md', 'lg', 'full'] as const)
      ? { height: optionalOneOf(raw.height, ['sm', 'md', 'lg', 'full'] as const) }
      : {}),
    ...(optionalOneOf(raw.align, ['left', 'center'] as const)
      ? { align: optionalOneOf(raw.align, ['left', 'center'] as const) }
      : {}),
    ...(linkTargetOrDefaults(raw.primaryButton, 'Book / Inquire')
      ? { primaryButton: linkTargetOrDefaults(raw.primaryButton, 'Book / Inquire') }
      : {}),
    ...(linkTargetOrDefaults(raw.secondaryButton, 'Learn more')
      ? { secondaryButton: linkTargetOrDefaults(raw.secondaryButton, 'Learn more') }
      : {}),
    ...(list(raw.highlights, 8).length ? { highlights: list(raw.highlights, 8) } : {}),
  } as HeroSection
}

function offeringsSection(raw: Record<string, unknown>, id: string): OfferingsSection {
  const selection = asRecord(raw.selection)
  const mode = oneOf(selection.mode, ['all', 'selected'] as const, 'all')
  const ids = mode === 'selected' ? list(selection.ids, 200) : []
  return {
    id,
    type: 'offerings',
    selection: { mode, ids },
    ...commonOut(raw),
    ...(text(raw.heading) ? { heading: text(raw.heading) } : {}),
    ...(text(raw.subheading) ? { subheading: text(raw.subheading) } : {}),
    layout: oneOf(raw.layout, ['grid', 'list'] as const, 'grid'),
    columns: columns1to3(raw.columns ?? 3),
    tabletColumns: 1,
    mobileColumns: 1,
    showPrice: raw.showPrice !== false,
    ...(text(raw.emptyNote) ? { emptyNote: text(raw.emptyNote) } : {}),
  } as OfferingsSection
}

function categorySection(raw: Record<string, unknown>, id: string): CategorySection {
  return {
    id,
    type: 'category',
    ...commonOut(raw),
    ...(text(raw.heading) ? { heading: text(raw.heading) } : {}),
    ...(text(raw.subheading) ? { subheading: text(raw.subheading) } : {}),
    categories: list(raw.categories, 24),
    columns: columns1to3(raw.columns ?? 3),
    showPrice: raw.showPrice !== false,
    ...(text(raw.emptyNote) ? { emptyNote: text(raw.emptyNote) } : {}),
  } as CategorySection
}

function timelineSection(raw: Record<string, unknown>, id: string): TimelineSection {
  const items = Array.isArray(raw.items) ? raw.items : []
  const cleaned: TimelineItem[] = items
    .map((item, index) => {
      const row = asRecord(item)
      const title = text(row.title)
      if (!title) return null
      const itemMedia = media(row.media)
      return {
        id: required(row.id, `${id}-item-${index + 1}`),
        title,
        ...(text(row.date) ? { date: text(row.date) } : {}),
        ...(text(row.description) ? { description: text(row.description) } : {}),
        ...(itemMedia ? { media: itemMedia } : {}),
      }
    })
    .filter((item): item is TimelineItem => item !== null)
  return {
    id,
    type: 'timeline',
    variant: oneOf(raw.variant, ['steps', 'sessions'] as const, 'steps'),
    items: cleaned.length ? cleaned : [{ id: `${id}-item-1`, title: 'First step' }],
    ...commonOut(raw),
    ...(text(raw.heading) ? { heading: text(raw.heading) } : {}),
    ...(text(raw.subheading) ? { subheading: text(raw.subheading) } : {}),
  } as TimelineSection
}

function ctaSection(raw: Record<string, unknown>, id: string): CtaSection {
  return {
    id,
    type: 'cta',
    heading: required(raw.heading, 'Ready to start?'),
    layout: oneOf(raw.layout, ['banner', 'boxed'] as const, 'banner'),
    ...commonOut(raw),
    ...(text(raw.body) ? { body: text(raw.body) } : {}),
    ...(linkTargetOrDefaults(raw.primaryButton, 'Book / Inquire')
      ? { primaryButton: linkTargetOrDefaults(raw.primaryButton, 'Book / Inquire') }
      : {}),
    ...(linkTargetOrDefaults(raw.secondaryButton, 'Learn more')
      ? { secondaryButton: linkTargetOrDefaults(raw.secondaryButton, 'Learn more') }
      : {}),
    ...(text(raw.note) ? { note: text(raw.note) } : {}),
  } as CtaSection
}

function columnsSection(raw: Record<string, unknown>, id: string): ColumnsSection {
  const rows = Array.isArray(raw.columns) ? raw.columns.slice(0, 3) : []
  const cleaned: ColumnBlock[] = rows.map((item, index) => {
    const row = asRecord(item)
    const colMedia = media(row.media)
    const button = linkTargetOrDefaults(row.button, 'Learn more')
    const bullets = list(row.bullets, 8)
    return {
      id: required(row.id, `${id}-col-${index + 1}`),
      ...(colMedia ? { media: colMedia } : {}),
      ...(text(row.heading) ? { heading: text(row.heading) } : {}),
      ...(text(row.body) ? { body: text(row.body) } : {}),
      ...(bullets.length ? { bullets } : {}),
      ...(button ? { button } : {}),
    }
  })
  return {
    id,
    type: 'columns',
    columns: cleaned.length ? cleaned : [{ id: `${id}-col-1`, heading: 'Column' }],
    gap: oneOf(raw.gap, ['sm', 'md', 'lg'] as const, 'md'),
    ...commonOut(raw),
    ...(text(raw.heading) ? { heading: text(raw.heading) } : {}),
    ...(text(raw.subheading) ? { subheading: text(raw.subheading) } : {}),
  } as ColumnsSection
}

function imageTextSection(raw: Record<string, unknown>, id: string): ImageTextSection {
  const bullets = list(raw.bullets, 10)
  return {
    id,
    type: 'imageText',
    heading: required(raw.heading, 'About us'),
    imagePosition: oneOf(raw.imagePosition, ['left', 'right'] as const, 'left'),
    ...commonOut(raw),
    ...(text(raw.body) ? { body: text(raw.body) } : {}),
    ...(bullets.length ? { bullets } : {}),
    ...(text(raw.signature) ? { signature: text(raw.signature) } : {}),
    ...(linkTargetOrDefaults(raw.primaryButton, 'Learn more')
      ? { primaryButton: linkTargetOrDefaults(raw.primaryButton, 'Learn more') }
      : {}),
  } as ImageTextSection
}

function clipped(value: unknown, max: number): string {
  return text(value).slice(0, max)
}

function imageCodeSection(raw: Record<string, unknown>, id: string): ImageCodeSection {
  const heading = clipped(raw.heading, 120)
  const copyLabel = clipped(raw.copyLabel, 40)
  return {
    id,
    type: 'imageCode',
    code: clipped(raw.code, 4000),
    copyLabel: copyLabel || 'Copy code',
    ...commonOut(raw),
    ...(heading ? { heading } : {}),
  } as ImageCodeSection
}

function contactSection(raw: Record<string, unknown>, id: string): ContactSection {
  const detailsRaw = asRecord(raw.details)
  const formRaw = asRecord(raw.form)
  const submitRaw = asRecord(formRaw.submit)
  const fields = Array.isArray(formRaw.fields)
    ? formRaw.fields
        .map((f) => oneOf(f, ['name', 'email', 'message'] as const, 'message'))
        .filter((f, i, all) => all.indexOf(f) === i)
    : (['name', 'email', 'message'] as const)
  const hours = list(detailsRaw.hours, 8)
  const submitKind = oneOf(submitRaw.kind, ['mailto', 'endpoint'] as const, 'mailto')
  const endpoint = text(submitRaw.endpoint)
  const details = {
    ...(text(detailsRaw.email) ? { email: text(detailsRaw.email) } : {}),
    ...(text(detailsRaw.phone) ? { phone: text(detailsRaw.phone) } : {}),
    ...(text(detailsRaw.address) ? { address: text(detailsRaw.address) } : {}),
    ...(hours.length ? { hours } : {}),
  }
  return {
    id,
    type: 'contact',
    ...commonOut(raw),
    ...(text(raw.heading) ? { heading: text(raw.heading) } : {}),
    ...(text(raw.description) ? { description: text(raw.description) } : {}),
    ...(Object.keys(details).length ? { details } : {}),
    form: {
      enabled: formRaw.enabled !== false,
      fields: fields.length ? [...fields] : ['name', 'email', 'message'],
      ...(text(formRaw.submitLabel) ? { submitLabel: text(formRaw.submitLabel) } : {}),
      ...(text(formRaw.successMessage)
        ? { successMessage: text(formRaw.successMessage) }
        : {}),
      submit:
        submitKind === 'endpoint' && endpoint
          ? { kind: 'endpoint', endpoint }
          : { kind: 'mailto' },
    },
    ...(linkTargetOrDefaults(raw.primaryButton, 'Book / Inquire')
      ? { primaryButton: linkTargetOrDefaults(raw.primaryButton, 'Book / Inquire') }
      : {}),
  } as ContactSection
}

function commonOut(raw: Record<string, unknown>) {
  const sectionMedia = media(raw.media)
  const type = typography(raw.typography)
  return {
    ...(text(raw.label) ? { label: text(raw.label).slice(0, 60) } : {}),
    ...(raw.hidden === true ? { hidden: true } : {}),
    ...(sectionMedia ? { media: sectionMedia } : {}),
    ...(type ? { typography: type } : {}),
  }
}

/** Builds one section from untrusted input, keeping its id when it has one. */
export function normalizeSection(
  value: unknown,
  fallbackId: string,
  fallbackType: SectionType = 'hero',
): Section {
  const raw = asRecord(value)
  const type = oneOf(raw.type, SECTION_TYPES, fallbackType)
  const id = required(raw.id, fallbackId).slice(0, 80)
  switch (type) {
    case 'hero':
      return heroSection(raw, id)
    case 'offerings':
      return offeringsSection(raw, id)
    case 'category':
      return categorySection(raw, id)
    case 'timeline':
      return timelineSection(raw, id)
    case 'cta':
      return ctaSection(raw, id)
    case 'columns':
      return columnsSection(raw, id)
    case 'imageText':
      return imageTextSection(raw, id)
    case 'imageCode':
      return imageCodeSection(raw, id)
    case 'contact':
      return contactSection(raw, id)
  }
}

export function normalizeSections(value: unknown): Section[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.map((item, index) => {
    const section = normalizeSection(item, `section-${index + 1}`)
    if (seen.has(section.id)) section.id = newId(section.type)
    seen.add(section.id)
    return section
  })
}

function normalizePage(value: unknown, index: number, slugTaken: Set<string>): Page {
  const raw = asRecord(value)
  let slug = pageSlugify(text(raw.slug) || text(raw.title) || `page-${index + 1}`)
  while (slugTaken.has(slug)) slug = `${slug}-${index + 1}-${newId('p').slice(2, 5)}`
  slugTaken.add(slug)
  const seoRaw = asRecord(raw.seo)
  return {
    slug,
    title: required(raw.title, `Page ${index + 1}`),
    order: Number.isFinite(Number(raw.order)) ? Math.max(0, Math.trunc(Number(raw.order))) : index,
    isHome: raw.isHome === true,
    showInNav: raw.showInNav !== false,
    ...(text(seoRaw.title) || text(seoRaw.description)
      ? {
          seo: {
            ...(text(seoRaw.title) ? { title: text(seoRaw.title) } : {}),
            ...(text(seoRaw.description) ? { description: text(seoRaw.description) } : {}),
          },
        }
      : {}),
    sections: normalizeSections(raw.sections),
  }
}

/** Exactly one home page, and `order` matches array position. */
export function normalizePages(value: unknown): Page[] {
  const rawPages = Array.isArray(value) ? value : []
  const slugTaken = new Set<string>()
  const pages = rawPages.map((item, index) => normalizePage(item, index, slugTaken))
  if (!pages.length) return [defaultPage('home', 'Home', 0, true)]
  const ordered = [...pages].sort((a, b) => a.order - b.order)
  const homeIndex = ordered.findIndex((p) => p.isHome)
  const homeAt = homeIndex >= 0 ? homeIndex : 0
  return ordered.map((page, index) => ({
    ...page,
    order: index,
    isHome: index === homeAt,
  }))
}

function normalizeOffering(value: unknown, index: number): SiteOffering {
  const raw = asRecord(value)
  const kind = oneOf(raw.kind, SITE_OFFERING_KINDS, 'class')
  const price = asRecord(raw.price)
  const bullets = list(raw.bullets, 8)
  const detail = text(raw.detail)
  const format = text(raw.format)
  const badge = text(raw.badge)
  const category = text(raw.category)
  const duration = positiveInt(raw.durationMinutes)
  const images = offeringImages(raw.images)
  const plans = offeringPlans(raw.plans)
  const code = text(raw.code)
  const place = text(raw.place)
  const startsOn = isoDate(raw.startsOn)
  const endsOn = isoDate(raw.endsOn)
  const term = optionalOneOf(raw.term, ['monthly', 'fixed'] as const)
  return {
    id: required(raw.id, `offering-${index + 1}`).slice(0, 120),
    kind,
    ...(category ? { category } : {}),
    title: required(raw.title, 'Offering'),
    summary: required(raw.summary, 'Details coming soon.'),
    ...(detail ? { detail } : {}),
    price: {
      amount: money(price.amount),
      currency: isoCurrency(price.currency),
      unit: oneOf(
        price.unit,
        SITE_OFFERING_UNITS,
        kind === 'class' ? 'class' : kind === 'product' ? 'item' : 'session',
      ),
    },
    ...(duration ? { durationMinutes: duration } : {}),
    ...(format ? { format } : {}),
    bullets,
    ...(badge ? { badge } : {}),
    featured: raw.featured === true,
    action: oneOf(raw.action, ['book', 'inquire'] as const, 'book'),
    ...(images.length ? { images } : {}),
    ...(code ? { code } : {}),
    ...(place ? { place } : {}),
    ...(startsOn ? { startsOn } : {}),
    ...(endsOn ? { endsOn } : {}),
    ...(term ? { term } : {}),
    ...(plans.length ? { plans } : {}),
  }
}

function isoDate(value: unknown): string | undefined {
  const raw = text(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : undefined
}

function offeringImages(value: unknown): { url: string; alt: string }[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      const row = asRecord(item)
      const url = text(row.url)
      return url ? { url, alt: text(row.alt) } : null
    })
    .filter((item): item is { url: string; alt: string } => item !== null)
    .slice(0, 12)
}

function offeringPlans(value: unknown): SiteOfferingPlan[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item): SiteOfferingPlan | null => {
      const row = asRecord(item)
      const id = text(row.id)
      const name = text(row.name)
      const amount = typeof row.amount === 'number' ? row.amount : Number(text(row.amount))
      const currency = text(row.currency).toUpperCase()
      if (!id || !name || !Number.isFinite(amount) || amount < 0 || !/^[A-Z]{3}$/.test(currency)) {
        return null
      }
      const note = text(row.note)
      return { id, name, amount, currency, ...(note ? { note } : {}) }
    })
    .filter((item): item is SiteOfferingPlan => item !== null)
    .slice(0, 24)
}

function normalizeFooter(value: unknown): SiteFooter | undefined {
  const raw = asRecord(value)
  if (!Object.keys(raw).length) return undefined
  const links = Array.isArray(raw.links)
    ? raw.links
        .map((link) => linkTargetOrDefaults(link, 'Link'))
        .filter((link): link is LinkTarget => Boolean(link))
        .slice(0, 6)
    : []
  return {
    note: text(raw.note),
    links,
    showContact: raw.showContact !== false,
  }
}

function normalizePopup(value: unknown): SitePopup | undefined {
  const raw = asRecord(value)
  if (!Object.keys(raw).length) return undefined
  const popupMedia = media(raw.media)
  const button = linkTargetOrDefaults(raw.button, 'Learn more')
  const delay = Number(raw.delaySeconds)
  return {
    enabled: raw.enabled === true,
    title: text(raw.title),
    description: text(raw.description),
    ...(popupMedia ? { media: popupMedia } : {}),
    ...(button ? { button } : {}),
    trigger: oneOf(raw.trigger, ['load', 'delay'] as const, 'delay'),
    delaySeconds: Number.isFinite(delay) ? Math.min(120, Math.max(0, Math.trunc(delay))) : 5,
    frequency: oneOf(
      raw.frequency,
      ['once-per-visitor', 'every-visit'] as const,
      'once-per-visitor',
    ),
    dismissible: raw.dismissible !== false,
  }
}

/* ------------------------------------------------------------------ */
/* Defaults                                                           */
/* ------------------------------------------------------------------ */

export function defaultPage(
  slug: string,
  title: string,
  order: number,
  isHome = false,
): Page {
  return { slug, title, order, isHome, showInNav: true, sections: [] }
}

export function defaultSection(type: SectionType, id = newId(type)): Section {
  const base = { id, type }
  switch (type) {
    case 'hero':
      return {
        ...base,
        type: 'hero',
        title: 'Strength you can keep.',
        subtitle: 'Small-group coaching built around your week.',
        overlay: 'dark',
        height: 'lg',
        align: 'left',
        primaryButton: { label: 'Book / Inquire', kind: 'contact' },
      }
    case 'offerings':
      return {
        ...base,
        type: 'offerings',
        heading: 'Offerings',
        subheading: 'Pick the shape that fits.',
        selection: { mode: 'all', ids: [] },
        layout: 'grid',
        columns: 3,
        tabletColumns: 1,
        mobileColumns: 1,
        showPrice: true,
      }
    case 'category':
      return {
        ...base,
        type: 'category',
        heading: 'By focus',
        subheading: 'Grouped by what you offer.',
        categories: [],
        columns: 3,
        showPrice: true,
      }
    case 'timeline':
      return {
        ...base,
        type: 'timeline',
        heading: 'How it works',
        variant: 'steps',
        items: [
          { id: newId('item'), date: 'Week 1', title: 'First step', description: 'What happens first.' },
          { id: newId('item'), date: 'Week 2', title: 'Next step', description: 'What happens next.' },
        ],
      }
    case 'cta':
      return {
        ...base,
        type: 'cta',
        heading: 'Not sure where to start?',
        body: 'Book a short call and we will look at what you need next.',
        layout: 'banner',
        primaryButton: { label: 'Book / Inquire', kind: 'contact' },
        note: 'No card required.',
      }
    case 'columns':
      return {
        ...base,
        type: 'columns',
        heading: 'What is included',
        columns: [
          { id: newId('col'), heading: 'First', body: 'Describe this column.' },
          { id: newId('col'), heading: 'Second', body: 'Describe this column.' },
        ],
        gap: 'md',
      }
    case 'imageText':
      return {
        ...base,
        type: 'imageText',
        heading: 'About us',
        body: 'Tell people who you are and how you work.',
        bullets: [],
        imagePosition: 'left',
      }
    case 'imageCode':
      return {
        ...base,
        type: 'imageCode',
        heading: 'Share this code',
        code: '',
        copyLabel: 'Copy code',
      }
    case 'contact':
      return {
        ...base,
        type: 'contact',
        heading: 'Get in touch',
        description: 'Questions before you book? Send a message.',
        details: {},
        form: {
          enabled: true,
          fields: ['name', 'email', 'message'],
          submitLabel: 'Send message',
          submit: { kind: 'mailto' },
        },
      }
  }
}

export function defaultSiteConfig(input: {
  ownerSlug: string
  businessName: string
  contactEmail: string
  timezone?: string
  tagline?: string
  location?: string
}): SiteConfig {
  const name = input.businessName.trim() || 'My practice'
  const email = input.contactEmail.trim()
  const home = defaultPage('home', 'Home', 0, true)
  home.sections = [
    {
      ...(defaultSection('hero', 'hero-1') as HeroSection),
      title: `Work with ${name}`,
      subtitle: '',
      primaryButton: { label: 'Book / Inquire', kind: 'contact' },
    },
    {
      id: 'offerings-1',
      type: 'offerings',
      heading: 'Offerings',
      subheading: 'Pick the shape that fits.',
      selection: { mode: 'all', ids: [] },
      layout: 'grid',
      columns: 3,
      tabletColumns: 1,
      mobileColumns: 1,
      showPrice: true,
    },
  ]
  return {
    version: 2,
    ownerSlug: input.ownerSlug,
    business: {
      name,
      tagline: input.tagline?.trim() || '',
      logoText: initials(name),
      location: input.location?.trim() || '',
      contactEmail: email,
      contactPhone: '',
      timezone: input.timezone?.trim() || '',
    },
    theme: { id: 'default' },
    pages: [home],
    offerings: [],
    footer: {
      note: '',
      links: [
        { label: 'Offerings', kind: 'page', pageSlug: 'home' },
        { label: 'Contact', kind: 'contact' },
      ],
      showContact: true,
    },
    popup: {
      enabled: false,
      title: '',
      description: '',
      trigger: 'delay',
      delaySeconds: 5,
      frequency: 'once-per-visitor',
      dismissible: true,
    },
    seo: { title: name },
  }
}

/**
 * Coerces anything — a v2 draft, an already-migrated v1 document, a partial
 * client edit — into a valid v2 config. Owner slug, business name and contact
 * email always win from Front Desk.
 */
export function sanitizeSiteConfig(
  value: unknown,
  opts: {
    ownerSlug: string
    businessName: string
    contactEmail: string
    timezone?: string
  },
): SiteConfig {
  const raw = asRecord(value)
  const fallback = defaultSiteConfig(opts)
  const business = asRecord(raw.business)
  const theme = asRecord(raw.theme)
  const seo = asRecord(raw.seo)
  const businessName = required(business.name, opts.businessName || fallback.business.name)
  const contactEmail = text(business.contactEmail) || fallback.business.contactEmail
  const logoUrl = text(business.logoUrl)
  const seoTitle = text(seo.title)
  const seoDescription = text(seo.description)
  const seoImage = text(seo.imageUrl)
  const overrides = themeOverrides(theme.overrides)
  const gaId = text(asRecord(raw.analytics).googleMeasurementId).trim().toUpperCase()

  return retargetPageLinks({
    version: 2,
    ownerSlug: opts.ownerSlug,
    business: {
      name: businessName,
      tagline: text(business.tagline),
      logoText: text(business.logoText) || initials(businessName),
      ...(logoUrl ? { logoUrl } : {}),
      location: text(business.location),
      contactEmail,
      contactPhone: text(business.contactPhone),
      timezone: text(business.timezone) || opts.timezone || '',
    },
    theme: { id: required(theme.id, 'default'), ...(overrides ? { overrides } : {}) },
    pages: normalizePages(raw.pages),
    offerings: Array.isArray(raw.offerings)
      ? raw.offerings.map((item, index) => normalizeOffering(item, index))
      : [],
    ...(normalizeFooter(raw.footer) ? { footer: normalizeFooter(raw.footer) } : {}),
    ...(normalizePopup(raw.popup) ? { popup: normalizePopup(raw.popup) } : {}),
    ...(text(raw.faviconUrl) ? { faviconUrl: text(raw.faviconUrl) } : {}),
    seo: {
      ...(seoTitle ? { title: seoTitle } : {}),
      ...(seoDescription ? { description: seoDescription } : {}),
      ...(seoImage ? { imageUrl: seoImage } : {}),
    },
    ...(isGaMeasurementId(gaId) ? { analytics: { googleMeasurementId: gaId } } : {}),
  })
}

/* ------------------------------------------------------------------ */
/* Offering sync                                                      */
/* ------------------------------------------------------------------ */

export function siteKindForOffering(kind: OfferingKind): SiteOfferingKind {
  switch (kind) {
    case 'class':
    case 'program':
      return 'class'
    case 'session':
      return '1v1'
    case 'meeting':
      return 'tutoring'
    default:
      return 'class'
  }
}

function summaryFor(
  offering: OwnerOffering,
  businessName: string,
): { summary: string; detail?: string } {
  const description = (offering.description || '').trim()
  if (!description) {
    return { summary: `${offering.title} with ${businessName}. Ask for the next available time.` }
  }
  const [first, ...rest] = description.split(/\n{2,}/)
  const summary = (first || '').trim().slice(0, 240)
  const detail = rest.join('\n\n').trim()
  return {
    summary: summary || `${offering.title} with ${businessName}.`,
    ...(detail ? { detail } : {}),
  }
}

/**
 * Fields from the offerings-creation plan (image, 1:1, onsite/online, place, and
 * plans linked through `offeringPlanLinks`). They are read only when present, so
 * this works both before and after those fields land in `OwnerOffering`.
 */
export type FrontdeskOfferingSource = OwnerOffering & {
  image_url?: string | null
  is_one_to_one?: boolean
  mode?: 'onsite' | 'online'
  place?: string | null
  offering_code?: string | null
  /** YYYY-MM-DD */
  starts_on?: string | null
  ends_on?: string | null
  term?: 'monthly' | 'fixed' | null
}

export interface FrontdeskPlanCatalog {
  plans?: Array<{ id: string; name: string; price?: { amount?: number; currency?: string } }>
  offeringPlanLinks?: Array<{ offering_id: string; plan_id: string }>
  /** Offerings that left the website, as they were on it. */
  aside?: SetAsideOffering[]
}

/** An offering that is off the website for now, with the hand-picked sections it was in. */
export type SetAsideOffering = { item: SiteOffering; sections: string[] }

function plansFor(offeringId: string, catalog: FrontdeskPlanCatalog): SiteOfferingPlan[] {
  const byId = new Map((catalog.plans || []).map((plan) => [plan.id, plan]))
  const seen = new Set<string>()
  const plans: SiteOfferingPlan[] = []
  for (const link of catalog.offeringPlanLinks || []) {
    if (link.offering_id !== offeringId || seen.has(link.plan_id)) continue
    const plan = byId.get(link.plan_id)
    const amount = plan?.price?.amount
    const currency = (plan?.price?.currency || '').toUpperCase()
    // A plan without a real price is skipped rather than shown as free.
    if (!plan || typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) continue
    if (!/^[A-Z]{3}$/.test(currency)) continue
    seen.add(link.plan_id)
    plans.push({ id: plan.id, name: plan.name.trim() || 'Plan', amount, currency })
  }
  return plans
}

/** Where the offering happens, as the public site shows it. The online URL stays private. */
function placeFor(offering: FrontdeskOfferingSource): string | undefined {
  if (offering.mode === 'online') return 'Online'
  return offering.place?.trim() || undefined
}

/**
 * Front Desk offerings are the source of truth for *which* offerings exist and
 * their titles/descriptions. Everything commerce-ish (kind, price, badge,
 * featured, action, category) is owned by the storefront draft and survives a
 * re-sync by id, so builder edits are never reverted by opening the module.
 */
/**
 * Image, place and plans follow Front Desk. Code, dates and term follow Front
 * Desk when set there; when Front Desk has none, the storefront draft's value is kept.
 */
function detailFields(
  offering: FrontdeskOfferingSource,
  prior: SiteOffering | undefined,
  catalog: FrontdeskPlanCatalog,
): Partial<SiteOffering> {
  const image = offering.image_url?.trim()
  const place = placeFor(offering)
  const plans = plansFor(offering.id, catalog)
  const code = offering.offering_code?.trim() || prior?.code
  const startsOn = isoDate(offering.starts_on) ?? prior?.startsOn
  const endsOn = isoDate(offering.ends_on) ?? prior?.endsOn
  const term = optionalOneOf(offering.term, ['monthly', 'fixed'] as const) ?? prior?.term
  return {
    ...(image ? { images: [{ url: image, alt: offering.title.trim() }] } : {}),
    ...(place ? { place } : {}),
    ...(plans.length ? { plans } : {}),
    ...(code ? { code } : {}),
    ...(startsOn ? { startsOn } : {}),
    ...(endsOn ? { endsOn } : {}),
    ...(term ? { term } : {}),
  }
}

export function mergeFrontdeskOfferings(
  site: SiteConfig,
  offerings: FrontdeskOfferingSource[],
  businessName: string,
  catalog: FrontdeskPlanCatalog = {},
): SiteConfig {
  const onSite = new Set(site.offerings.map((item) => item.id))
  // One that comes back gets its price, badge and place again.
  const returning = (catalog.aside || []).filter((s) => !onSite.has(s.item.id))
  const existing = new Map([...returning.map((s) => s.item), ...site.offerings].map((item) => [item.id, item]))
  // Drafts and private offerings never reach the website, not even its draft.
  const merged: SiteOffering[] = offerings.filter(isPublic).map((offering) => {
    const derived = offering.is_one_to_one ? '1v1' : siteKindForOffering(offering.kind)
    const prior = existing.get(offering.id)
    const kind = prior?.kind ?? derived
    const { summary, detail } = summaryFor(offering, businessName)
    return {
      id: offering.id,
      kind,
      ...(prior?.category ? { category: prior.category } : {}),
      title: offering.title.trim() || 'Offering',
      summary,
      ...(detail ? { detail } : {}),
      price: prior?.price ?? {
        amount: 0,
        currency: 'INR',
        unit: kind === 'class' ? 'class' : kind === 'product' ? 'item' : 'session',
      },
      ...(prior?.durationMinutes ? { durationMinutes: prior.durationMinutes } : {}),
      ...(prior?.format ? { format: prior.format } : {}),
      bullets: prior?.bullets ?? [],
      ...(prior?.badge ? { badge: prior.badge } : {}),
      featured: prior?.featured === true,
      action: prior?.action ?? 'book',
      ...detailFields(offering, prior, catalog),
    }
  })

  const keptIds = new Set(merged.map((item) => item.id))
  const pages = site.pages.map((page) => ({
    ...page,
    sections: page.sections.map((section) => {
      if (section.type !== 'offerings') return section
      if (section.selection.mode === 'all') return section
      const { ids } = section.selection
      const back = returning.filter((s) => s.sections.includes(section.id) && !ids.includes(s.item.id)).map((s) => s.item.id)
      // Deleted offerings are dropped from the picker, not treated as an error.
      return {
        ...section,
        selection: { mode: 'selected' as const, ids: [...ids, ...back].filter((id) => keptIds.has(id)) },
      }
    }),
  }))

  // A button pointing at an offering that no longer exists would render a dead
  // link, so it falls back to scrolling to the contact section.
  const popup =
    site.popup?.button?.kind === 'offering' && !keptIds.has(site.popup.button.offeringId || '')
      ? { ...site.popup, button: { label: site.popup.button.label, kind: 'contact' as const } }
      : site.popup

  return { ...site, offerings: merged, pages, ...(popup ? { popup } : {}) }
}

/* ------------------------------------------------------------------ */
/* Page + section helpers used by the editor                          */
/* ------------------------------------------------------------------ */

export function sortedPages(site: SiteConfig): Page[] {
  return [...site.pages].sort((a, b) => a.order - b.order)
}

export function homePage(site: SiteConfig): Page {
  return site.pages.find((p) => p.isHome) ?? sortedPages(site)[0]!
}

export function pagePath(page: Page): string {
  return page.isHome ? '' : `/${page.slug}`
}

export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return items
  }
  const next = [...items]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item!)
  return next
}

/** Applies `order` = array index and guarantees a single home page. */
export function reindexPages(pages: Page[], homeSlug?: string): Page[] {
  const target = homeSlug ?? pages.find((p) => p.isHome)?.slug ?? pages[0]?.slug
  return pages.map((page, index) => ({
    ...page,
    order: index,
    isHome: page.slug === target,
  }))
}

/**
 * A link to a page that has since been deleted would render a 404, so it is
 * repointed at the home page instead of silently breaking.
 */
function retargetPageLinks(site: SiteConfig): SiteConfig {
  const slugs = new Set(site.pages.map((page) => page.slug))
  const fixes = (target: LinkTarget | undefined): LinkTarget | undefined => {
    if (!target || target.kind !== 'page') return target
    if (target.pageSlug && slugs.has(target.pageSlug)) return target
    return { ...target, pageSlug: homePage(site).slug }
  }

  const pages = site.pages.map((page) => ({
    ...page,
    sections: page.sections.map((section): Section => {
      if (section.type === 'columns') {
        return {
          ...section,
          columns: section.columns.map((column) => ({
            ...column,
            button: fixes(column.button),
          })),
        } as Section
      }
      if (!('primaryButton' in section)) return section
      return {
        ...section,
        primaryButton: fixes(section.primaryButton as LinkTarget | undefined),
        ...('secondaryButton' in section
          ? { secondaryButton: fixes(section.secondaryButton as LinkTarget | undefined) }
          : {}),
      } as Section
    }),
  }))

  return {
    ...site,
    pages,
    ...(site.popup?.button
      ? { popup: { ...site.popup, button: fixes(site.popup.button) } }
      : {}),
    ...(site.footer
      ? {
          footer: {
            ...site.footer,
            links: site.footer.links.map((link) => fixes(link) ?? link),
          },
        }
      : {}),
  }
}

export function offeringCategories(offerings: SiteOffering[]): string[] {
  const seen = new Set<string>()
  for (const offering of offerings) {
    if (offering.category) seen.add(offering.category)
  }
  return [...seen]
}

/** Humanised kind label, mirroring the renderer's category fallback. */
export function fallbackCategory(offering: SiteOffering): string {
  return SITE_KIND_LABELS[offering.kind]
}

export function siteFingerprint(site: SiteConfig | null): string {
  return site ? JSON.stringify(site) : ''
}

export function formatSitePrice(offering: SiteOffering): string {
  if (!offering.price.amount) return 'Price on request'
  const amount = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: offering.price.currency,
    maximumFractionDigits: offering.price.amount % 1 === 0 ? 0 : 2,
  }).format(offering.price.amount)
  return `${amount} / ${offering.price.unit}`
}
