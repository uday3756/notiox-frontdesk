import {
  defaultSiteConfig,
  mergeFrontdeskOfferings,
  preferredSlugs,
  sanitizeSiteConfig,
  siteFingerprint,
  type SiteConfig,
} from '~/lib/site-config'
import type { FrontdeskPlanCatalog } from '~/lib/site-config'
import type { OwnerOffering, OwnerStorefrontLink } from '~/lib/types'
import { clearWhatIsOnSite, keepWhatLeavesSite } from '~/server/bin-store'
import { mutateWorkspace } from '~/server/fd-store'
import {
  describeFailure,
  getRemoteDraft,
  listRemoteSites,
  putRemoteDraft,
} from '~/server/notio-teams'

export function planCatalog(blob: object): FrontdeskPlanCatalog {
  const raw = blob as { plans?: unknown; offeringPlanLinks?: unknown; siteOfferings?: unknown }
  return {
    plans: Array.isArray(raw.plans) ? (raw.plans as FrontdeskPlanCatalog['plans']) : [],
    offeringPlanLinks: Array.isArray(raw.offeringPlanLinks)
      ? (raw.offeringPlanLinks as FrontdeskPlanCatalog['offeringPlanLinks'])
      : [],
    aside: Array.isArray(raw.siteOfferings) ? (raw.siteOfferings as FrontdeskPlanCatalog['aside']) : [],
  }
}

export function businessNameFor(doctor: {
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
export async function resolveOwnerSlug(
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

async function patchStorefrontLink(doctorId: string, slug: string, patch: Partial<OwnerStorefrontLink>) {
  await mutateWorkspace(doctorId, (blob) => {
    blob.storefront = { lastPublishedAt: null, ...blob.storefront, ownerSlug: slug, ...patch }
    return { result: null, changed: true }
  })
}

export async function persistSlug(doctorId: string, slug: string, patch: Partial<OwnerStorefrontLink> = {}) {
  try {
    await patchStorefrontLink(doctorId, slug, patch)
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
    if (
      remote &&
      siteFingerprint(
        sanitizeSiteConfig(remote, {
          ownerSlug: slug,
          businessName: site.business.name,
          contactEmail: site.business.contactEmail,
        }),
      ) === siteFingerprint(site)
    ) {
      return { ok: true }
    }
  }
  return { ok: false, error: lastError }
}

/**
 * Draft the assistant may edit. Creates nothing until a change is saved. Fails when the host cannot
 * be reached: a starter site in its place would be saved over the owner's real draft.
 */
export async function loadAssistantSite(
  doctor: {
    id: string
    clinic_organization: string | null
    full_name: string | null
    email: string
    timezone: string | null
  },
  blob: {
    storefront?: { ownerSlug?: string } | null
    offerings?: OwnerOffering[]
    plans?: unknown
    offeringPlanLinks?: unknown
    siteOfferings?: unknown
  },
  liveSite?: unknown,
): Promise<{ slug: string; site: SiteConfig; saved: SiteConfig; hadDraft: boolean; businessName: string; email: string }> {
  const businessName = businessNameFor(doctor)
  const email = doctor.email || ''
  const { slug } = await resolveOwnerSlug(doctor.id, businessName, email, blob.storefront?.ownerSlug)
  const siteOptions = {
    ownerSlug: slug,
    businessName,
    contactEmail: email,
    timezone: doctor.timezone || undefined,
  }
  if (liveSite) {
    const site = sanitizeSiteConfig(liveSite, siteOptions)
    return { slug, site, saved: site, hadDraft: true, businessName, email }
  }
  const remote = await getRemoteDraft(slug)
  const base = remote ? sanitizeSiteConfig(remote, siteOptions) : defaultSiteConfig(siteOptions)
  const site = mergeFrontdeskOfferings(base, blob.offerings || [], businessName, planCatalog(blob))
  return { slug, site, saved: base, hadDraft: Boolean(remote), businessName, email }
}

/**
 * Writes the draft over `saved`. What it leaves out is kept first, so a page is never gone from the
 * website before it is in the Bin. Returns the Bin entries it made.
 */
export async function saveDraft(
  doctorId: string,
  slug: string,
  saved: SiteConfig,
  site: SiteConfig,
): Promise<{ ok: true; binned: string[] } | { ok: false; error: string }> {
  let binned: string[]
  try {
    binned = await keepWhatLeavesSite(doctorId, saved, site)
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not keep the deleted parts.' }
  }
  const written = await writeDraft(slug, site)
  if (!written.ok) return written
  // A part that is on the website and still in the Bin does no harm: bringing it back says so.
  await clearWhatIsOnSite(doctorId, site).catch(() => undefined)
  return { ok: true, binned }
}

export async function saveAssistantDraft(doctorId: string, slug: string, saved: SiteConfig, site: SiteConfig) {
  await persistSlug(doctorId, slug, { draftSavedAt: new Date().toISOString() })
  return saveDraft(doctorId, slug, saved, site)
}
