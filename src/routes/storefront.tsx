import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { getAccessToken } from '~/lib/session'
import {
  SITE_COLOR_KEYS,
  SITE_KIND_LABELS,
  SITE_OFFERING_KINDS,
  SITE_OFFERING_UNITS,
  siteFingerprint,
  type SiteColorKey,
  type SiteConfig,
  type SiteOffering,
  type SiteOfferingKind,
  type SiteOfferingUnit,
  type ThemeSummary,
} from '~/lib/storefront'
import { getStorefront, publishStorefront, saveStorefrontDraft } from '~/server/storefront'

export const Route = createFileRoute('/storefront')({
  component: () => (
    <FeatureGate feature="storefront">
      <StorefrontPage />
    </FeatureGate>
  ),
})

type Tab = 'content' | 'offerings' | 'theme'

const TABS: { id: Tab; label: string }[] = [
  { id: 'content', label: 'Content' },
  { id: 'offerings', label: 'Offerings' },
  { id: 'theme', label: 'Theme' },
]

function StorefrontPage() {
  const fetchStorefront = useCallback(
    (accessToken: string | undefined) => getStorefront({ data: { accessToken } }),
    [],
  )
  const state = useOwnerQuery(fetchStorefront, { requireAuth: true })
  const [draft, setDraft] = useState<SiteConfig | null>(null)
  const [saved, setSaved] = useState<SiteConfig | null>(null)
  const [tab, setTab] = useState<Tab>('content')
  const [busy, setBusy] = useState<null | 'save' | 'publish' | 'sync'>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [themes, setThemes] = useState<ThemeSummary[]>([])
  const [previewKey, setPreviewKey] = useState(0)
  const [publishedAt, setPublishedAt] = useState<string | null>(null)

  // `state.data` keeps a stable identity per load, so seeding from it here runs
  // once per fetch instead of on every render (a `[state]` dep would loop, since
  // `useOwnerQuery` returns a fresh wrapper object each render).
  const loaded = state.status === 'ready' ? state.data : null
  const dirtyRef = useRef(false)

  useEffect(() => {
    if (!loaded) return
    setThemes(loaded.themes)
    setPublishedAt(loaded.published?.publishedAt ?? null)
    // A refetch (e.g. returning to the tab) must never discard unsaved edits.
    if (dirtyRef.current) {
      if (loaded.syncError) setMsg({ kind: 'err', text: `Offering sync failed: ${loaded.syncError}` })
      return
    }
    setDraft(loaded.site)
    setSaved(loaded.site)
    if (loaded.draftError) {
      setMsg({ kind: 'err', text: loaded.draftError })
    } else if (loaded.syncError) {
      setMsg({ kind: 'err', text: `Offering sync failed: ${loaded.syncError}` })
    } else if (loaded.synced) {
      setMsg({ kind: 'ok', text: 'Offerings synced to the Notio Teams draft.' })
    }
  }, [loaded])

  const dirty = useMemo(
    () => siteFingerprint(draft) !== siteFingerprint(saved),
    [draft, saved],
  )
  dirtyRef.current = dirty

  const meta = loaded

  const update = useCallback((mutate: (site: SiteConfig) => SiteConfig) => {
    setDraft((current) => (current ? mutate(structuredClone(current)) : current))
  }, [])

  async function reloadPreview() {
    // Refresh the sandbox iframe so it reads the draft we just wrote.
    setPreviewKey((k) => k + 1)
  }

  async function onSave() {
    if (!draft) return
    setBusy('save')
    setMsg(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const result = await saveStorefrontDraft({ data: { accessToken, site: draft } })
      setDraft(result.site)
      setSaved(result.site)
      setMsg({
        kind: 'ok',
        text: 'Draft saved. Refresh the preview to see it in the sandbox.',
      })
      await reloadPreview()
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Draft save failed' })
    } finally {
      setBusy(null)
    }
  }

  async function onSyncOfferings() {
    if (dirtyRef.current && !confirm('Re-sync offerings? Your unsaved edits will be kept, but a reload discards them.')) {
      return
    }
    setBusy('sync')
    setMsg(null)
    try {
      // Re-opening the module re-reads Front Desk offerings and folds them into
      // the Notio Teams draft server-side.
      await state.reload()
      setMsg({ kind: 'ok', text: 'Offerings pulled from Front Desk and synced.' })
      await reloadPreview()
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Sync failed' })
    } finally {
      setBusy(null)
    }
  }

  async function onPublish() {
    if (!draft) return
    if (!confirm(`Publish “${draft.business.name}” to ${meta?.publicUrl || 'the public site'}?`)) {
      return
    }
    setBusy('publish')
    setMsg(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const result = await publishStorefront({ data: { accessToken, site: draft } })
      setDraft(result.site)
      setSaved(result.site)
      setPublishedAt(result.publishedAt)
      setMsg({
        kind: 'ok',
        text: `Published. Live at ${result.publicPath} — open ${result.publicUrl}`,
      })
      await reloadPreview()
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Publish failed' })
    } finally {
      setBusy(null)
    }
  }

  if (state.status === 'loading') {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>Opening storefront…</p>
      </AppShell>
    )
  }
  if (state.status === 'error') {
    return (
      <AppShell>
        <div className="nx-callout">{state.message}</div>
      </AppShell>
    )
  }
  if (!draft || !meta) {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>No storefront draft yet.</p>
      </AppShell>
    )
  }

  return (
    <AppShell subtitle={`Storefront · /sandbox/${meta.ownerSlug}`}>
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Storefront</h1>
          <p>
            Build and preview your public page, then publish it. Offerings come from Front Desk —
            edits here stay in the draft until you publish.
          </p>
        </div>
        <div className="nx-page-actions">
          <Link to="/offerings" className="nx-btn nx-btn-ghost">
            Manage offerings
          </Link>
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            onClick={onSyncOfferings}
            disabled={busy !== null}
          >
            {busy === 'sync' ? 'Syncing…' : 'Sync offerings'}
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            onClick={onSave}
            disabled={busy !== null || !dirty}
          >
            {busy === 'save' ? 'Saving…' : dirty ? 'Save draft' : 'Draft saved'}
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-primary"
            onClick={onPublish}
            disabled={busy !== null}
          >
            {busy === 'publish' ? 'Publishing…' : 'Publish'}
          </button>
        </div>
      </header>

      <div className="nx-store-status nx-animate-in">
        <div>
          <span className="nx-label">Sandbox</span>
          <a href={meta.sandboxUrl} target="_blank" rel="noreferrer">
            {meta.sandboxUrl}
          </a>
        </div>
        <div>
          <span className="nx-label">Public site</span>
          <a href={meta.publicUrl} target="_blank" rel="noreferrer">
            {meta.publicUrl}
          </a>
        </div>
        <div>
          <span className="nx-label">Status</span>
          <span className={`nx-badge ${publishedAt ? 'nx-badge-active' : 'nx-badge-inactive'}`}>
            {publishedAt ? `Published ${formatWhen(publishedAt)}` : 'Not published yet'}
          </span>
        </div>
        <div>
          <span className="nx-label">Offerings</span>
          <span>
            {meta.offeringCount} on the site · {meta.frontdeskOfferingCount} in Front Desk
          </span>
        </div>
        {dirty ? (
          <div>
            <span className="nx-label">Unsaved</span>
            <span>Draft has unpublished edits</span>
          </div>
        ) : null}
      </div>

      {msg ? (
        <p
          className={msg.kind === 'ok' ? 'nx-panel-muted' : 'nx-callout'}
          style={{ marginTop: '0.75rem' }}
        >
          {msg.text}
        </p>
      ) : null}

      <div className="nx-store-layout">
        <section className="nx-panel nx-animate-in">
          <div className="nx-store-tabs" role="tablist" aria-label="Storefront editor">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`nx-store-tab ${tab === t.id ? 'nx-store-tab-active' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'content' ? <ContentPanel site={draft} update={update} /> : null}
          {tab === 'offerings' ? <OfferingsPanel site={draft} update={update} /> : null}
          {tab === 'theme' ? (
            <ThemePanel site={draft} update={update} themes={themes} />
          ) : null}
        </section>

        <section className="nx-store-preview nx-animate-in-delay">
          <div className="nx-store-preview-bar">
            <span className="nx-store-dot" />
            <span className="nx-store-dot" />
            <span className="nx-store-dot" />
            <span className="nx-store-preview-url">sandbox · {meta.ownerSlug} · draft</span>
            <button
              type="button"
              className="nx-btn nx-btn-ghost nx-store-refresh"
              onClick={() => void reloadPreview()}
              title="Reload the sandbox preview"
            >
              Refresh
            </button>
          </div>
          <iframe
            key={previewKey}
            className="nx-store-frame"
            title="Storefront sandbox preview"
            src={meta.sandboxUrl}
            loading="lazy"
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
          />
        </section>
      </div>
    </AppShell>
  )
}

function formatWhen(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
}

function Field({
  label,
  value,
  onChange,
  multiline,
  placeholder,
  hint,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  multiline?: boolean
  placeholder?: string
  hint?: string
}) {
  return (
    <div>
      <label className="nx-label">{label}</label>
      {multiline ? (
        <textarea
          className="nx-textarea"
          rows={3}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          className="nx-input"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {hint ? <p className="nx-store-hint">{hint}</p> : null}
    </div>
  )
}

function ContentPanel({
  site,
  update,
}: {
  site: SiteConfig
  update: (mutate: (site: SiteConfig) => SiteConfig) => void
}) {
  const mailtoFor = (email: string) =>
    email ? `mailto:${email}?subject=Book%20%2F%20inquire` : '#contact'

  return (
    <div className="nx-form-grid" style={{ gap: '1rem' }}>
      <h2 className="nx-panel-title" style={{ margin: 0 }}>
        Business
      </h2>
      <Field
        label="Business name"
        value={site.business.name}
        onChange={(v) =>
          update((d) => ({ ...d, business: { ...d.business, name: v } }))
        }
        hint="Shown on the hero, footer and browser tab."
      />
      <div className="nx-store-two">
        <Field
          label="Tagline"
          value={site.business.tagline}
          onChange={(v) =>
            update((d) => ({ ...d, business: { ...d.business, tagline: v } }))
          }
        />
        <Field
          label="Logo text"
          value={site.business.logoText}
          placeholder="RP"
          onChange={(v) =>
            update((d) => ({ ...d, business: { ...d.business, logoText: v.slice(0, 4) } }))
          }
        />
      </div>
      <div className="nx-store-two">
        <Field
          label="Location"
          value={site.business.location}
          onChange={(v) =>
            update((d) => ({ ...d, business: { ...d.business, location: v } }))
          }
        />
        <Field
          label="Contact phone"
          value={site.business.contactPhone}
          onChange={(v) =>
            update((d) => ({ ...d, business: { ...d.business, contactPhone: v } }))
          }
        />
      </div>
      <Field
        label="Contact email"
        value={site.business.contactEmail}
        onChange={(v) =>
          update((d) => ({
            ...d,
            business: { ...d.business, contactEmail: v },
            sections: {
              ...d.sections,
              cta: {
                ...d.sections.cta,
                primaryCta: { ...d.sections.cta.primaryCta, href: mailtoFor(v) },
              },
            },
          }))
        }
        hint="Used by the “Book / Inquire” buttons until checkout ships."
      />

      <h2 className="nx-panel-title" style={{ margin: '0.5rem 0 0' }}>
        Hero
      </h2>
      <Field
        label="Eyebrow"
        value={site.sections.hero.eyebrow}
        placeholder="1:1 coaching · Bengaluru + online"
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: { ...d.sections, hero: { ...d.sections.hero, eyebrow: v } },
          }))
        }
      />
      <Field
        label="Headline"
        multiline
        value={site.sections.hero.headline}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: { ...d.sections, hero: { ...d.sections.hero, headline: v } },
          }))
        }
      />
      <Field
        label="Subheadline"
        multiline
        value={site.sections.hero.subheadline}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: { ...d.sections, hero: { ...d.sections.hero, subheadline: v } },
          }))
        }
      />
      <Field
        label="Highlights (one per line)"
        multiline
        value={site.sections.hero.highlights.join('\n')}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: {
              ...d.sections,
              hero: { ...d.sections.hero, highlights: splitLines(v) },
            },
          }))
        }
      />

      <h2 className="nx-panel-title" style={{ margin: '0.5rem 0 0' }}>
        About
      </h2>
      <Field
        label="Heading"
        value={site.sections.about.heading}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: { ...d.sections, about: { ...d.sections.about, heading: v } },
          }))
        }
      />
      <Field
        label="Paragraphs (blank line between)"
        multiline
        value={site.sections.about.body.join('\n\n')}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: {
              ...d.sections,
              about: { ...d.sections.about, body: v.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean) },
            },
          }))
        }
      />
      <Field
        label="Bullets (one per line)"
        multiline
        value={site.sections.about.bullets.join('\n')}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: {
              ...d.sections,
              about: { ...d.sections.about, bullets: splitLines(v) },
            },
          }))
        }
      />
      <Field
        label="Signature"
        value={site.sections.about.signature || ''}
        placeholder="— Your name"
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: {
              ...d.sections,
              about: { ...d.sections.about, ...(v.trim() ? { signature: v } : { signature: undefined }) },
            },
          }))
        }
      />

      <h2 className="nx-panel-title" style={{ margin: '0.5rem 0 0' }}>
        Call to action
      </h2>
      <Field
        label="CTA heading"
        value={site.sections.cta.heading}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: { ...d.sections, cta: { ...d.sections.cta, heading: v } },
          }))
        }
      />
      <Field
        label="CTA body"
        multiline
        value={site.sections.cta.body}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: { ...d.sections, cta: { ...d.sections.cta, body: v } },
          }))
        }
      />
      <div className="nx-store-two">
        <Field
          label="Button label"
          value={site.sections.cta.primaryCta.label}
          onChange={(v) =>
            update((d) => ({
              ...d,
              sections: {
                ...d.sections,
                cta: {
                  ...d.sections.cta,
                  primaryCta: { ...d.sections.cta.primaryCta, label: v },
                },
              },
            }))
          }
        />
        <Field
          label="Button link"
          value={site.sections.cta.primaryCta.href}
          hint="mailto:, tel:, https:// or #anchor"
          onChange={(v) =>
            update((d) => ({
              ...d,
              sections: {
                ...d.sections,
                cta: {
                  ...d.sections.cta,
                  primaryCta: { ...d.sections.cta.primaryCta, href: v },
                },
              },
            }))
          }
        />
      </div>
      <Field
        label="CTA note"
        value={site.sections.cta.note}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: { ...d.sections, cta: { ...d.sections.cta, note: v } },
          }))
        }
      />

      <h2 className="nx-panel-title" style={{ margin: '0.5rem 0 0' }}>
        Footer & SEO
      </h2>
      <Field
        label="Footer note"
        value={site.sections.footer.note}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: { ...d.sections, footer: { ...d.sections.footer, note: v } },
          }))
        }
      />
      <div className="nx-store-two">
        <Field
          label="SEO title"
          value={site.seo?.title || ''}
          onChange={(v) =>
            update((d) => ({
              ...d,
              seo: { ...d.seo, title: v, description: d.seo?.description },
            }))
          }
        />
        <label className="nx-store-check">
          <input
            type="checkbox"
            checked={site.sections.footer.showContact}
            onChange={(e) =>
              update((d) => ({
                ...d,
                sections: {
                  ...d.sections,
                  footer: { ...d.sections.footer, showContact: e.target.checked },
                },
              }))
            }
          />
          Show contact in footer
        </label>
      </div>
      <Field
        label="SEO description"
        multiline
        value={site.seo?.description || ''}
        onChange={(v) =>
          update((d) => ({ ...d, seo: { ...d.seo, description: v } }))
        }
      />
    </div>
  )
}

function splitLines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function OfferingsPanel({
  site,
  update,
}: {
  site: SiteConfig
  update: (mutate: (site: SiteConfig) => SiteConfig) => void
}) {
  const showKinds = site.sections.offerings.showKinds
  const visible = (kind: SiteOfferingKind) => showKinds.length === 0 || showKinds.includes(kind)

  function toggleKind(kind: SiteOfferingKind, shown: boolean) {
    update((d) => {
      const all = SITE_OFFERING_KINDS.filter((k) => d.offerings.some((o) => o.kind === k))
      const current = d.sections.offerings.showKinds.length ? d.sections.offerings.showKinds : all
      const next = shown
        ? [...new Set([...current, kind])]
        : current.filter((k) => k !== kind)
      return {
        ...d,
        sections: {
          ...d.sections,
          offerings: {
            ...d.sections.offerings,
            showKinds: next.length === all.length ? [] : next,
          },
        },
      }
    })
  }

  function patchOffering(index: number, patch: Partial<SiteOffering>) {
    update((d) => {
      const offerings = [...d.offerings]
      offerings[index] = { ...offerings[index]!, ...patch }
      return { ...d, offerings }
    })
  }

  return (
    <div className="nx-form-grid" style={{ gap: '1rem' }}>
      <h2 className="nx-panel-title" style={{ margin: 0 }}>
        Offerings — {site.offerings.length}
      </h2>
      <p className="nx-panel-muted" style={{ margin: 0 }}>
        Titles and summaries are synced from Front Desk{' '}
        <Link to="/offerings" style={{ color: 'var(--nx-accent-deep)' }}>
          Offerings
        </Link>
        . Price, badge and button style are set here and survive a sync.
      </p>
      <Field
        label="Section heading"
        value={site.sections.offerings.heading}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: {
              ...d.sections,
              offerings: { ...d.sections.offerings, heading: v },
            },
          }))
        }
      />
      <Field
        label="Section subheading"
        value={site.sections.offerings.subheading}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: {
              ...d.sections,
              offerings: { ...d.sections.offerings, subheading: v },
            },
          }))
        }
      />
      <Field
        label="Empty note"
        value={site.sections.offerings.emptyNote}
        onChange={(v) =>
          update((d) => ({
            ...d,
            sections: {
              ...d.sections,
              offerings: { ...d.sections.offerings, emptyNote: v },
            },
          }))
        }
        hint="Shown when no offerings exist yet."
      />

      {site.offerings.length === 0 ? (
        <p className="nx-callout" style={{ margin: 0 }}>
          No offerings yet. Create one in <Link to="/offerings">Offerings</Link>, then press{' '}
          <strong>Sync offerings</strong>.
        </p>
      ) : (
        site.offerings.map((offering, index) => (
          <div key={offering.id} className="nx-store-offering">
            <div className="nx-store-offering-head">
              <div>
                <p className="nx-store-offering-title">{offering.title}</p>
                <p className="nx-store-hint">
                  {SITE_KIND_LABELS[offering.kind]} · {offering.id.slice(0, 8)}
                </p>
              </div>
              <label className="nx-store-check">
                <input
                  type="checkbox"
                  checked={visible(offering.kind)}
                  onChange={(e) => toggleKind(offering.kind, e.target.checked)}
                />
                Show
              </label>
            </div>
            <div className="nx-store-two">
              <div>
                <label className="nx-label">Kind</label>
                <select
                  className="nx-select"
                  value={offering.kind}
                  onChange={(e) =>
                    patchOffering(index, { kind: e.target.value as SiteOfferingKind })
                  }
                >
                  {SITE_OFFERING_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {SITE_KIND_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="nx-label">Button</label>
                <select
                  className="nx-select"
                  value={offering.action}
                  onChange={(e) =>
                    patchOffering(index, { action: e.target.value as 'book' | 'inquire' })
                  }
                >
                  <option value="book">Book</option>
                  <option value="inquire">Inquire</option>
                </select>
              </div>
            </div>
            <Field
              label="Summary"
              multiline
              value={offering.summary}
              onChange={(v) => patchOffering(index, { summary: v })}
            />
            <div className="nx-store-three">
              <div>
                <label className="nx-label">Price</label>
                <input
                  className="nx-input"
                  type="number"
                  min={0}
                  step="1"
                  value={offering.price.amount}
                  onChange={(e) =>
                    patchOffering(index, {
                      price: { ...offering.price, amount: Number(e.target.value) || 0 },
                    })
                  }
                />
              </div>
              <div>
                <label className="nx-label">Currency</label>
                <input
                  className="nx-input"
                  value={offering.price.currency}
                  maxLength={3}
                  onChange={(e) =>
                    patchOffering(index, {
                      price: { ...offering.price, currency: e.target.value.toUpperCase() },
                    })
                  }
                />
              </div>
              <div>
                <label className="nx-label">Per</label>
                <select
                  className="nx-select"
                  value={offering.price.unit}
                  onChange={(e) =>
                    patchOffering(index, {
                      price: { ...offering.price, unit: e.target.value as SiteOfferingUnit },
                    })
                  }
                >
                  {SITE_OFFERING_UNITS.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="nx-store-two">
              <Field
                label="Badge"
                value={offering.badge || ''}
                placeholder="Most booked"
                onChange={(v) =>
                  patchOffering(index, v.trim() ? { badge: v } : { badge: undefined })
                }
              />
              <Field
                label="Format"
                value={offering.format || ''}
                placeholder="Online or in-studio"
                onChange={(v) =>
                  patchOffering(index, v.trim() ? { format: v } : { format: undefined })
                }
              />
            </div>
            <label className="nx-store-check">
              <input
                type="checkbox"
                checked={offering.featured}
                onChange={(e) => patchOffering(index, { featured: e.target.checked })}
              />
              Feature this offering
            </label>
          </div>
        ))
      )}
    </div>
  )
}

function ThemePanel({
  site,
  update,
  themes,
}: {
  site: SiteConfig
  update: (mutate: (site: SiteConfig) => SiteConfig) => void
  themes: ThemeSummary[]
}) {
  const overrides = site.theme.overrides || {}

  function setColor(key: SiteColorKey, value: string) {
    update((d) => ({
      ...d,
      theme: {
        ...d.theme,
        overrides: {
          ...d.theme.overrides,
          colors: { ...(d.theme.overrides?.colors || {}), [key]: value },
        },
      },
    }))
  }

  function clearColor(key: SiteColorKey) {
    update((d) => {
      const colors = { ...(d.theme.overrides?.colors || {}) }
      delete colors[key]
      return {
        ...d,
        theme: {
          ...d.theme,
          overrides: { ...d.theme.overrides, colors },
        },
      }
    })
  }

  return (
    <div className="nx-form-grid" style={{ gap: '1rem' }}>
      <h2 className="nx-panel-title" style={{ margin: 0 }}>
        Theme
      </h2>
      <div className="nx-store-themes">
        {themes.map((theme) => (
          <button
            key={theme.id}
            type="button"
            className={`nx-store-theme ${site.theme.id === theme.id ? 'nx-store-theme-active' : ''}`}
            onClick={() =>
              update((d) => ({ ...d, theme: { ...d.theme, id: theme.id } }))
            }
          >
            <p className="nx-store-theme-name">{theme.name}</p>
            <p className="nx-store-hint">{theme.description}</p>
          </button>
        ))}
      </div>

      <h3 className="nx-panel-title" style={{ margin: '0.5rem 0 0', fontSize: '0.95rem' }}>
        Colours
      </h3>
      <p className="nx-panel-muted" style={{ margin: 0 }}>
        Overrides apply on top of the theme tokens. Clear one to inherit the theme default.
      </p>
      <div className="nx-store-colors">
        {SITE_COLOR_KEYS.map((key) => {
          const value = overrides.colors?.[key]
          return (
            <div key={key} className="nx-store-color">
              <label className="nx-label">{key}</label>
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
      <div className="nx-page-actions">
        <button
          type="button"
          className="nx-btn nx-btn-ghost"
          onClick={() =>
            update((d) => ({ ...d, theme: { ...d.theme, overrides: undefined } }))
          }
          disabled={!site.theme.overrides}
        >
          Reset overrides
        </button>
      </div>
    </div>
  )
}
