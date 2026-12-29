import type { SiteConfig } from '~/lib/site-config'

type SiteDraftBridge = {
  getSite: () => SiteConfig | null
  applySite: (site: SiteConfig) => void
}

let bridge: SiteDraftBridge | null = null

/** The storefront builder registers its live draft so the assistant can edit it. */
export function registerSiteDraftBridge(next: SiteDraftBridge | null) {
  bridge = next
}

export function liveSiteDraft(): SiteConfig | null {
  return bridge?.getSite() ?? null
}

export function applyLiveSiteDraft(site: SiteConfig) {
  bridge?.applySite(site)
}
