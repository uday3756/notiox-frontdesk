import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { hasSupabase } from '~/lib/env'
import { DEFAULT_VIRTUAL_DOMAIN, loadWorkspace, saveWorkspacePatch } from '~/server/fd-store'
import { createOwnerSupabase, resolveOwnerFromToken } from '~/server/owner-scope'
import { notioTeamsBaseUrl } from '~/server/notio-teams'
import type { StorefrontDomains } from '~/lib/types'

const tokenInput = z.object({ accessToken: z.string().min(10).optional() })

export const STOREFRONT_CNAME_TARGET = 'sites.notiolive.com'

function normalizeDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '')
}

function validDomain(domain: string): boolean {
  if (domain.length < 4 || domain.length > 253) return false
  return /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(domain)
}

/** `clinic`-style label used for the free `<label>.<virtual domain>` host. */
function normalizeSubdomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

function resolveDomains(
  stored: {
    ownerSlug: string
    virtualSubdomain?: string | null
    customDomain?: string | null
    customDomainVerified?: boolean
  },
  fallbackSubdomain: string,
): StorefrontDomains {
  const providerHost = notioTeamsBaseUrl().replace(/^https?:\/\//, '')
  const virtualDomain = DEFAULT_VIRTUAL_DOMAIN
  const virtualSubdomain = stored.virtualSubdomain || normalizeSubdomain(fallbackSubdomain)
  return {
    providerHost,
    virtualDomain,
    virtualSubdomain,
    virtualHost: virtualSubdomain ? `${virtualSubdomain}.${virtualDomain}` : '',
    customDomain: stored.customDomain || null,
    customDomainVerified: stored.customDomainVerified === true,
    cnameTarget: STOREFRONT_CNAME_TARGET,
  }
}

/**
 * Site settings that are not part of the rendered `SiteConfig`: domain requests.
 * Logo / favicon / colours / fonts / pop-up live in the SiteConfig itself and are
 * saved with the draft, so only the domain binding needs its own call.
 */
export const getStorefrontDomains = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (!hasSupabase()) throw new Error('Supabase is not configured')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)
    const slug = blob.storefront?.ownerSlug || ''
    const domains = resolveDomains(
      {
        ownerSlug: slug,
        virtualSubdomain: blob.storefront?.virtualSubdomain,
        customDomain: blob.storefront?.customDomain,
        customDomainVerified: blob.storefront?.customDomainVerified,
      },
      slug,
    )
    return { domains, authenticated: true as const }
  })

export const saveStorefrontDomains = createServerFn({ method: 'POST' })
  .validator(
    tokenInput.extend({
      virtualSubdomain: z.string().max(64).optional(),
      customDomain: z.string().max(253).optional(),
    }),
  )
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (!hasSupabase()) throw new Error('Supabase is not configured')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const db = createOwnerSupabase(data.accessToken)
    const { blob } = await loadWorkspace(db, ctx.doctor.id, ctx.doctor.notes)

    const current = blob.storefront
    if (!current?.ownerSlug) {
      throw new Error('Open the Storefront first so a site slug is assigned.')
    }

    const patch = { ...current }
    if (data.virtualSubdomain !== undefined) {
      const subdomain = normalizeSubdomain(data.virtualSubdomain)
      if (!subdomain) throw new Error('Enter a subdomain using letters, numbers and dashes.')
      patch.virtualSubdomain = subdomain
    }

    if (data.customDomain !== undefined) {
      const domain = normalizeDomain(data.customDomain)
      if (!domain) {
        patch.customDomain = null
        patch.customDomainVerified = false
      } else {
        if (!validDomain(domain)) {
          throw new Error(`“${domain}” is not a valid domain. Use something like clinic.example.com.`)
        }
        if (domain.endsWith(DEFAULT_VIRTUAL_DOMAIN)) {
          throw new Error(
            `${domain} is already on the Front Desk domain — use the subdomain field instead.`,
          )
        }
        const changed = domain !== current.customDomain
        patch.customDomain = domain
        // A new domain starts unverified; the existing one keeps its flag.
        if (changed) patch.customDomainVerified = false
      }
    }

    await saveWorkspacePatch(db, ctx.doctor.id, ctx.doctor.notes, { storefront: patch })

    return {
      domains: resolveDomains(patch, patch.ownerSlug),
      note:
        patch.customDomain && !patch.customDomainVerified
          ? `Point a CNAME for ${patch.customDomain} at ${STOREFRONT_CNAME_TARGET}, then ask support to verify it.`
          : null,
      authenticated: true as const,
    }
  })
