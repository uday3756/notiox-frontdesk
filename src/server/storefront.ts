import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { hasSupabase } from '~/lib/env'
import {
  defaultSiteConfig,
  FALLBACK_THEMES,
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
import { DEFAULT_VIRTUAL_DOMAIN, loadWorkspace, saveWorkspacePatch } from '~/server/fd-store'
import { createOwnerSupabase, resolveOwnerFromToken } from '~/server/owner-scope'
import { STOREFRONT_CNAME_TARGET } from '~/server/storefront-domains'

const tokenInput = z.object({
  accessToken: z.string().min(10).optional(),
})

const siteInput = tokenInput.extend({
  site: z.unknown().optional(),
})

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

async function persistSlug(accessToken: string, doctorId: string, notes: string | null, slug: string) {
  try {
    const db = createOwnerSupabase(accessToken)
    await saveWorkspacePatch(db, doctorId, notes, {
      storefront: { ownerSlug: slug, lastPublishedAt: null },
    })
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
      await persistSlug(data.accessToken, ctx.doctor.id, ctx.doctor.notes, slug)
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
    const merged = mergeFrontdeskOfferings(base, offerings, businessName)

    let synced = false
    let syncError: string | null = null
    const needsWrite = !remoteDraft || siteFingerprint(merged) !== siteFingerprint(base)
    if (needsWrite && !draftError) {
      const written = await writeDraft(slug, merged)
      if (written.ok) synced = true
      else syncError = written.error
    }

    let remoteThemes = await listRemoteThemes().catch(() => [] as ThemeSummary[])

    // The published snapshot is what the "N unpublished changes" count measures the
    // draft against. It is sanitised through the same path as the draft so both sides
    // are normalised identically and the diff only reports real edits.
    const publishedConfig = remotePublished?.config
      ? sanitizeSiteConfig(remotePublished.config, siteOptions)
      : null

    return {
      ownerSlug: slug,
      slugWasCreated: !remoteDraft,
      site: merged,
      publishedConfig,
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
    const site = mergeFrontdeskOfferings(clean, blob.offerings || [], businessName)

    const written = await writeDraft(slug, site)
    if (!written.ok) throw new Error(written.error)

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
    const { slug, resolved } = await resolveOwnerSlug(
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
    const site = mergeFrontdeskOfferings(clean, blob.offerings || [], businessName)

    const written = await writeDraft(slug, site)
    if (!written.ok) {
      throw new Error(`Draft save failed: ${written.error}`)
    }

    const published = await publishRemoteDraft(slug, `front-desk:${ctx.doctor.email || ctx.doctor.id}`)
    if (!published.ok) {
      throw new Error(`Publish failed: ${describeFailure(published)}`)
    }

    if (!resolved) {
      await persistSlug(data.accessToken, ctx.doctor.id, ctx.doctor.notes, slug)
    }
    try {
      await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, {
        storefront: { ownerSlug: slug, lastPublishedAt: published.data.publishedAt },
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
      // Returned so the builder can reset its unpublished-change count without a
      // round trip; it is exactly what `POST /publish` just snapshotted.
      publishedConfig: site,
      site,
    }
  })
