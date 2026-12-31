import type { SiteConfig } from '~/lib/site-config'

type SiteDraftBridge = {
  getSite: () => SiteConfig | null
  /** The draft as it was last saved. */
  getSaved: () => SiteConfig | null
  applySite: (site: SiteConfig) => void
  /** What the owner has open in the builder, in words the assistant understands. */
  getFocus: () => string
}

let bridge: SiteDraftBridge | null = null

/** The storefront builder registers its live draft so the assistant and the Bin can edit it. */
export function registerSiteDraftBridge(next: SiteDraftBridge | null) {
  bridge = next
}

export function liveSiteDraft(): SiteConfig | null {
  return bridge?.getSite() ?? null
}

export function savedSiteDraft(): SiteConfig | null {
  return bridge?.getSaved() ?? null
}

export function liveSiteFocus(): string {
  return bridge?.getFocus() ?? ''
}

export function applyLiveSiteDraft(site: SiteConfig) {
  bridge?.applySite(site)
}
