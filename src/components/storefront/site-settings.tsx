import {
  CheckField,
  Field,
  LinkTargetField,
  MediaField,
  SelectField,
  TwoCol,
  ThreeCol,
  linesToList,
} from '~/components/storefront/fields'
import {
  FALLBACK_THEMES,
  FONT_OPTIONS,
  SITE_COLOR_KEYS,
  SITE_COLOR_LABELS,
  SITE_KIND_LABELS,
  SITE_PALETTES,
  SITE_OFFERING_KINDS,
  SITE_OFFERING_UNITS,
  formatSitePrice,
  isGaMeasurementId,
  type LinkTarget,
  type Page,
  type SiteConfig,
  type SiteOffering,
  type SiteOfferingKind,
  type SiteOfferingUnit,
  type SitePopup,
  type ThemeSummary,
} from '~/lib/site-config'
import type { uploadMedia } from '~/lib/media-upload'
import type { StorefrontDomains } from '~/lib/types'
import type { Selection } from '~/components/storefront/layer-tree'

export type SettingsTab = 'brand' | 'domain' | 'theme' | 'offerings' | 'popup'

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'brand', label: 'Brand' },
  { id: 'domain', label: 'Domain' },
  { id: 'theme', label: 'Theme' },
  { id: 'offerings', label: 'Offerings' },
  { id: 'popup', label: 'Pop-up' },
]

export interface SiteSettingsProps {
  site: SiteConfig
  setSite: (mutate: (site: SiteConfig) => SiteConfig) => void
  themes: ThemeSummary[]
  pages: Page[]
  domains: StorefrontDomains
  domainDraft: { virtualSubdomain: string; customDomain: string }
  setDomainDraft: (draft: { virtualSubdomain: string; customDomain: string }) => void
  onSaveDomains: (patch: { virtualSubdomain?: string; customDomain?: string }) => Promise<void>
  domainsBusy: boolean
  domainsMsg: { kind: 'ok' | 'err'; text: string } | null
  onUpload: typeof uploadMedia
  onSelect: (selection: Selection) => void
  onSyncOfferings: () => Promise<void>
  frontdeskOfferingCount: number
  tab: SettingsTab
  setTab: (tab: SettingsTab) => void
}

/**
 * Site-wide settings: brand assets, domain, colours and type, the offering
 * catalog, and the pop-up.
 */
export function SiteSettings(props: SiteSettingsProps) {
  const { tab, setTab } = props
  return (
    <div className="nx-inspector">
      <div className="nx-inspector-head">
        <h2 className="nx-inspector-title">Site settings</h2>
        <p className="nx-inspector-sub">Applies to every page</p>
      </div>
      <div className="nx-settings-tabs" role="tablist" aria-label="Site settings">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? 'nx-settings-tab nx-settings-tab-active' : 'nx-settings-tab'}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="nx-inspector-body">
        {tab === 'brand' ? <BrandSettings {...props} /> : null}
        {tab === 'domain' ? <DomainSettings {...props} /> : null}
        {tab === 'theme' ? <ThemeSettings {...props} /> : null}
        {tab === 'offerings' ? <OfferingsSettings {...props} /> : null}
        {tab === 'popup' ? <PopupSettings {...props} /> : null}
      </div>
    </div>
  )
}

function BrandSettings({ site, setSite, onUpload, pages, onSelect }: SiteSettingsProps) {
  const gaId = site.analytics?.googleMeasurementId || ''
  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <h3 className="nx-inspector-group-title">Identity</h3>
      <Field
        label="Business name"
        value={site.business.name}
        onChange={(name) =>
          setSite((current) => ({ ...current, business: { ...current.business, name } }))
        }
        hint="Shown in the header, footer and browser tab."
      />
      <Field
        label="Tagline"
        value={site.business.tagline}
        onChange={(tagline) =>
          setSite((current) => ({ ...current, business: { ...current.business, tagline } }))
        }
      />
      <MediaField
        label="Business logo"
        imagesOnly
        media={
          site.business.logoUrl
            ? { type: 'image', url: site.business.logoUrl, alt: site.business.name }
            : undefined
        }
        onChange={(media) =>
          setSite((current) => ({
            ...current,
            business: {
              ...current.business,
              ...(media?.url ? { logoUrl: media.url } : { logoUrl: undefined }),
            },
          }))
        }
        onUpload={onUpload}
      />
      <p className="nx-store-hint">Shown in the site header. A wide logo works best.</p>
      <Field
        label="Logo text"
        value={site.business.logoText}
        maxLength={4}
        placeholder="AB"
        hint="Used in the header when there is no logo image."
        onChange={(logoText) =>
          setSite((current) => ({ ...current, business: { ...current.business, logoText } }))
        }
      />
      <MediaField
        label="Favicon"
        imagesOnly
        media={
          site.faviconUrl ? { type: 'image', url: site.faviconUrl, alt: 'Favicon' } : undefined
        }
        onChange={(media) =>
          setSite((current) => ({
            ...current,
            faviconUrl: media?.url || undefined,
          }))
        }
        onUpload={onUpload}
      />
      <p className="nx-store-hint">Square image for the browser tab. Falls back to the logo.</p>
      <MediaField
        label="Share image"
        imagesOnly
        media={
          site.seo?.imageUrl
            ? { type: 'image', url: site.seo.imageUrl, alt: 'Share image' }
            : undefined
        }
        onChange={(media) =>
          setSite((current) => ({
            ...current,
            seo: { ...current.seo, imageUrl: media?.url || undefined },
          }))
        }
        onUpload={onUpload}
      />
      <p className="nx-store-hint">
        Picture shown when someone shares your site link. Falls back to the logo.
      </p>
      <h3 className="nx-inspector-group-title">Contact</h3>
      <TwoCol>
        <Field
          label="Email"
          type="email"
          value={site.business.contactEmail}
          onChange={(contactEmail) =>
            setSite((current) => ({ ...current, business: { ...current.business, contactEmail } }))
          }
        />
        <Field
          label="Phone"
          type="tel"
          value={site.business.contactPhone}
          onChange={(contactPhone) =>
            setSite((current) => ({ ...current, business: { ...current.business, contactPhone } }))
          }
        />
      </TwoCol>
      <TwoCol>
        <Field
          label="Location"
          value={site.business.location}
          onChange={(location) =>
            setSite((current) => ({ ...current, business: { ...current.business, location } }))
          }
        />
        <Field
          label="Timezone"
          value={site.business.timezone}
          placeholder="Asia/Kolkata"
          onChange={(timezone) =>
            setSite((current) => ({ ...current, business: { ...current.business, timezone } }))
          }
        />
      </TwoCol>
      <h3 className="nx-inspector-group-title">Search</h3>
      <Field
        label="SEO title"
        value={site.seo?.title || ''}
        placeholder={site.business.name}
        onChange={(title) =>
          setSite((current) => ({
            ...current,
            seo: { ...current.seo, title: title || undefined },
          }))
        }
      />
      <Field
        label="SEO description"
        multiline
        rows={2}
        value={site.seo?.description || ''}
        onChange={(description) =>
          setSite((current) => ({
            ...current,
            seo: { ...current.seo, description: description || undefined },
          }))
        }
      />
      <h3 className="nx-inspector-group-title">Analytics</h3>
      <Field
        label="Google Analytics measurement ID"
        value={site.analytics?.googleMeasurementId || ''}
        placeholder="G-XXXXXXXXXX"
        maxLength={24}
        hint="From Google Analytics → Admin → Data streams. Visits are tracked on your public site after you publish."
        onChange={(value) =>
          setSite((current) => {
            const { analytics: _previous, ...rest } = current
            const id = value.trim().toUpperCase()
            return id ? { ...rest, analytics: { googleMeasurementId: id } } : rest
          })
        }
      />
      {gaId && !isGaMeasurementId(gaId) ? (
        <p className="nx-field-error" role="alert">
          That is not a measurement ID. It starts with G- followed by letters and numbers.
        </p>
      ) : null}
      <div className="nx-inspector-group">
        <h3 className="nx-inspector-group-title">Site-wide</h3>
        <div className="nx-inspector-links">
          <button type="button" className="nx-btn nx-btn-ghost" onClick={() => onSelect({ kind: 'footer' })}>
            Edit footer ({pages.length} pages)
          </button>
        </div>
      </div>
    </div>
  )
}

function DomainSettings({
  domains,
  onSaveDomains,
  domainsBusy,
  domainsMsg,
  domainDraft,
  setDomainDraft,
}: SiteSettingsProps) {
  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <h3 className="nx-inspector-group-title">Live on</h3>
      <div className="nx-domain-card">
        <span className="nx-label">Provider</span>
        <code>{domains.providerHost}/s/…</code>
        <p className="nx-store-hint">
          Your site renders here until a domain below is verified.
        </p>
      </div>

      <h3 className="nx-inspector-group-title">Virtual domain (free)</h3>
      <Field
        label="Subdomain"
        value={domainDraft.virtualSubdomain}
        placeholder={domains.virtualSubdomain}
        hint={`Serves at ${domainDraft.virtualSubdomain || domains.virtualSubdomain}.${domains.virtualDomain}`}
        onChange={(virtualSubdomain) =>
          setDomainDraft({ ...domainDraft, virtualSubdomain })
        }
      />
      <div className="nx-domain-card">
        <span className="nx-label">Your address</span>
        <code>{domains.virtualHost || '—'}</code>
      </div>

      <h3 className="nx-inspector-group-title">Custom domain</h3>
      <Field
        label="Domain"
        value={domainDraft.customDomain}
        placeholder="clinic.example.com"
        hint={`Point a CNAME at ${domains.cnameTarget}, then ask support to verify.`}
        onChange={(customDomain) => setDomainDraft({ ...domainDraft, customDomain })}
      />
      <div className="nx-domain-card">
        <span className="nx-label">Status</span>
        <span className={`nx-badge ${domains.customDomainVerified ? 'nx-badge-active' : 'nx-badge-inactive'}`}>
          {domains.customDomain
            ? domains.customDomainVerified
              ? 'Verified'
              : 'Waiting for DNS'
            : 'No custom domain'}
        </span>
      </div>
      <div className="nx-page-actions">
        <button
          type="button"
          className="nx-btn nx-btn-primary"
          disabled={domainsBusy}
          onClick={() =>
            void onSaveDomains({
              virtualSubdomain: domainDraft.virtualSubdomain,
              customDomain: domainDraft.customDomain,
            })
          }
        >
          {domainsBusy ? 'Saving…' : 'Save domains'}
        </button>
      </div>
      {domainsMsg ? (
        <p className={domainsMsg.kind === 'ok' ? 'nx-store-hint' : 'nx-store-error'}>
          {domainsMsg.text}
        </p>
      ) : null}
    </div>
  )
}

function ThemeSettings({ site, setSite, themes }: SiteSettingsProps) {
  const list = themes.length ? themes : FALLBACK_THEMES
  const overrides = site.theme.overrides || {}

  function setColor(key: (typeof SITE_COLOR_KEYS)[number], value: string) {
    setSite((current) => ({
      ...current,
      theme: {
        ...current.theme,
        overrides: {
          ...current.theme.overrides,
          colors: { ...(current.theme.overrides?.colors || {}), [key]: value },
        },
      },
    }))
  }

  function clearColor(key: (typeof SITE_COLOR_KEYS)[number]) {
    setSite((current) => {
      const colors = { ...(current.theme.overrides?.colors || {}) }
      delete colors[key]
      return {
        ...current,
        theme: { ...current.theme, overrides: { ...current.theme.overrides, colors } },
      }
    })
  }

  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <h3 className="nx-inspector-group-title">Theme</h3>
      <div className="nx-store-themes">
        {list.map((theme) => (
          <button
            key={theme.id}
            type="button"
            className={`nx-store-theme ${site.theme.id === theme.id ? 'nx-store-theme-active' : ''}`}
            onClick={() =>
              setSite((current) => ({ ...current, theme: { ...current.theme, id: theme.id } }))
            }
          >
            <p className="nx-store-theme-name">{theme.name}</p>
            <p className="nx-store-hint">{theme.description}</p>
          </button>
        ))}
      </div>

      <h3 className="nx-inspector-group-title">Colour palette</h3>
      <p className="nx-store-hint">Pick a palette, then adjust any colour below.</p>
      <div className="nx-store-palettes">
        {SITE_PALETTES.map((palette) => {
          const active = SITE_COLOR_KEYS.every((key) => overrides.colors?.[key] === palette.colors[key])
          return (
            <button
              key={palette.id}
              type="button"
              className={`nx-store-palette ${active ? 'nx-store-palette-active' : ''}`}
              onClick={() =>
                setSite((current) => ({
                  ...current,
                  theme: {
                    ...current.theme,
                    overrides: {
                      ...current.theme.overrides,
                      colors: { ...palette.colors },
                    },
                  },
                }))
              }
            >
              <span className="nx-store-palette-swatches" aria-hidden>
                {(['background', 'primary', 'accent', 'text'] as const).map((key) => (
                  <span key={key} style={{ background: palette.colors[key] }} />
                ))}
              </span>
              <span className="nx-store-palette-name">{palette.name}</span>
              <span className="nx-store-hint">{palette.description}</span>
            </button>
          )
        })}
      </div>

      <h3 className="nx-inspector-group-title">Colours</h3>
      <div className="nx-store-colors">
        {SITE_COLOR_KEYS.map((key) => {
          const value = overrides.colors?.[key]
          return (
            <div key={key} className="nx-store-color">
              <label className="nx-label">{SITE_COLOR_LABELS[key]}</label>
              <div className="nx-store-color-row">
                <input
                  type="color"
                  className="nx-store-swatch"
                  value={value || '#ffffff'}
                  onChange={(e) => setColor(key, e.target.value)}
                />
                <input
                  className="nx-input"
                  value={value || ''}
                  placeholder="inherit"
                  onChange={(e) =>
                    e.target.value ? setColor(key, e.target.value) : clearColor(key)
                  }
                />
              </div>
            </div>
          )
        })}
      </div>

      <h3 className="nx-inspector-group-title">Typography</h3>
      <TwoCol>
        <div>
          <label className="nx-label">Heading font</label>
          <select
            className="nx-select"
            value={overrides.fonts?.heading || ''}
            onChange={(e) =>
              setSite((current) => ({
                ...current,
                theme: {
                  ...current.theme,
                  overrides: {
                    ...current.theme.overrides,
                    fonts: {
                      ...(current.theme.overrides?.fonts || {}),
                      heading: e.target.value || undefined,
                    },
                  },
                },
              }))
            }
          >
            {FONT_OPTIONS.map((font) => (
              <option key={font.value} value={font.value}>
                {font.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="nx-label">Body font</label>
          <select
            className="nx-select"
            value={overrides.fonts?.body || ''}
            onChange={(e) =>
              setSite((current) => ({
                ...current,
                theme: {
                  ...current.theme,
                  overrides: {
                    ...current.theme.overrides,
                    fonts: {
                      ...(current.theme.overrides?.fonts || {}),
                      body: e.target.value || undefined,
                    },
                  },
                },
              }))
            }
          >
            {FONT_OPTIONS.map((font) => (
              <option key={font.value} value={font.value}>
                {font.label}
              </option>
            ))}
          </select>
        </div>
      </TwoCol>
      <Field
        label="Corner radius"
        value={overrides.radius || ''}
        placeholder="18px"
        onChange={(radius) =>
          setSite((current) => ({
            ...current,
            theme: {
              ...current.theme,
              overrides: { ...current.theme.overrides, radius: radius || undefined },
            },
          }))
        }
      />
      <div className="nx-page-actions">
        <button
          type="button"
          className="nx-btn nx-btn-ghost"
          disabled={!site.theme.overrides}
          onClick={() =>
            setSite((current) => ({ ...current, theme: { ...current.theme, overrides: undefined } }))
          }
        >
          Reset overrides
        </button>
      </div>
    </div>
  )
}

function OfferingsSettings({
  site,
  setSite,
  onSyncOfferings,
  frontdeskOfferingCount,
}: SiteSettingsProps) {
  function patch(id: string, next: Partial<SiteOffering>) {
    setSite((current) => ({
      ...current,
      offerings: current.offerings.map((o) => (o.id === id ? { ...o, ...next } : o)),
    }))
  }

  const categories = [...new Set(site.offerings.map((o) => o.category).filter(Boolean))] as string[]

  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <div className="nx-store-panel-head">
        <div>
          <h3 className="nx-inspector-group-title" style={{ margin: 0 }}>
            Catalog — {site.offerings.length}
          </h3>
          <p className="nx-store-hint">
            {frontdeskOfferingCount} in Front Desk. Titles and summaries sync from there.
          </p>
        </div>
        <button type="button" className="nx-btn nx-btn-ghost" onClick={() => void onSyncOfferings()}>
          Sync
        </button>
      </div>

      {site.offerings.length === 0 ? (
        <p className="nx-store-hint">No offerings yet — create them in Front Desk → Offerings.</p>
      ) : (
        site.offerings.map((offering) => (
          <details key={offering.id} className="nx-store-details">
            <summary>
              {offering.title}
              <span className="nx-store-hint" style={{ display: 'block' }}>
                {SITE_KIND_LABELS[offering.kind]} · {formatSitePrice(offering)}
              </span>
            </summary>
            <div className="nx-form-grid" style={{ gap: '0.6rem', paddingTop: '0.6rem' }}>
              <Field
                label="Summary"
                multiline
                rows={2}
                value={offering.summary}
                onChange={(summary) => patch(offering.id, { summary })}
              />
              <TwoCol>
                <SelectField
                  label="Kind"
                  value={offering.kind}
                  options={SITE_OFFERING_KINDS.map((kind) => ({
                    value: kind,
                    label: SITE_KIND_LABELS[kind],
                  }))}
                  onChange={(kind) => patch(offering.id, { kind: kind as SiteOfferingKind })}
                />
                <div>
                  <label className="nx-label">Category</label>
                  <input
                    className="nx-input"
                    list="nx-store-categories"
                    value={offering.category || ''}
                    placeholder={SITE_KIND_LABELS[offering.kind]}
                    onChange={(e) =>
                      patch(offering.id, { category: e.target.value || undefined })
                    }
                  />
                </div>
              </TwoCol>
              <ThreeCol>
                <Field
                  label="Price"
                  type="number"
                  min={0}
                  value={String(offering.price.amount)}
                  onChange={(value) =>
                    patch(offering.id, {
                      price: { ...offering.price, amount: Number(value) || 0 },
                    })
                  }
                />
                <Field
                  label="Currency"
                  maxLength={3}
                  value={offering.price.currency}
                  onChange={(currency) =>
                    patch(offering.id, {
                      price: { ...offering.price, currency: currency.toUpperCase() },
                    })
                  }
                />
                <SelectField
                  label="Per"
                  value={offering.price.unit}
                  options={SITE_OFFERING_UNITS.map((unit) => ({ value: unit, label: unit }))}
                  onChange={(unit) =>
                    patch(offering.id, {
                      price: { ...offering.price, unit: unit as SiteOfferingUnit },
                    })
                  }
                />
              </ThreeCol>
              <TwoCol>
                <Field
                  label="Badge"
                  value={offering.badge || ''}
                  onChange={(badge) => patch(offering.id, { badge: badge || undefined })}
                />
                <Field
                  label="Format"
                  value={offering.format || ''}
                  onChange={(format) => patch(offering.id, { format: format || undefined })}
                />
              </TwoCol>
              <Field
                label="Bullets (one per line)"
                multiline
                rows={2}
                value={offering.bullets.join('\n')}
                onChange={(value) => patch(offering.id, { bullets: linesToList(value) })}
              />
              <TwoCol>
                <SelectField
                  label="Button"
                  value={offering.action}
                  options={[
                    { value: 'book', label: 'Book' },
                    { value: 'inquire', label: 'Inquire' },
                  ]}
                  onChange={(action) =>
                    patch(offering.id, { action: action as 'book' | 'inquire' })
                  }
                />
                <CheckField
                  label="Featured"
                  checked={offering.featured}
                  onChange={(featured) => patch(offering.id, { featured })}
                />
              </TwoCol>
            </div>
          </details>
        ))
      )}
      <datalist id="nx-store-categories">
        {categories.map((category) => (
          <option key={category} value={category} />
        ))}
      </datalist>
    </div>
  )
}

function PopupSettings({ site, setSite, pages, onUpload }: SiteSettingsProps) {
  const popup: SitePopup = site.popup ?? {
    enabled: false,
    title: '',
    description: '',
    trigger: 'delay',
    delaySeconds: 5,
    frequency: 'once-per-visitor',
    dismissible: true,
  }

  function patch(next: Partial<SitePopup>) {
    setSite((current) => ({ ...current, popup: { ...popup, ...next } }))
  }

  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <CheckField
        label="Enable the pop-up"
        checked={popup.enabled}
        onChange={(enabled) => patch({ enabled })}
        hint="Shows on the published site; the sandbox shows it every reload."
      />
      <Field label="Title" value={popup.title} onChange={(title) => patch({ title })} />
      <Field
        label="Description"
        multiline
        value={popup.description}
        onChange={(description) => patch({ description })}
      />
      <MediaField
        label="Image"
        media={popup.media}
        onChange={(media) => patch({ media })}
        onUpload={onUpload}
      />
      <LinkTargetField
        label="Button"
        value={popup.button}
        onChange={(button) => patch({ button: button as LinkTarget | undefined })}
        pages={pages}
        offerings={site.offerings}
      />
      <TwoCol>
        <SelectField
          label="When to show"
          value={popup.trigger}
          options={[
            { value: 'delay', label: 'After a delay' },
            { value: 'load', label: 'On load' },
          ]}
          onChange={(trigger) => patch({ trigger: trigger as 'load' | 'delay' })}
        />
        {popup.trigger === 'delay' ? (
          <Field
            label="Delay (seconds)"
            type="number"
            min={0}
            max={120}
            value={String(popup.delaySeconds)}
            onChange={(value) =>
              patch({ delaySeconds: Math.min(120, Math.max(0, Number(value) || 0)) })
            }
          />
        ) : null}
      </TwoCol>
      <SelectField
        label="Frequency"
        value={popup.frequency}
        options={[
          { value: 'once-per-visitor', label: 'Once per visitor' },
          { value: 'every-visit', label: 'Every visit' },
        ]}
        onChange={(frequency) =>
          patch({ frequency: frequency as 'once-per-visitor' | 'every-visit' })
        }
      />
      <CheckField
        label="Dismissible"
        checked={popup.dismissible !== false}
        onChange={(dismissible) => patch({ dismissible })}
      />
    </div>
  )
}
