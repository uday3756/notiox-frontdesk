/**
 * Visual harness for the storefront builder chrome — development only.
 *
 * The real `/storefront` route needs Supabase, a signed-in owner, and a reachable
 * Notio Teams host. None of that is available when you just want to check that the
 * top bar, panes and canvases line up, so this route renders `StorefrontBuilder`
 * against a local fixture site with the server calls stubbed.
 *
 *   npm run dev  →  http://localhost:3000/dev-builder
 *
 * Not part of the product: it is not linked from anywhere and is gated on
 * `import.meta.env.DEV`.
 */
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { StorefrontBuilder } from '~/components/storefront/builder-layout'
import { defaultSection, defaultSiteConfig, sanitizeSiteConfig, type SiteConfig } from '~/lib/site-config'
import type { StorefrontDomains } from '~/lib/types'

export const Route = createFileRoute('/dev-builder')({
  component: DevBuilderPage,
})

const options = {
  ownerSlug: 'little-leaps',
  businessName: 'Little Leaps Gymnastics',
  contactEmail: 'hello@littleleaps.test',
  location: 'Austin, Texas',
}

function fixture(): SiteConfig {
  const site = sanitizeSiteConfig(defaultSiteConfig(options), options)
  const home = site.pages[0]!
  home.title = 'Home'
  home.sections = [
    { ...defaultSection('hero', 'hero-1'), title: 'Little leaps. Big confidence.', eyebrow: 'Ready, set, tumble' },
    { ...defaultSection('timeline', 'timeline-1'), heading: 'How a term works' },
    { ...defaultSection('offerings', 'offerings-1'), heading: 'Classes' },
    { ...defaultSection('cta', 'cta-1'), heading: 'Book a trial class' },
    { ...defaultSection('imageText', 'imageText-1'), heading: 'Meet the coaches' },
    { ...defaultSection('category', 'category-1'), heading: 'By age group' },
  ] as SiteConfig['pages'][number]['sections']
  site.pages.push({
    slug: 'contact',
    title: 'Contact',
    order: 1,
    isHome: false,
    showInNav: true,
    sections: [defaultSection('contact', 'contact-1')],
  })
  return site
}

/**
 * Built once and reused for both the draft and the published baseline. Calling
 * `fixture()` twice would mint different timeline item ids and the site would open
 * reporting a phantom unpublished change.
 */
const FIXTURE = fixture()

function cloneFixture(): SiteConfig {
  return JSON.parse(JSON.stringify(FIXTURE)) as SiteConfig
}

const DOMAINS: StorefrontDomains = {
  providerHost: 'notio-teams.vercel.app',
  virtualDomain: 'notiox-frontdesk.vercel.app',
  virtualSubdomain: 'little-leaps',
  virtualHost: 'little-leaps.notiox-frontdesk.vercel.app',
  customDomain: null,
  customDomainVerified: false,
  cnameTarget: 'sites.notiolive.com',
}

function DevBuilderPage() {
  const [saved, setSaved] = useState<SiteConfig>(() => cloneFixture())
  const [busy, setBusy] = useState<null | 'save' | 'publish' | 'sync'>(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  // Seeded as published so the unpublished-change count is exercisable straight
  // away: a never-published site has no live version to diff against.
  const [publishedSite, setPublishedSite] = useState<SiteConfig | null>(() => cloneFixture())
  const [publishedAt, setPublishedAt] = useState<string | null>(() => new Date().toISOString())

  if (!import.meta.env.DEV) {
    return <p style={{ padding: '2rem' }}>Not available in production builds.</p>
  }

  return (
    <StorefrontBuilder
      savedSite={saved}
      publishedSite={publishedSite}
      themes={[
        { id: 'default', name: 'Default — warm studio', description: 'Editorial serif on warm paper.' },
        { id: 'clinic', name: 'Clinic — calm blue', description: 'Sans-serif, list-forward offerings.' },
      ]}
      pageUrls={saved.pages.map((page) => ({
        slug: page.slug,
        title: page.title,
        isHome: page.isHome,
        sandboxUrl: '/dev-storefront-fixture.html',
        publicUrl: `https://notio-teams.vercel.app/s/little-leaps${page.isHome ? '' : `/${page.slug}`}`,
      }))}
      busy={busy}
      saving={saving}
      onSave={async (site) => {
        setSaving(true)
        await new Promise((resolve) => window.setTimeout(resolve, 120))
        setSaved(site)
        setSaving(false)
        return site
      }}
      onPublish={async (site) => {
        setBusy('publish')
        await new Promise((resolve) => window.setTimeout(resolve, 200))
        setSaved(site)
        setPublishedSite(site)
        setPublishedAt(new Date().toISOString())
        setBusy(null)
        setMsg({ kind: 'ok', text: 'Published (harness) — no server was called.' })
        return site
      }}
      onSync={async () => {
        setMsg({ kind: 'ok', text: 'Sync is stubbed in the harness.' })
      }}
      publishedAt={publishedAt}
      sandboxUrl="/dev-storefront-fixture.html"
      publicUrl="https://notio-teams.vercel.app/s/little-leaps"
      frontdeskOfferingCount={0}
      domains={DOMAINS}
      onSaveDomains={async () => undefined}
      domainsBusy={false}
      domainsMsg={null}
      msg={msg}
      setMsg={setMsg}
      onExit={() => window.history.back()}
      onBaseline={() => undefined}
    />
  )
}
