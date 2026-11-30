/**
 * Storefront contract shared with Notio Teams (`shared/schema.ts` there).
 *
 * Front Desk owns the editor UI and the offerings; Notio Teams owns rendering,
 * the sandbox preview and the published snapshot. Everything here is pure so it
 * can run on the server before a draft is PUT to `/api/sites/:slug/draft`.
 */

import type { OwnerOffering, OfferingKind } from '~/lib/types'

export type SiteOfferingKind = '1v1' | 'class' | 'tutoring' | 'product'
export type SiteOfferingUnit = 'session' | 'class' | 'package' | 'item' | 'hour'
export type SiteSectionKey = 'hero' | 'about' | 'offerings' | 'cta' | 'footer'
export type SiteColorKey =
  | 'background'
  | 'surface'
  | 'text'
  | 'muted'
  | 'primary'
  | 'primaryText'
  | 'accent'
  | 'border'

export interface SiteCta {
  label: string
  href: string
}

export interface SiteOffering {
  id: string
  kind: SiteOfferingKind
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
}

export interface SiteThemeOverrides {
  colors?: Partial<Record<SiteColorKey, string>>
  fonts?: { heading?: string; body?: string }
  radius?: string
}

export interface SiteConfig {
  version: 1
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
  layout: SiteSectionKey[]
  sections: {
    hero: {
      eyebrow: string
      headline: string
      subheadline: string
      primaryCta: SiteCta
      secondaryCta?: SiteCta
      highlights: string[]
    }
    about: {
      heading: string
      body: string[]
      bullets: string[]
      signature?: string
    }
    offerings: {
      heading: string
      subheading: string
      emptyNote: string
      showKinds: SiteOfferingKind[]
    }
    cta: {
      heading: string
      body: string
      primaryCta: SiteCta
      secondaryCta?: SiteCta
      note: string
    }
    footer: {
      note: string
      links: SiteCta[]
      showContact: boolean
    }
  }
  offerings: SiteOffering[]
  seo?: { title?: string; description?: string }
}

export interface ThemeSummary {
  id: string
  name: string
  description: string
}

export const SITE_SECTION_KEYS: SiteSectionKey[] = [
  'hero',
  'about',
  'offerings',
  'cta',
  'footer',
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

/** Mirrors `/api/themes` from Notio Teams; used when that call is unavailable. */
export const FALLBACK_THEMES: ThemeSummary[] = [
  { id: 'default', name: 'Default — warm studio', description: 'Editorial serif on warm paper.' },
  { id: 'clinic', name: 'Clinic — calm blue', description: 'Sans-serif, list-forward offerings.' },
]

export const SITE_KIND_LABELS: Record<SiteOfferingKind, string> = {
  '1v1': '1:1 session',
  class: 'Group class',
  tutoring: 'Tutoring',
  product: 'Product',
}

const RESERVED_SLUGS = new Set(['sandbox', 'site', 's', 'api', 'admin', 'themes', 'new'])

/** Lowercase, dash-separated slug that satisfies Notio Teams' ownerSlug regex. */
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
  if (RESERVED_SLUGS.has(base)) return `${base}-site`
  return base
}

/** Stable 4-char suffix so two owners with the same business name can coexist. */
export function slugSuffix(seed: string): string {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  }
  return hash.toString(36).padStart(4, '0').slice(-4)
}

/**
 * Preferred slug from business name, then email local-part. The server appends a
 * suffix when the preferred slug already belongs to a different site.
 */
export function preferredSlugs(businessName: string, email: string, seed: string): string[] {
  const fromName = slugify(businessName)
  const fromEmail = slugify((email || '').split('@')[0] || '')
  const base = fromName || fromEmail || 'owner'
  const candidates = [base]
  const suffix = slugSuffix(seed)
  candidates.push(`${base}-${suffix}`)
  for (let n = 2; n <= 9; n += 1) candidates.push(`${base}-${n}`)
  return [...new Set(candidates.map((c) => c.slice(0, 64).replace(/-+$/g, '')))].filter(
    (c) => c.length >= 2,
  )
}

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

function defaultUnitFor(kind: SiteOfferingKind): SiteOfferingUnit {
  if (kind === 'class') return 'class'
  if (kind === 'product') return 'item'
  return 'session'
}

export function initials(text: string): string {
  const parts = (text || '')
    .split(/[\s-]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (!parts.length) return 'FD'
  const first = parts[0]!.charAt(0)
  const second = parts.length > 1 ? parts[1]!.charAt(0) : parts[0]!.charAt(1) || ''
  return `${first}${second}`.toUpperCase()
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
  const mailto = email ? `mailto:${email}?subject=Book%20%2F%20inquire` : '#contact'
  return {
    version: 1,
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
    layout: [...SITE_SECTION_KEYS],
    sections: {
      hero: {
        eyebrow: '',
        headline: `Work with ${name}`,
        subheadline: '',
        primaryCta: { label: 'Book / Inquire', href: mailto },
        secondaryCta: { label: 'See offerings', href: '#offerings' },
        highlights: [],
      },
      about: {
        heading: `About ${name}`,
        body: [],
        bullets: [],
      },
      offerings: {
        heading: 'Offerings',
        subheading: 'Pick the shape that fits. Every option starts with a short call.',
        emptyNote: 'New sessions are being scheduled. Check back shortly.',
        showKinds: [],
      },
      cta: {
        heading: 'Not sure which one fits?',
        body: 'Book a short call and we will look at what you need next.',
        primaryCta: { label: 'Book / Inquire', href: mailto },
        note: 'Checkout is a stub for now — no payment is taken.',
      },
      footer: {
        note: '',
        links: [{ label: 'Offerings', href: '#offerings' }],
        showContact: true,
      },
    },
    offerings: [],
    seo: { title: name },
  }
}

/* ------------------------------------------------------------------ */
/* Sanitising — every value below must pass Notio Teams' zod schema.   */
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

function list(value: unknown, max = 16): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => text(item))
    .filter(Boolean)
    .slice(0, max)
}

function cta(value: unknown, fallback: SiteCta): SiteCta {
  const raw = asRecord(value)
  return {
    label: required(raw.label, fallback.label),
    href: required(raw.href, fallback.href),
  }
}

function optionalCta(value: unknown): SiteCta | undefined {
  const raw = asRecord(value)
  const label = text(raw.label)
  const href = text(raw.href)
  return label && href ? { label, href } : undefined
}

function isoCurrency(value: unknown, fallback = 'INR'): string {
  const raw = text(value).toUpperCase()
  return /^[A-Z]{3}$/.test(raw) ? raw : fallback
}

function money(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(text(value))
  return Number.isFinite(num) && num >= 0 ? num : fallback
}

function positiveInt(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : Number(text(value))
  return Number.isInteger(num) && num > 0 ? num : undefined
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const raw = text(value) as T
  return allowed.includes(raw) ? raw : fallback
}

function sanitizeOffering(value: unknown, index: number): SiteOffering {
  const raw = asRecord(value)
  const kind = oneOf(raw.kind, SITE_OFFERING_KINDS, 'class')
  const price = asRecord(raw.price)
  const badge = text(raw.badge)
  const detail = text(raw.detail)
  const format = text(raw.format)
  const id = required(raw.id, `offering-${index + 1}`).slice(0, 120)
  return {
    id,
    kind,
    title: required(raw.title, 'Offering'),
    summary: required(raw.summary, 'Details coming soon.'),
    ...(detail ? { detail } : {}),
    price: {
      amount: money(price.amount),
      currency: isoCurrency(price.currency),
      unit: oneOf(price.unit, SITE_OFFERING_UNITS, defaultUnitFor(kind)),
    },
    ...(positiveInt(raw.durationMinutes)
      ? { durationMinutes: positiveInt(raw.durationMinutes) }
      : {}),
    ...(format ? { format } : {}),
    bullets: list(raw.bullets, 8),
    ...(badge ? { badge } : {}),
    featured: raw.featured === true,
    action: oneOf(raw.action, ['book', 'inquire'] as const, 'book'),
  }
}

function sanitizeOverrides(value: unknown): SiteThemeOverrides | undefined {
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

function sanitizeLayout(value: unknown): SiteSectionKey[] {
  const picked = Array.isArray(value)
    ? value
        .map((item) => oneOf(item, SITE_SECTION_KEYS, 'hero'))
        .filter((item, idx, all) => all.indexOf(item) === idx)
    : []
  return picked.length ? picked : [...SITE_SECTION_KEYS]
}

/**
 * Coerces anything (old draft, partial client edit, blank field) into a config
 * Notio Teams will accept. Owner slug and business name always win from Front Desk.
 */
export function sanitizeSiteConfig(
  value: unknown,
  opts: { ownerSlug: string; businessName: string; contactEmail: string; timezone?: string },
): SiteConfig {
  const raw = asRecord(value)
  const fallback = defaultSiteConfig(opts)
  const business = asRecord(raw.business)
  const theme = asRecord(raw.theme)
  const sections = asRecord(raw.sections)
  const hero = asRecord(sections.hero)
  const about = asRecord(sections.about)
  const offeringsSection = asRecord(sections.offerings)
  const ctaSection = asRecord(sections.cta)
  const footer = asRecord(sections.footer)
  const seo = asRecord(raw.seo)

  const businessName = required(business.name, opts.businessName || fallback.business.name)
  const contactEmail = text(business.contactEmail) || fallback.business.contactEmail
  const mailtoHref = contactEmail ? `mailto:${contactEmail}?subject=Book%20%2F%20inquire` : '#contact'

  const offerings = Array.isArray(raw.offerings)
    ? raw.offerings.map((item, index) => sanitizeOffering(item, index))
    : []

  const seoTitle = text(seo.title)
  const seoDescription = text(seo.description)

  return {
    version: 1,
    ownerSlug: opts.ownerSlug,
    business: {
      name: businessName,
      tagline: text(business.tagline),
      logoText: text(business.logoText) || initials(businessName),
      ...(text(business.logoUrl) ? { logoUrl: text(business.logoUrl) } : {}),
      location: text(business.location),
      contactEmail,
      contactPhone: text(business.contactPhone),
      timezone: text(business.timezone) || opts.timezone || fallback.business.timezone,
    },
    theme: {
      id: required(theme.id, 'default'),
      ...(sanitizeOverrides(theme.overrides)
        ? { overrides: sanitizeOverrides(theme.overrides) }
        : {}),
    },
    layout: sanitizeLayout(raw.layout),
    sections: {
      hero: {
        eyebrow: text(hero.eyebrow),
        headline: required(hero.headline, fallback.sections.hero.headline),
        subheadline: text(hero.subheadline),
        primaryCta: cta(hero.primaryCta, { label: 'Book / Inquire', href: mailtoHref }),
        ...(optionalCta(hero.secondaryCta)
          ? { secondaryCta: optionalCta(hero.secondaryCta) }
          : {}),
        highlights: list(hero.highlights, 8),
      },
      about: {
        heading: required(about.heading, fallback.sections.about.heading),
        body: list(about.body, 8),
        bullets: list(about.bullets, 10),
        ...(text(about.signature) ? { signature: text(about.signature) } : {}),
      },
      offerings: {
        heading: required(offeringsSection.heading, fallback.sections.offerings.heading),
        subheading: text(offeringsSection.subheading),
        emptyNote: required(
          offeringsSection.emptyNote,
          fallback.sections.offerings.emptyNote,
        ),
        showKinds: Array.isArray(offeringsSection.showKinds)
          ? offeringsSection.showKinds
              .map((kind) => oneOf(kind, SITE_OFFERING_KINDS, 'class'))
              .filter((kind, idx, all) => all.indexOf(kind) === idx)
          : [],
      },
      cta: {
        heading: required(ctaSection.heading, fallback.sections.cta.heading),
        body: text(ctaSection.body),
        primaryCta: cta(ctaSection.primaryCta, { label: 'Book / Inquire', href: mailtoHref }),
        ...(optionalCta(ctaSection.secondaryCta)
          ? { secondaryCta: optionalCta(ctaSection.secondaryCta) }
          : {}),
        note: text(ctaSection.note),
      },
      footer: {
        note: text(footer.note),
        links: Array.isArray(footer.links)
          ? footer.links
              .map((link) => optionalCta(link))
              .filter((link): link is SiteCta => Boolean(link))
              .slice(0, 6)
          : [],
        showContact: footer.showContact !== false,
      },
    },
    offerings,
    seo: {
      ...(seoTitle ? { title: seoTitle } : {}),
      ...(seoDescription ? { description: seoDescription } : {}),
    },
  }
}

function summaryFor(offering: OwnerOffering, businessName: string): { summary: string; detail?: string } {
  const description = (offering.description || '').trim()
  if (!description) {
    return { summary: `${offering.title} with ${businessName}. Ask for the next available time.` }
  }
  const [first, ...rest] = description.split(/\n{2,}/)
  const summary = (first || '').trim().slice(0, 240)
  const detail = rest.join('\n\n').trim()
  return { summary: summary || `${offering.title} with ${businessName}.`, ...(detail ? { detail } : {}) }
}

/**
 * Front Desk offerings are the source of truth for *which* offerings exist and
 * their titles/descriptions. Everything commerce-ish (kind, price, badge,
 * featured, action) is owned by the storefront draft and survives a re-sync by
 * id, so an owner's Storefront edits are never reverted by opening the module.
 */
export function mergeFrontdeskOfferings(
  site: SiteConfig,
  offerings: OwnerOffering[],
  businessName: string,
): SiteConfig {
  const existing = new Map(site.offerings.map((item) => [item.id, item]))
  const merged: SiteOffering[] = offerings.map((offering) => {
    const derived = siteKindForOffering(offering.kind)
    const prior = existing.get(offering.id)
    const kind = prior?.kind ?? derived
    const { summary, detail } = summaryFor(offering, businessName)
    const base: SiteOffering = {
      id: offering.id,
      kind,
      title: offering.title.trim() || 'Offering',
      summary,
      ...(detail ? { detail } : {}),
      price: prior?.price ?? { amount: 0, currency: 'INR', unit: defaultUnitFor(kind) },
      ...(prior?.durationMinutes ? { durationMinutes: prior.durationMinutes } : {}),
      ...(prior?.format ? { format: prior.format } : {}),
      bullets: prior?.bullets ?? [],
      ...(prior?.badge ? { badge: prior.badge } : {}),
      featured: prior?.featured === true,
      action: prior?.action ?? 'book',
    }
    return base
  })

  const keptIds = new Set(merged.map((item) => item.id))
  const showKinds = site.sections.offerings.showKinds.filter((kind) =>
    merged.some((item) => item.kind === kind),
  )

  return {
    ...site,
    offerings: merged,
    sections: {
      ...site.sections,
      offerings: {
        ...site.sections.offerings,
        showKinds: keptIds.size > 0 ? showKinds : [],
      },
    },
  }
}

/** Stable fingerprint used to detect unsaved editor state. */
export function siteFingerprint(site: SiteConfig | null): string {
  return site ? JSON.stringify(site) : ''
}

export function formatSitePrice(offering: SiteOffering): string {
  const amount = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: offering.price.currency,
    maximumFractionDigits: offering.price.amount % 1 === 0 ? 0 : 2,
  }).format(offering.price.amount)
  if (!offering.price.amount) return 'Price on request'
  return `${amount} / ${offering.price.unit}`
}
