import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { isPublic } from '~/lib/offering-format'
import { hasSupabase } from '~/lib/env'
import {
  defaultSiteConfig,
  FALLBACK_THEMES,
  isGaMeasurementId,
  mergeFrontdeskOfferings,
  sanitizeSiteConfig,
  siteFingerprint,
  type SiteConfig,
  type ThemeSummary,
} from '~/lib/site-config'
import {
  describeFailure,
  getRemoteDraft,
  getRemotePublished,
  listRemoteThemes,
  notioTeamsBaseUrl,
  publicUrl,
  publishRemoteDraft,
  sandboxUrl,
} from '~/server/notio-teams'
import { DEFAULT_VIRTUAL_DOMAIN, loadWorkspace, mutateWorkspace } from '~/server/fd-store'
import { createOwnerSupabase, resolveOwnerFromToken } from '~/server/owner-scope'
import type { OwnerStorefrontLink } from '~/lib/types'
import { STOREFRONT_CNAME_TARGET } from '~/server/storefront-domains'
import {
  businessNameFor,
  persistSlug,
  planCatalog,
  resolveOwnerSlug,
  saveDraft,
} from '~/server/assistant-site'

const tokenInput = z.object({
  accessToken: z.string().min(10).optional(),
})

const siteInput = tokenInput.extend({
  site: z.unknown().optional(),
  /** The draft as it was last saved. Pages and sections it has and `site` does not go to the Bin. */
  was: z.unknown().optional(),
})

const savedSite = (was: unknown, opts: Parameters<typeof sanitizeSiteConfig>[1]) => (was ? sanitizeSiteConfig(was, opts) : null)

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
      const written = await saveDraft(ctx.doctor.id, slug, base, site)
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
            /** What visitors see today, to tell what a publish would change. */
            site: remotePublished.config
              ? withStoredAnalytics(sanitizeSiteConfig(remotePublished.config, siteOptions), blob.storefront?.publishedGaMeasurementId)
              : null,
          }
        : null,
      lastPublishedByDesk: blob.storefront?.lastPublishedAt || null,
      draftSavedAt: blob.storefront?.draftSavedAt || '',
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
      frontdeskOfferingCount: offerings.filter(isPublic).length,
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

    const siteOpts = { ownerSlug: slug, businessName, contactEmail: email, timezone: ctx.doctor.timezone || undefined }
    const clean = sanitizeSiteConfig(data.site, siteOpts)
    const site = mergeFrontdeskOfferings(clean, blob.offerings || [], businessName, planCatalog(blob))
    const gaMeasurementId = submittedGaId(data.site)

    const written = await saveDraft(ctx.doctor.id, slug, savedSite(data.was, siteOpts) ?? clean, site)
    if (!written.ok) throw new Error(written.error)
    const savedAt = new Date().toISOString()
    await patchStorefrontLink(ctx.doctor.id, slug, { gaMeasurementId, draftSavedAt: savedAt })

    return {
      site,
      ownerSlug: slug,
      savedAt,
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

    const siteOpts = { ownerSlug: slug, businessName, contactEmail: email, timezone: ctx.doctor.timezone || undefined }
    const clean = sanitizeSiteConfig(data.site, siteOpts)
    const site = mergeFrontdeskOfferings(clean, blob.offerings || [], businessName, planCatalog(blob))
    const gaMeasurementId = submittedGaId(data.site)

    const written = await saveDraft(ctx.doctor.id, slug, savedSite(data.was, siteOpts) ?? clean, site)
    if (!written.ok) {
      throw new Error(`Draft save failed: ${written.error}`)
    }

    const savedAt = new Date().toISOString()
    const published = await publishRemoteDraft(slug, `front-desk:${ctx.doctor.email || ctx.doctor.id}`)
    if (!published.ok) {
      throw new Error(`Publish failed: ${describeFailure(published)}`)
    }

    try {
      await patchStorefrontLink(ctx.doctor.id, slug, {
        lastPublishedAt: published.data.publishedAt,
        draftSavedAt: savedAt,
        gaMeasurementId,
        publishedGaMeasurementId: gaMeasurementId,
      })
    } catch {
      // Non-fatal: the publish already landed on Notio Teams.
    }

    return {
      ok: true as const,
      ownerSlug: slug,
      savedAt,
      publishedAt: published.data.publishedAt,
      publicPath: published.data.publicPath,
      publicUrl: publicUrl(slug),
      sandboxUrl: sandboxUrl(slug),
      site,
    }
  })
