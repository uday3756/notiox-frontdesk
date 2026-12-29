import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { hasSupabase } from '~/lib/env'
import {
  defaultSiteConfig,
  FALLBACK_THEMES,
  isGaMeasurementId,
  mergeFrontdeskOfferings,
  preferredSlugs,
  sanitizeSiteConfig,
  siteFingerprint,
  type SiteConfig,
  type ThemeSummary,
} from '~/lib/site-config'
import {
  describeFailure,
  getRemoteDraft,
  getRemotePublished,
  listRemoteSites,
  listRemoteThemes,
  notioTeamsBaseUrl,
  publicUrl,
  publishRemoteDraft,
  putRemoteDraft,
  sandboxUrl,
} from '~/server/notio-teams'
import { DEFAULT_VIRTUAL_DOMAIN, loadWorkspace, mutateWorkspace } from '~/server/fd-store'
import type { FrontdeskPlanCatalog } from '~/lib/site-config'
import { createOwnerSupabase, resolveOwnerFromToken } from '~/server/owner-scope'
import type { OwnerStorefrontLink } from '~/lib/types'
import { STOREFRONT_CNAME_TARGET } from '~/server/storefront-domains'

const tokenInput = z.object({
  accessToken: z.string().min(10).optional(),
})

const siteInput = tokenInput.extend({
  site: z.unknown().optional(),
})

/** Plans and their offering links, once the workspace carries them. */
function planCatalog(blob: object): FrontdeskPlanCatalog {
  const raw = blob as { plans?: unknown; offeringPlanLinks?: unknown }
  return {
    plans: Array.isArray(raw.plans) ? (raw.plans as FrontdeskPlanCatalog['plans']) : [],
    offeringPlanLinks: Array.isArray(raw.offeringPlanLinks)
      ? (raw.offeringPlanLinks as FrontdeskPlanCatalog['offeringPlanLinks'])
      : [],
  }
}

function businessNameFor(doctor: {
  clinic_organization: string | null
  full_name: string | null
  email: string
}) {
  return (
    doctor.clinic_organization?.trim() ||
    doctor.full_name?.trim() ||
    (doctor.email || '').split('@')[0] ||
    'My practice'
  )
}

/** Slug from the saved workspace, else business name / email, avoiding other sites. */
async function resolveOwnerSlug(
  doctorId: string,
  businessName: string,
  email: string,
  saved: string | undefined,
): Promise<{ slug: string; resolved: boolean }> {
  if (saved) return { slug: saved, resolved: true }
  const candidates = preferredSlugs(businessName, email, doctorId)
  let taken = new Set<string>()
  try {
    taken = new Set((await listRemoteSites()).map((site) => site.ownerSlug))
  } catch {
    taken = new Set()
  }
  const slug = candidates.find((candidate) => !taken.has(candidate)) || candidates[candidates.length - 1]!
  return { slug, resolved: false }
}

/** Merges into the stored binding so saved domains and analytics survive. */
async function patchStorefrontLink(
  doctorId: string,
  slug: string,
  patch: Partial<OwnerStorefrontLink>,
) {
  await mutateWorkspace(doctorId, (blob) => {
    blob.storefront = { lastPublishedAt: null, ...blob.storefront, ownerSlug: slug, ...patch }
    return { result: null, changed: true }
  })
}

/** Front Desk keeps the measurement ID even if the storefront host drops unknown fields. */
function withStoredAnalytics(site: SiteConfig, stored: string | undefined): SiteConfig {
  if (stored === undefined) return site
  const { analytics: _previous, ...rest } = site
  return stored ? { ...rest, analytics: { googleMeasurementId: stored } } : rest
}

/** The ID the owner submitted, or '' when cleared. Rejects typos instead of dropping them. */
function submittedGaId(site: unknown): string {
  const raw = (site as { analytics?: { googleMeasurementId?: unknown } } | null | undefined)
    ?.analytics?.googleMeasurementId
  const id = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
  if (id && !isGaMeasurementId(id)) {
    throw new Error('Enter a Google Analytics measurement ID that looks like G-XXXXXXXXXX.')
  }
  return id
}

async function persistSlug(doctorId: string, slug: string) {
  try {
    await patchStorefrontLink(doctorId, slug, {})
    return true
  } catch {
    // Service role missing — the slug is still stable within this session because
    // it is derived from the doctor row; we just re-derive on the next load.
    return false
  }
}

/**
 * Notio Teams stores drafts by committing to git, so two writes racing for the
 * same file (e.g. our auto-sync and the sandbox page's own save) can be rejected
 * with a stale-sha 409. Re-reading the draft and trying once more resolves the
 * common case; the second attempt is skipped if the remote already holds our
 * content.
 */
async function writeDraft(
  slug: string,
  site: SiteConfig,
): Promise<{ ok: true } | { ok: false; error: string }> {
  let lastError = ''
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const written = await putRemoteDraft(slug, site)
    if (written.ok) return { ok: true }
    lastError = describeFailure(written)
    const conflict = written.status === 409 || /409|sha|conflict/i.test(lastError)
    if (!conflict) return { ok: false, error: lastError }
    const remote = await getRemoteDraft(slug).catch(() => null)
    if (remote && siteFingerprint(sanitizeSiteConfig(remote, {
      ownerSlug: slug,
      businessName: site.business.name,
      contactEmail: site.business.contactEmail,
    })) === siteFingerprint(site)) {
      return { ok: true }
    }
  }
  return { ok: false, error: lastError }
}

/**
 * Opens the Storefront module: resolves the owner slug, pulls the Notio Teams
 * draft (or seeds one), folds in Front Desk offerings, and pushes the draft back
 * only when something actually changed.
 */
export const getStorefront = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (!hasSupabase()) throw new Error('Supabase is not configured')

    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)

    const businessName = businessNameFor(ctx.doctor)
    const email = ctx.doctor.email || ctx.owner.email || ''
    const savedSlug = blob.storefront?.ownerSlug
    const { slug, resolved } = await resolveOwnerSlug(
      ctx.doctor.id,
      businessName,
      email,
      savedSlug,
    )
    if (!resolved) {
      await persistSlug(ctx.doctor.id, slug)
    }

    const siteOptions = {
      ownerSlug: slug,
      businessName,
      contactEmail: email,
      timezone: ctx.doctor.timezone || undefined,
    }

    let remoteDraft: SiteConfig | null = null
    let draftError: string | null = null
    try {
      remoteDraft = await getRemoteDraft(slug)
    } catch (e) {
      draftError = e instanceof Error ? e.message : 'Could not reach Notio Teams'
    }

    const remotePublished = await getRemotePublished(slug).catch(() => null)

    const base = remoteDraft
      ? sanitizeSiteConfig(remoteDraft, siteOptions)
      : defaultSiteConfig(siteOptions)

    const offerings = blob.offerings || []
    const merged = mergeFrontdeskOfferings(base, offerings, businessName, planCatalog(blob))

    let synced = false
    let syncError: string | null = null
    const needsWrite = !remoteDraft || siteFingerprint(merged) !== siteFingerprint(base)
    // Added after the comparison: a host that strips the field must not be rewritten on every visit.
    const site = withStoredAnalytics(merged, blob.storefront?.gaMeasurementId)
    if (needsWrite && !draftError) {
      const written = await writeDraft(slug, site)
      if (written.ok) synced = true
      else syncError = written.error
    }

    let remoteThemes = await listRemoteThemes().catch(() => [] as ThemeSummary[])

    return {
      ownerSlug: slug,
      slugWasCreated: !remoteDraft,
      site,
      draftError,
      synced,
      syncError,
      themes: remoteThemes.length ? remoteThemes : FALLBACK_THEMES,
      published: remotePublished
        ? {
            publishedAt: remotePublished.publishedAt,
            publishedBy: remotePublished.publishedBy || null,
          }
        : null,
      lastPublishedByDesk: blob.storefront?.lastPublishedAt || null,
      domains: {
        providerHost: notioTeamsBaseUrl().replace(/^https?:\/\//, ''),
        virtualDomain: DEFAULT_VIRTUAL_DOMAIN,
        virtualSubdomain: blob.storefront?.virtualSubdomain || slug,
        virtualHost: `${blob.storefront?.virtualSubdomain || slug}.${DEFAULT_VIRTUAL_DOMAIN}`,
        customDomain: blob.storefront?.customDomain || null,
        customDomainVerified: blob.storefront?.customDomainVerified === true,
        cnameTarget: STOREFRONT_CNAME_TARGET,
      },
      sandboxUrl: sandboxUrl(slug),
      publicUrl: publicUrl(slug),
      pageUrls: merged.pages.map((page) => ({
        slug: page.slug,
        title: page.title,
        isHome: page.isHome,
        sandboxUrl: sandboxUrl(slug, page.isHome ? undefined : page.slug),
        publicUrl: publicUrl(slug, page.isHome ? undefined : page.slug),
      })),
      offeringCount: merged.offerings.length,
      frontdeskOfferingCount: offerings.length,
      authenticated: true as const,
    }
  })

export const saveStorefrontDraft = createServerFn({ method: 'POST' })
  .validator(siteInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (!hasSupabase()) throw new Error('Supabase is not configured')

    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)

    const businessName = businessNameFor(ctx.doctor)
    const email = ctx.doctor.email || ''
    const { slug } = await resolveOwnerSlug(
      ctx.doctor.id,
      businessName,
      email,
      blob.storefront?.ownerSlug,
    )

    const clean = sanitizeSiteConfig(data.site, {
      ownerSlug: slug,
      businessName,
      contactEmail: email,
      timezone: ctx.doctor.timezone || undefined,
    })
    const site = mergeFrontdeskOfferings(clean, blob.offerings || [], businessName, planCatalog(blob))
    const gaMeasurementId = submittedGaId(data.site)

    const written = await writeDraft(slug, site)
    if (!written.ok) throw new Error(written.error)
    await patchStorefrontLink(ctx.doctor.id, slug, { gaMeasurementId })

    return {
      site,
      ownerSlug: slug,
      savedAt: new Date().toISOString(),
      sandboxUrl: sandboxUrl(slug),
      publicUrl: publicUrl(slug),
    }
  })

/**
 * Publish: PUT the (offerings-synced) draft, then POST /publish so Notio Teams
 * snapshots it into `published.json`. Public URL only changes on publish.
 */
export const publishStorefront = createServerFn({ method: 'POST' })
  .validator(siteInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (!hasSupabase()) throw new Error('Supabase is not configured')

    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)

    const businessName = businessNameFor(ctx.doctor)
    const email = ctx.doctor.email || ''
    const { slug } = await resolveOwnerSlug(
      ctx.doctor.id,
      businessName,
      email,
      blob.storefront?.ownerSlug,
    )

    const clean = sanitizeSiteConfig(data.site, {
      ownerSlug: slug,
      businessName,
      contactEmail: email,
      timezone: ctx.doctor.timezone || undefined,
    })
    const site = mergeFrontdeskOfferings(clean, blob.offerings || [], businessName, planCatalog(blob))
    const gaMeasurementId = submittedGaId(data.site)

    const written = await writeDraft(slug, site)
    if (!written.ok) {
      throw new Error(`Draft save failed: ${written.error}`)
    }

    const published = await publishRemoteDraft(slug, `front-desk:${ctx.doctor.email || ctx.doctor.id}`)
    if (!published.ok) {
      throw new Error(`Publish failed: ${describeFailure(published)}`)
    }

    try {
      await patchStorefrontLink(ctx.doctor.id, slug, {
        lastPublishedAt: published.data.publishedAt,
        gaMeasurementId,
        publishedGaMeasurementId: gaMeasurementId,
      })
    } catch {
      // Non-fatal: the publish already landed on Notio Teams.
    }

    return {
      ok: true as const,
      ownerSlug: slug,
      publishedAt: published.data.publishedAt,
      publicPath: published.data.publicPath,
      publicUrl: publicUrl(slug),
      sandboxUrl: sandboxUrl(slug),
      site,
    }
  })
