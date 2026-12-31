import { useEffect, useState } from 'react'
import { Group } from '~/components/storefront/bits'
import { CheckField, Colour, Field, LinesField, MediaField, SelectField, ThreeCol, TwoCol } from '~/components/storefront/fields'
import { uploadMedia } from '~/lib/media-upload'
import {
  FALLBACK_THEMES,
  FONT_OPTIONS,
  SITE_COLOR_KEYS,
  SITE_COLOR_LABELS,
  SITE_KIND_LABELS,
  SITE_OFFERING_KINDS,
  SITE_OFFERING_UNITS,
  SITE_PALETTES,
  formatSitePrice,
  isGaMeasurementId,
  type SiteConfig,
  type SiteOffering,
  type SiteOfferingKind,
  type SiteOfferingUnit,
  type SiteThemeOverrides,
  type ThemeSummary,
} from '~/lib/site-config'
import type { StorefrontDomains } from '~/lib/types'

export interface SiteSettingsProps {
  site: SiteConfig
  setSite: (mutate: (site: SiteConfig) => SiteConfig) => void
  themes: ThemeSummary[]
  domains: StorefrontDomains
  /** Saves at once, apart from the draft. Answers in words. */
  onSaveDomains: (patch: { virtualSubdomain: string; customDomain: string }) => Promise<string>
  /** Brings in what changed on the Offerings page. */
  onSync: () => void
}

/** What holds for every page. */
export function SiteSettings(props: SiteSettingsProps) {
  return (
    <>
      <Group title="Colours and fonts" open>
        <ThemeFields {...props} />
      </Group>
      <Group title="Name and logo">
        <BrandFields {...props} />
      </Group>
      <Group title="Contact details">
        <ContactFields {...props} />
      </Group>
      <Group title="Web address">
        <DomainFields {...props} />
      </Group>
      <Group title="Google, sharing and visits">
        <SearchFields {...props} />
      </Group>
      <Group title="Offerings on the website">
        <OfferingFields {...props} />
      </Group>
    </>
  )
}

type Props = Pick<SiteSettingsProps, 'site' | 'setSite'>

const setBusiness = (setSite: Props['setSite']) => (patch: Partial<SiteConfig['business']>) => setSite((now) => ({ ...now, business: { ...now.business, ...patch } }))

export function BrandFields({ site, setSite }: Props) {
  const { business } = site
  const set = setBusiness(setSite)
  return (
    <>
      <Field label="Business name" value={business.name} onChange={(name) => set({ name })} />
      <Field label="Short line about it" value={business.tagline} onChange={(tagline) => set({ tagline })} />
      <MediaField label="Logo" imagesOnly media={business.logoUrl ? { type: 'image', url: business.logoUrl, alt: business.name } : undefined} onChange={(media) => set({ logoUrl: media?.url || undefined })} onUpload={uploadMedia} />
      <Field label="Letters when there is no logo" value={business.logoText} maxLength={4} placeholder="AB" onChange={(logoText) => set({ logoText })} />
    </>
  )
}

function ContactFields({ site, setSite }: Props) {
  const { business } = site
  const set = setBusiness(setSite)
  return (
    <>
      <Field label="Email" type="email" value={business.contactEmail} onChange={(contactEmail) => set({ contactEmail })} />
      <Field label="Phone" type="tel" value={business.contactPhone} onChange={(contactPhone) => set({ contactPhone })} />
      <Field label="Place" value={business.location} onChange={(location) => set({ location })} />
      <Field label="Time zone" value={business.timezone} placeholder="Asia/Kolkata" onChange={(timezone) => set({ timezone })} />
    </>
  )
}

/* ---------------- colours and fonts ---------------- */

function ThemeFields({ site, setSite, themes }: SiteSettingsProps) {
  const own = site.theme.overrides ?? {}
  const set = (change: (own: SiteThemeOverrides) => SiteThemeOverrides) =>
    setSite((now) => ({ ...now, theme: { ...now.theme, overrides: change(now.theme.overrides ?? {}) } }))
  const colour = (key: (typeof SITE_COLOR_KEYS)[number], value: string | undefined) =>
    set((o) => {
      const colors = { ...o.colors }
      if (value) colors[key] = value
      else delete colors[key]
      return { ...o, colors }
    })
  const fonts = FONT_OPTIONS.map((f) => (f.value ? f : { ...f, label: 'As the theme' }))

  return (
    <>
      <div className="nx-store-themes" role="group" aria-label="Theme">
        {(themes.length ? themes : FALLBACK_THEMES).map((theme) => (
          <button key={theme.id} type="button" aria-pressed={site.theme.id === theme.id} className="nx-store-theme" onClick={() => setSite((now) => ({ ...now, theme: { ...now.theme, id: theme.id } }))}>
            <strong>{theme.name}</strong>
            <span className="nx-store-hint">{theme.description}</span>
          </button>
        ))}
      </div>
      <div className="nx-store-palettes" role="group" aria-label="Ready-made colours">
        {SITE_PALETTES.map((palette) => (
          <button
            key={palette.id}
            type="button"
            className="nx-store-palette"
            aria-pressed={SITE_COLOR_KEYS.every((key) => own.colors?.[key] === palette.colors[key])}
            onClick={() => set((o) => ({ ...o, colors: { ...palette.colors } }))}
          >
            <span className="nx-store-palette-swatches" aria-hidden>
              {(['background', 'primary', 'accent', 'text'] as const).map((key) => (
                <span key={key} style={{ background: palette.colors[key] }} />
              ))}
            </span>
            <strong>{palette.name}</strong>
          </button>
        ))}
      </div>
      <TwoCol>
        <SelectField label="Heading letters" value={own.fonts?.heading ?? ''} options={fonts} onChange={(heading) => set((o) => ({ ...o, fonts: { ...o.fonts, heading: heading || undefined } }))} />
        <SelectField label="Text letters" value={own.fonts?.body ?? ''} options={fonts} onChange={(body) => set((o) => ({ ...o, fonts: { ...o.fonts, body: body || undefined } }))} />
      </TwoCol>
      <details className="nx-store-details">
        <summary>Pick every colour yourself</summary>
        <div className="nx-sb-fields">
          {SITE_COLOR_KEYS.map((key) => (
            <Colour key={key} label={SITE_COLOR_LABELS[key]} value={own.colors?.[key]} onChange={(value) => colour(key, value)} />
          ))}
          <Field label="Round corners" value={own.radius ?? ''} placeholder="18px" onChange={(radius) => set((o) => ({ ...o, radius: radius || undefined }))} />
        </div>
      </details>
      <button type="button" className="nx-btn nx-btn-ghost" disabled={!site.theme.overrides} onClick={() => setSite((now) => ({ ...now, theme: { ...now.theme, overrides: undefined } }))}>
        Back to the theme’s own look
      </button>
    </>
  )
}

/* ---------------- web address ---------------- */

function DomainFields({ domains, onSaveDomains }: SiteSettingsProps) {
  const [free, setFree] = useState(domains.virtualSubdomain)
  const [own, setOwn] = useState(domains.customDomain ?? '')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => {
    setFree(domains.virtualSubdomain)
    setOwn(domains.customDomain ?? '')
  }, [domains])
  const changed = free !== domains.virtualSubdomain || own !== (domains.customDomain ?? '')

  return (
    <form
      className="nx-sb-fields"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setSaid(null)
        try {
          setSaid({ ok: true, text: await onSaveDomains({ virtualSubdomain: free, customDomain: own }) })
        } catch (err) {
          setSaid({ ok: false, text: err instanceof Error ? err.message : 'The address was not saved. Try again.' })
        } finally {
          setBusy(false)
        }
      }}
    >
      <Field label="Your free address" value={free} placeholder={domains.virtualSubdomain} hint={`${free || domains.virtualSubdomain}.${domains.virtualDomain}`} onChange={setFree} />
      <Field label="Your own domain" value={own} placeholder="clinic.example.com" hint={`Where you bought the domain, add a CNAME record that points to ${domains.cnameTarget}. Then ask us to check it.`} onChange={setOwn} />
      {domains.customDomain ? (
        <span className={`nx-badge ${domains.customDomainVerified ? 'nx-badge-active' : 'nx-badge-inactive'}`}>{domains.customDomainVerified ? 'Your domain works' : 'Waiting for your domain'}</span>
      ) : null}
      <button type="submit" className="nx-btn nx-btn-ghost" disabled={busy || !changed}>
        {busy ? 'Saving…' : 'Save the address'}
      </button>
      {said ? (
        <p className={said.ok ? 'nx-store-hint' : 'nx-store-error'} role={said.ok ? 'status' : 'alert'}>
          {said.text}
        </p>
      ) : null}
    </form>
  )
}

/* ---------------- Google and sharing ---------------- */

function SearchFields({ site, setSite }: Props) {
  const ga = site.analytics?.googleMeasurementId ?? ''
  const seo = (patch: Partial<NonNullable<SiteConfig['seo']>>) => setSite((now) => ({ ...now, seo: { ...now.seo, ...patch } }))
  return (
    <>
      <Field label="Title in Google" value={site.seo?.title ?? ''} placeholder={site.business.name} hint="For pages that have none of their own." onChange={(title) => seo({ title: title || undefined })} />
      <Field label="Description in Google" multiline rows={3} value={site.seo?.description ?? ''} onChange={(description) => seo({ description: description || undefined })} />
      <MediaField label="Picture when someone shares your link" imagesOnly media={site.seo?.imageUrl ? { type: 'image', url: site.seo.imageUrl, alt: 'Share picture' } : undefined} onChange={(media) => seo({ imageUrl: media?.url || undefined })} onUpload={uploadMedia} />
      <MediaField label="Small picture in the browser tab" imagesOnly media={site.faviconUrl ? { type: 'image', url: site.faviconUrl, alt: 'Tab picture' } : undefined} onChange={(media) => setSite((now) => ({ ...now, faviconUrl: media?.url || undefined }))} onUpload={uploadMedia} />
      <Field
        label="Google Analytics number"
        value={ga}
        placeholder="G-XXXXXXXXXX"
        maxLength={24}
        hint="It counts your visitors. Find it in Google Analytics under Admin, Data streams."
        onChange={(value) =>
          setSite((now) => {
            const { analytics: _before, ...rest } = now
            const id = value.trim().toUpperCase()
            return id ? { ...rest, analytics: { googleMeasurementId: id } } : rest
          })
        }
      />
      {ga && !isGaMeasurementId(ga) ? (
        <p className="nx-field-error" role="alert">
          That is not the right number. It starts with G-, then letters and numbers.
        </p>
      ) : null}
    </>
  )
}

/* ---------------- offerings ---------------- */

function OfferingFields({ site, setSite, onSync }: SiteSettingsProps) {
  const groups = [...new Set(site.offerings.map((o) => o.category).filter((c): c is string => Boolean(c)))]
  const patch = (id: string, next: Partial<SiteOffering>) => setSite((now) => ({ ...now, offerings: now.offerings.map((o) => (o.id === id ? { ...o, ...next } : o)) }))
  return (
    <>
      <p className="nx-store-hint">Your public offerings come here by themselves. Names, words and pictures follow the Offerings page. The rest is set here.</p>
      <button type="button" className="nx-btn nx-btn-ghost" onClick={onSync}>
        Bring in the latest now
      </button>
      {site.offerings.map((offering) => (
        <details key={offering.id} className="nx-store-details">
          <summary>
            {offering.title}
            <span className="nx-store-hint">
              {SITE_KIND_LABELS[offering.kind]} · {formatSitePrice(offering)}
            </span>
          </summary>
          <div className="nx-sb-fields">
            <TwoCol>
              <SelectField label="Kind" value={offering.kind} options={SITE_OFFERING_KINDS.map((kind) => ({ value: kind, label: SITE_KIND_LABELS[kind] }))} onChange={(kind: SiteOfferingKind) => patch(offering.id, { kind })} />
              <div>
                <label className="nx-label" htmlFor={`group-${offering.id}`}>
                  Group
                </label>
                <input id={`group-${offering.id}`} className="nx-input" list="nx-store-groups" value={offering.category ?? ''} placeholder={SITE_KIND_LABELS[offering.kind]} onChange={(e) => patch(offering.id, { category: e.target.value || undefined })} />
              </div>
            </TwoCol>
            <ThreeCol>
              <Field label="Price" type="number" min={0} value={String(offering.price.amount)} onChange={(amount) => patch(offering.id, { price: { ...offering.price, amount: Number(amount) || 0 } })} />
              <Field label="Currency" maxLength={3} value={offering.price.currency} onChange={(currency) => patch(offering.id, { price: { ...offering.price, currency: currency.toUpperCase() } })} />
              <SelectField label="For each" value={offering.price.unit} options={SITE_OFFERING_UNITS.map((unit) => ({ value: unit, label: unit }))} onChange={(unit: SiteOfferingUnit) => patch(offering.id, { price: { ...offering.price, unit } })} />
            </ThreeCol>
            <TwoCol>
              <Field label="Label on the card" value={offering.badge ?? ''} placeholder="New" onChange={(badge) => patch(offering.id, { badge: badge || undefined })} />
              <Field label="How it is given" value={offering.format ?? ''} placeholder="Online" onChange={(format) => patch(offering.id, { format: format || undefined })} />
            </TwoCol>
            <LinesField label="List" value={offering.bullets} onChange={(bullets) => patch(offering.id, { bullets })} />
            <TwoCol>
              <SelectField
                label="Button"
                value={offering.action}
                options={[
                  { value: 'book', label: 'Book' },
                  { value: 'inquire', label: 'Ask about it' },
                ]}
                onChange={(action) => patch(offering.id, { action })}
              />
              <CheckField label="Make it stand out" checked={offering.featured} onChange={(featured) => patch(offering.id, { featured })} />
            </TwoCol>
          </div>
        </details>
      ))}
      <datalist id="nx-store-groups">
        {groups.map((group) => (
          <option key={group} value={group} />
        ))}
      </datalist>
    </>
  )
}
