import { useState } from 'react'
import { MoreToggle } from '~/components/MoreToggle'
import {
  CheckField,
  Field,
  LinkTargetField,
  MediaField,
  SelectField,
  ThreeCol,
  TwoCol,
  linesToList,
} from '~/components/storefront/fields'
import type { Selection } from '~/components/storefront/layer-tree'
import {
  FONT_OPTIONS,
  SECTION_LABELS,
  SIZE_LABELS,
  SIZE_OPTIONS,
  type ColumnBlock,
  type LinkTarget,
  type Media,
  type Page,
  type Section,
  type SiteConfig,
  type SiteFooter,
  type SitePopup,
  type Size,
  type TimelineItem,
  type Typography,
} from '~/lib/site-config'

export interface InspectorProps {
  site: SiteConfig
  pages: Page[]
  selection: Selection
  setSite: (mutate: (site: SiteConfig) => SiteConfig) => void
  onUpload: (file: File) => Promise<{ url: string; type: 'image' | 'video' }>
  onSelectionChange: (selection: Selection) => void
}

/**
 * Right panel. Opens on whatever layer is selected in the tree and edits that
 * layer only — text, media, links, and the per-section typography/colour block.
 */
export function Inspector(props: InspectorProps) {
  const { selection, site, pages } = props

  if (selection.kind === 'footer') {
    return (
      <Shell title="Footer" subtitle="Shown under every page">
        <FooterInspector {...props} />
      </Shell>
    )
  }
  if (selection.kind === 'popup') {
    return (
      <Shell title="Pop-up" subtitle="Published site only">
        <PopupInspector {...props} />
      </Shell>
    )
  }

  const page = pages.find((p) => p.slug === selection.pageSlug)
  if (!page) return <Shell title="Nothing selected" subtitle="Pick a layer in the tree" />

  if (selection.kind === 'page') {
    return (
      <Shell title={page.title} subtitle={page.isHome ? 'Home page' : `/${page.slug}`}>
        <PageInspector {...props} page={page} />
      </Shell>
    )
  }

  const section = page.sections.find((s) => s.id === selection.sectionId)
  if (!section) return <Shell title="Nothing selected" subtitle="Pick a layer in the tree" />

  if (selection.kind === 'timelineItem' && section.type === 'timeline') {
    const item = section.items.find((i) => i.id === selection.itemId)
    if (item) {
      return (
        <Shell title="Timeline item" subtitle={SECTION_LABELS.timeline}>
          <TimelineItemInspector
            {...props}
            page={page}
            sectionId={section.id}
            item={item}
          />
        </Shell>
      )
    }
  }

  if (selection.kind === 'column' && section.type === 'columns') {
    const index = section.columns.findIndex((c) => c.id === selection.columnId)
    if (index >= 0) {
      return (
        <Shell title={`Column ${index + 1}`} subtitle={SECTION_LABELS.columns}>
          <ColumnInspector {...props} page={page} sectionId={section.id} index={index} />
        </Shell>
      )
    }
  }

  return (
    <Shell title={SECTION_LABELS[section.type]} subtitle={sectionSubtitle(selection, pages)}>
      <SectionInspector {...props} page={page} section={section} />
    </Shell>
  )
}

function sectionSubtitle(selection: Selection, pages: Page[]) {
  const page = pages.find((p) => p.slug === (selection as { pageSlug?: string }).pageSlug)
  return page ? page.title : ''
}

function Shell({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children?: React.ReactNode
}) {
  return (
    <div className="nx-inspector">
      <div className="nx-inspector-head">
        <h2 className="nx-inspector-title">{title}</h2>
        {subtitle ? <p className="nx-inspector-sub">{subtitle}</p> : null}
      </div>
      <div className="nx-inspector-body">{children}</div>
    </div>
  )
}

function patchPage(
  props: InspectorProps,
  slug: string,
  patch: Partial<Page>,
) {
  props.setSite((current) => ({
    ...current,
    pages: current.pages.map((page) => (page.slug === slug ? { ...page, ...patch } : page)),
  }))
}

function patchSection(
  props: InspectorProps,
  pageSlug: string,
  sectionId: string,
  patch: Partial<Section>,
) {
  props.setSite((current) => ({
    ...current,
    pages: current.pages.map((page) =>
      page.slug === pageSlug
        ? {
            ...page,
            sections: page.sections.map((section) =>
              section.id === sectionId ? ({ ...section, ...patch } as Section) : section,
            ),
          }
        : page,
    ),
  }))
}

/* ------------------------------------------------------------------ */
/* Page                                                               */
/* ------------------------------------------------------------------ */

function PageInspector({ page, ...props }: InspectorProps & { page: Page }) {
  const [moreOpen, setMoreOpen] = useState(false)
  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <Field
        label="Page title"
        value={page.title}
        hint="Used in the nav and as the browser tab title."
        onChange={(title) => patchPage(props, page.slug, { title })}
      />
      <div>
        <span className="nx-label">URL</span>
        <p className="nx-store-hint" style={{ margin: 0 }}>
          {page.isHome ? 'Served at the site root' : `/${page.slug}`}
          {page.isHome ? '' : ' — change it from the page menu (⋯) in the tree'}
        </p>
      </div>
      <TwoCol>
        <CheckField
          label="Home page"
          checked={page.isHome}
          onChange={(isHome) => {
            if (!isHome) return
            props.setSite((current) => ({
              ...current,
              pages: current.pages.map((p) => ({ ...p, isHome: p.slug === page.slug })),
            }))
          }}
        />
        <CheckField
          label="Show in nav"
          checked={page.showInNav}
          onChange={(showInNav) => patchPage(props, page.slug, { showInNav })}
        />
      </TwoCol>
      <MoreToggle
        open={moreOpen}
        controls="page-inspector-more"
        label="More page fields"
        onToggle={() => setMoreOpen((v) => !v)}
      />
      <div id="page-inspector-more" hidden={!moreOpen} className="nx-form-grid" style={{ gap: '0.8rem' }}>
        <Field
          label="SEO title"
          value={page.seo?.title || ''}
          placeholder={page.title}
          onChange={(title) =>
            patchPage(props, page.slug, {
              seo: { ...page.seo, title: title || undefined },
            })
          }
        />
        <Field
          label="SEO description"
          multiline
          rows={2}
          value={page.seo?.description || ''}
          onChange={(description) =>
            patchPage(props, page.slug, {
              seo: { ...page.seo, description: description || undefined },
            })
          }
        />
      </div>
      <p className="nx-store-hint">
        {page.sections.length} {page.sections.length === 1 ? 'section' : 'sections'} on this page.
      </p>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Typography + colour (shared by every section)                      */
/* ------------------------------------------------------------------ */

function StyleBlock({
  section,
  onChange,
}: {
  section: Section
  onChange: (typography: Typography | undefined) => void
}) {
  const type = section.typography || {}

  function set(patch: Partial<Typography>) {
    const next = { ...type, ...patch }
    const cleaned = Object.fromEntries(
      Object.entries(next).filter(([, value]) => value !== undefined && value !== ''),
    )
    onChange(Object.keys(cleaned).length ? (cleaned as Typography) : undefined)
  }

  return (
    <div className="nx-inspector-group">
      <h3 className="nx-inspector-group-title">Typography</h3>
      <div>
        <label className="nx-label">Font</label>
        <select
          className="nx-select"
          value={type.family || ''}
          onChange={(e) => set({ family: e.target.value || undefined })}
        >
          {FONT_OPTIONS.map((font) => (
            <option key={font.value} value={font.value}>
              {font.label}
            </option>
          ))}
        </select>
      </div>
      <TwoCol>
        <div>
          <label className="nx-label">Heading size</label>
          <select
            className="nx-select"
            value={type.headingSize || ''}
            onChange={(e) => set({ headingSize: (e.target.value || undefined) as Size })}
          >
            <option value="">Theme default</option>
            {SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {SIZE_LABELS[size]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="nx-label">Body size</label>
          <select
            className="nx-select"
            value={type.bodySize || ''}
            onChange={(e) => set({ bodySize: (e.target.value || undefined) as Size })}
          >
            <option value="">Theme default</option>
            {SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {SIZE_LABELS[size]}
              </option>
            ))}
          </select>
        </div>
      </TwoCol>
      <div>
        <label className="nx-label">Alignment</label>
        <select
          className="nx-select"
          value={type.align || ''}
          onChange={(e) =>
            set({ align: (e.target.value || undefined) as 'left' | 'center' | undefined })
          }
        >
          <option value="">Theme default</option>
          <option value="left">Left</option>
          <option value="center">Center</option>
        </select>
      </div>

      <h3 className="nx-inspector-group-title">Colours</h3>
      <ColourRow
        label="Text colour"
        value={type.textColor}
        onChange={(textColor) => set({ textColor })}
      />
      <ColourRow
        label="Section background"
        value={type.backgroundColor}
        onChange={(backgroundColor) => set({ backgroundColor })}
      />
    </div>
  )
}

function ColourRow({
  label,
  value,
  onChange,
}: {
  label: string
  value: string | undefined
  onChange: (value: string | undefined) => void
}) {
  return (
    <div>
      <label className="nx-label">{label}</label>
      <div className="nx-store-color-row">
        <input
          type="color"
          className="nx-store-swatch"
          value={value || '#ffffff'}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          className="nx-input"
          value={value || ''}
          placeholder="Theme default"
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Section                                                            */
/* ------------------------------------------------------------------ */

function SectionInspector({
  page,
  section,
  ...props
}: InspectorProps & { page: Page; section: Section }) {
  const set = (patch: Partial<Section>) => patchSection(props, page.slug, section.id, patch)
  const [moreOpen, setMoreOpen] = useState(false)

  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <div className="nx-inspector-group">
        <h3 className="nx-inspector-group-title">Content</h3>
        <SectionFields
          section={section}
          pages={props.pages}
          site={props.site}
          set={set}
        />
      </div>

      <div className="nx-inspector-group">
        <h3 className="nx-inspector-group-title">Media</h3>
        <MediaField
          label="Image or video"
          media={section.media}
          onChange={(media) => set({ media: media as Media | undefined })}
          onUpload={props.onUpload}
        />
      </div>

      <MoreToggle
        open={moreOpen}
        controls="section-inspector-more"
        label="More style fields"
        onToggle={() => setMoreOpen((v) => !v)}
      />
      <div id="section-inspector-more" hidden={!moreOpen}>
        <StyleBlock
          section={section}
          onChange={(typography) => set({ typography } as Partial<Section>)}
        />
      </div>
    </div>
  )
}

function SectionFields({
  section,
  pages,
  site,
  set,
}: {
  section: Section
  pages: Page[]
  site: SiteConfig
  set: (patch: Partial<Section>) => void
}) {
  const link = (
    label: string,
    value: LinkTarget | undefined,
    onChange: (value: LinkTarget | undefined) => void,
  ) => (
    <LinkTargetField
      label={label}
      value={value}
      onChange={onChange}
      pages={pages}
      offerings={site.offerings}
    />
  )

  switch (section.type) {
    case 'hero':
      return (
        <>
          <Field
            label="Eyebrow"
            value={section.eyebrow || ''}
            onChange={(eyebrow) => set({ eyebrow: eyebrow || undefined } as Partial<Section>)}
          />
          <Field
            label="Title"
            multiline
            value={section.title}
            onChange={(title) => set({ title } as Partial<Section>)}
          />
          <Field
            label="Subtitle"
            multiline
            value={section.subtitle || ''}
            onChange={(subtitle) => set({ subtitle: subtitle || undefined } as Partial<Section>)}
          />
          <Field
            label="Highlights (one per line)"
            multiline
            rows={3}
            value={(section.highlights || []).join('\n')}
            onChange={(value) => set({ highlights: linesToList(value) } as Partial<Section>)}
          />
          <TwoCol>
            <SelectField
              label="Overlay"
              value={section.overlay || 'dark'}
              options={[
                { value: 'none', label: 'None' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'primary', label: 'Primary colour' },
              ]}
              onChange={(overlay) => set({ overlay } as Partial<Section>)}
            />
            <SelectField
              label="Height"
              value={section.height || 'lg'}
              options={[
                { value: 'sm', label: 'Short' },
                { value: 'md', label: 'Medium' },
                { value: 'lg', label: 'Tall' },
                { value: 'full', label: 'Full screen' },
              ]}
              onChange={(height) => set({ height } as Partial<Section>)}
            />
          </TwoCol>
          {link('Primary button', section.primaryButton, (primaryButton) =>
            set({ primaryButton } as Partial<Section>),
          )}
          {link('Secondary button', section.secondaryButton, (secondaryButton) =>
            set({ secondaryButton } as Partial<Section>),
          )}
        </>
      )

    case 'offerings': {
      const selected = new Set(section.selection.ids)
      return (
        <>
          <Field
            label="Heading"
            value={section.heading || ''}
            onChange={(heading) => set({ heading: heading || undefined } as Partial<Section>)}
          />
          <Field
            label="Subheading"
            value={section.subheading || ''}
            onChange={(subheading) =>
              set({ subheading: subheading || undefined } as Partial<Section>)
            }
          />
          <div>
            <span className="nx-label">Which offerings</span>
            <div className="nx-store-segmented">
              <button
                type="button"
                className={
                  section.selection.mode === 'all'
                    ? 'nx-store-seg nx-store-seg-active'
                    : 'nx-store-seg'
                }
                onClick={() => set({ selection: { mode: 'all', ids: [] } } as Partial<Section>)}
              >
                All
              </button>
              <button
                type="button"
                className={
                  section.selection.mode === 'selected'
                    ? 'nx-store-seg nx-store-seg-active'
                    : 'nx-store-seg'
                }
                onClick={() =>
                  set({
                    selection: { mode: 'selected', ids: [...selected] },
                  } as Partial<Section>)
                }
              >
                Hand-pick
              </button>
            </div>
          </div>
          {section.selection.mode === 'selected' ? (
            site.offerings.length === 0 ? (
              <p className="nx-store-hint">No offerings yet — add them in Site Settings → Offerings.</p>
            ) : (
              <div className="nx-store-picker">
                {site.offerings.map((offering) => (
                  <label key={offering.id} className="nx-store-picker-row">
                    <input
                      type="checkbox"
                      checked={selected.has(offering.id)}
                      onChange={(e) => {
                        const ids = e.target.checked
                          ? [...selected, offering.id]
                          : [...selected].filter((id) => id !== offering.id)
                        set({ selection: { mode: 'selected', ids } } as Partial<Section>)
                      }}
                    />
                    <span>
                      <strong>{offering.title}</strong>
                      <em>{offering.category || offering.kind}</em>
                    </span>
                  </label>
                ))}
              </div>
            )
          ) : null}
          <TwoCol>
            <SelectField
              label="Layout"
              value={section.layout || 'grid'}
              options={[
                { value: 'grid', label: 'Grid' },
                { value: 'list', label: 'List' },
              ]}
              onChange={(layout) => set({ layout } as Partial<Section>)}
            />
          </TwoCol>
          {(section.layout || 'grid') === 'grid' ? (
            <div>
              <ThreeCol>
                <SelectField
                  label="Desktop columns"
                  value={String(section.columns ?? 3)}
                  options={[
                    { value: '1', label: '1' },
                    { value: '2', label: '2' },
                    { value: '3', label: '3' },
                  ]}
                  onChange={(value) => set({ columns: Number(value) as 1 | 2 | 3 } as Partial<Section>)}
                />
                <SelectField
                  label="Tablet columns"
                  value="1"
                  options={[{ value: '1', label: '1' }]}
                  onChange={() => undefined}
                  disabled
                />
                <SelectField
                  label="Mobile columns"
                  value="1"
                  options={[{ value: '1', label: '1' }]}
                  onChange={() => undefined}
                  disabled
                />
              </ThreeCol>
              <p className="nx-store-hint">
                Tablet and mobile always show one card per row. Each card opens the offering's
                detail page.
              </p>
            </div>
          ) : null}
          <CheckField
            label="Show prices"
            checked={section.showPrice !== false}
            onChange={(showPrice) => set({ showPrice } as Partial<Section>)}
          />
        </>
      )
    }

    case 'category': {
      const cats = [...new Set(site.offerings.map((o) => o.category).filter(Boolean))] as string[]
      const chosen = new Set(section.categories || [])
      return (
        <>
          <Field
            label="Heading"
            value={section.heading || ''}
            onChange={(heading) => set({ heading: heading || undefined } as Partial<Section>)}
          />
          <Field
            label="Subheading"
            value={section.subheading || ''}
            onChange={(subheading) =>
              set({ subheading: subheading || undefined } as Partial<Section>)
            }
          />
          {cats.length ? (
            <div>
              <span className="nx-label">Categories</span>
              <p className="nx-store-hint" style={{ marginTop: 0 }}>
                Leave all unchecked for every category.
              </p>
              <div className="nx-store-picker">
                {cats.map((category) => (
                  <label key={category} className="nx-store-picker-row">
                    <input
                      type="checkbox"
                      checked={chosen.has(category)}
                      onChange={(e) => {
                        const next = new Set(chosen)
                        if (e.target.checked) next.add(category)
                        else next.delete(category)
                        set({ categories: [...next] } as Partial<Section>)
                      }}
                    />
                    <span>
                      <strong>{category}</strong>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          <TwoCol>
            <SelectField
              label="Columns"
              value={String(section.columns ?? 3)}
              options={[
                { value: '1', label: '1' },
                { value: '2', label: '2' },
                { value: '3', label: '3' },
              ]}
              onChange={(value) => set({ columns: Number(value) as 1 | 2 | 3 } as Partial<Section>)}
            />
            <CheckField
              label="Show prices"
              checked={section.showPrice !== false}
              onChange={(showPrice) => set({ showPrice } as Partial<Section>)}
            />
          </TwoCol>
        </>
      )
    }

    case 'timeline':
      return (
        <>
          <Field
            label="Heading"
            value={section.heading || ''}
            onChange={(heading) => set({ heading: heading || undefined } as Partial<Section>)}
          />
          <Field
            label="Subheading"
            value={section.subheading || ''}
            onChange={(subheading) =>
              set({ subheading: subheading || undefined } as Partial<Section>)
            }
          />
          <SelectField
            label="Style"
            value={section.variant || 'steps'}
            options={[
              { value: 'steps', label: 'Numbered steps' },
              { value: 'sessions', label: 'Dated agenda' },
            ]}
            onChange={(variant) => set({ variant } as Partial<Section>)}
          />
          <p className="nx-store-hint">
            Select a step in the tree to edit it. Items: {section.items.length}.
          </p>
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            onClick={() =>
              set({
                items: [
                  ...section.items,
                  { id: `item-${Math.random().toString(36).slice(2, 10)}`, title: 'New step' },
                ],
              } as Partial<Section>)
            }
          >
            Add step
          </button>
        </>
      )

    case 'cta':
      return (
        <>
          <Field
            label="Heading"
            value={section.heading}
            onChange={(heading) => set({ heading } as Partial<Section>)}
          />
          <Field
            label="Body"
            multiline
            value={section.body || ''}
            onChange={(body) => set({ body: body || undefined } as Partial<Section>)}
          />
          <SelectField
            label="Style"
            value={section.layout || 'banner'}
            options={[
              { value: 'banner', label: 'Full-width band' },
              { value: 'boxed', label: 'Rounded card' },
            ]}
            onChange={(layout) => set({ layout } as Partial<Section>)}
          />
          {link('Primary button', section.primaryButton, (primaryButton) =>
            set({ primaryButton } as Partial<Section>),
          )}
          {link('Secondary button', section.secondaryButton, (secondaryButton) =>
            set({ secondaryButton } as Partial<Section>),
          )}
          <Field
            label="Note"
            value={section.note || ''}
            onChange={(note) => set({ note: note || undefined } as Partial<Section>)}
          />
        </>
      )

    case 'columns':
      return (
        <>
          <Field
            label="Heading"
            value={section.heading || ''}
            onChange={(heading) => set({ heading: heading || undefined } as Partial<Section>)}
          />
          <Field
            label="Subheading"
            value={section.subheading || ''}
            onChange={(subheading) =>
              set({ subheading: subheading || undefined } as Partial<Section>)
            }
          />
          <TwoCol>
            <SelectField
              label="Columns"
              value={String(section.columns.length)}
              options={[
                { value: '1', label: '1' },
                { value: '2', label: '2' },
                { value: '3', label: '3' },
              ]}
              onChange={(value) => {
                const count = Number(value)
                const next = [...section.columns]
                while (next.length < count) {
                  next.push({
                    id: `col-${Math.random().toString(36).slice(2, 10)}`,
                    heading: `Column ${next.length + 1}`,
                  } as ColumnBlock)
                }
                set({ columns: next.slice(0, count) } as Partial<Section>)
              }}
            />
            <SelectField
              label="Gap"
              value={section.gap || 'md'}
              options={[
                { value: 'sm', label: 'Tight' },
                { value: 'md', label: 'Normal' },
                { value: 'lg', label: 'Wide' },
              ]}
              onChange={(gap) => set({ gap } as Partial<Section>)}
            />
          </TwoCol>
          <p className="nx-store-hint">Select a column in the tree to edit its contents.</p>
        </>
      )

    case 'imageCode':
      return (
        <>
          <Field
            label="Heading"
            value={section.heading || ''}
            maxLength={120}
            onChange={(heading) => set({ heading: heading || undefined } as Partial<Section>)}
          />
          <Field
            label="Code"
            multiline
            rows={8}
            value={section.code}
            maxLength={4000}
            hint="Shown as text visitors can copy. Not run as HTML, script, or an embed."
            onChange={(code) => set({ code } as Partial<Section>)}
          />
          <Field
            label="Copy button label"
            value={section.copyLabel || 'Copy code'}
            maxLength={40}
            onChange={(copyLabel) => set({ copyLabel } as Partial<Section>)}
          />
        </>
      )

    case 'imageText':
      return (
        <>
          <Field
            label="Heading"
            value={section.heading}
            onChange={(heading) => set({ heading } as Partial<Section>)}
          />
          <Field
            label="Body"
            multiline
            rows={4}
            value={section.body || ''}
            hint="Blank line between paragraphs."
            onChange={(body) => set({ body: body || undefined } as Partial<Section>)}
          />
          <Field
            label="Bullets (one per line)"
            multiline
            rows={3}
            value={(section.bullets || []).join('\n')}
            onChange={(value) => {
              const bullets = linesToList(value)
              set({ bullets: bullets.length ? bullets : undefined } as Partial<Section>)
            }}
          />
          <SelectField
            label="Media position"
            value={section.imagePosition || 'left'}
            options={[
              { value: 'left', label: 'Left' },
              { value: 'right', label: 'Right' },
            ]}
            onChange={(imagePosition) => set({ imagePosition } as Partial<Section>)}
          />
          <Field
            label="Signature"
            value={section.signature || ''}
            onChange={(signature) =>
              set({ signature: signature || undefined } as Partial<Section>)
            }
          />
          {link('Button', section.primaryButton, (primaryButton) =>
            set({ primaryButton } as Partial<Section>),
          )}
        </>
      )

    case 'contact': {
      const details = section.details || {}
      const form = section.form || { enabled: true, fields: ['name', 'email', 'message'] as const }
      const fields = [...(form.fields || [])]
      const patchForm = (patch: Partial<NonNullable<typeof section.form>>) =>
        set({ form: { ...form, ...patch } } as Partial<Section>)
      return (
        <>
          <Field
            label="Heading"
            value={section.heading || ''}
            onChange={(heading) => set({ heading: heading || undefined } as Partial<Section>)}
          />
          <Field
            label="Description"
            multiline
            value={section.description || ''}
            onChange={(description) =>
              set({ description: description || undefined } as Partial<Section>)
            }
          />
          <TwoCol>
            <Field
              label="Email"
              type="email"
              value={details.email || ''}
              onChange={(email) =>
                set({ details: { ...details, email: email || undefined } } as Partial<Section>)
              }
            />
            <Field
              label="Phone"
              type="tel"
              value={details.phone || ''}
              onChange={(phone) =>
                set({ details: { ...details, phone: phone || undefined } } as Partial<Section>)
              }
            />
          </TwoCol>
          <Field
            label="Address"
            value={details.address || ''}
            onChange={(address) =>
              set({ details: { ...details, address: address || undefined } } as Partial<Section>)
            }
          />
          <Field
            label="Hours (one per line)"
            multiline
            rows={2}
            value={(details.hours || []).join('\n')}
            onChange={(value) => {
              const hours = linesToList(value)
              set({
                details: { ...details, hours: hours.length ? hours : undefined },
              } as Partial<Section>)
            }}
          />
          <CheckField
            label="Show a contact form"
            checked={form.enabled !== false}
            onChange={(enabled) => patchForm({ enabled })}
          />
          {form.enabled !== false ? (
            <>
              <div className="nx-store-inline-checks">
                {(['name', 'email', 'message'] as const).map((field) => (
                  <label key={field} className="nx-store-check">
                    <input
                      type="checkbox"
                      checked={fields.includes(field)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...fields, field]
                          : fields.filter((f) => f !== field)
                        patchForm({ fields: next.length ? next : ['message'] })
                      }}
                    />
                    {field.charAt(0).toUpperCase() + field.slice(1)}
                  </label>
                ))}
              </div>
              <Field
                label="Submit label"
                value={form.submitLabel || ''}
                onChange={(submitLabel) => patchForm({ submitLabel: submitLabel || undefined })}
              />
            </>
          ) : null}
        </>
      )
    }
  }
}

function TimelineItemInspector({
  page,
  sectionId,
  item,
  setSite,
  onUpload,
}: InspectorProps & { page: Page; sectionId: string; item: TimelineItem }) {
  const section = page.sections.find((s) => s.id === sectionId)
  if (!section || section.type !== 'timeline') return null

  function patch(next: Partial<TimelineItem>) {
    setSite((current) => ({
      ...current,
      pages: current.pages.map((p) =>
        p.slug !== page.slug
          ? p
          : {
              ...p,
              sections: p.sections.map((s) =>
                s.id !== sectionId || s.type !== 'timeline'
                  ? s
                  : {
                      ...s,
                      items: s.items.map((row) => (row.id === item.id ? { ...row, ...next } : row)),
                    },
              ),
            },
      ),
    }))
  }

  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <TwoCol>
        <Field
          label="Label"
          value={item.date || ''}
          placeholder="Week 1"
          onChange={(date) => patch({ date: date || undefined })}
        />
        <Field label="Title" value={item.title} onChange={(title) => patch({ title })} />
      </TwoCol>
      <Field
        label="Description"
        multiline
        value={item.description || ''}
        onChange={(description) => patch({ description: description || undefined })}
      />
      <MediaField
        label="Thumbnail"
        media={item.media}
        onChange={(media) => patch({ media })}
        onUpload={onUpload}
      />
    </div>
  )
}

function ColumnInspector({
  page,
  sectionId,
  index,
  setSite,
  onUpload,
  pages,
  site,
}: InspectorProps & { page: Page; sectionId: string; index: number }) {
  const section = page.sections.find((s) => s.id === sectionId)
  if (!section || section.type !== 'columns') return null
  const column = section.columns[index]!

  function patch(next: Partial<ColumnBlock>) {
    setSite((current) => ({
      ...current,
      pages: current.pages.map((p) =>
        p.slug !== page.slug
          ? p
          : {
              ...p,
              sections: p.sections.map((s) =>
                s.id !== sectionId || s.type !== 'columns'
                  ? s
                  : {
                      ...s,
                      columns: s.columns.map((row, i) =>
                        i === index ? { ...row, ...next } : row,
                      ),
                    },
              ),
            },
      ),
    }))
  }

  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <Field
        label="Heading"
        value={column.heading || ''}
        onChange={(heading) => patch({ heading: heading || undefined })}
      />
      <Field
        label="Body"
        multiline
        value={column.body || ''}
        onChange={(body) => patch({ body: body || undefined })}
      />
      <Field
        label="Bullets (one per line)"
        multiline
        rows={2}
        value={(column.bullets || []).join('\n')}
        onChange={(value) => {
          const bullets = linesToList(value)
          patch({ bullets: bullets.length ? bullets : undefined })
        }}
      />
      <MediaField
        label="Image or video"
        media={column.media}
        onChange={(media) => patch({ media })}
        onUpload={onUpload}
      />
      <LinkTargetField
        label="Button"
        value={column.button}
        onChange={(button) => patch({ button })}
        pages={pages}
        offerings={site.offerings}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Footer + pop-up                                                    */
/* ------------------------------------------------------------------ */

function FooterInspector({ site, setSite, pages }: InspectorProps) {
  const footer: SiteFooter = site.footer ?? { note: '', links: [], showContact: true }

  function patch(next: Partial<SiteFooter>) {
    setSite((current) => ({ ...current, footer: { ...footer, ...next } }))
  }

  return (
    <div className="nx-form-grid" style={{ gap: '0.8rem' }}>
      <Field label="Note" value={footer.note} onChange={(note) => patch({ note })} />
      <CheckField
        label="Show contact details"
        checked={footer.showContact}
        onChange={(showContact) => patch({ showContact })}
      />
      <div>
        <span className="nx-label">Links</span>
        <div className="nx-form-grid" style={{ gap: '0.5rem' }}>
          {footer.links.map((link, index) => (
            <LinkTargetField
              key={`${link.label}-${index}`}
              label={`Link ${index + 1}`}
              value={link}
              onChange={(next) =>
                patch({
                  links: footer.links
                    .map((row, i) => (i === index ? next : row))
                    .filter((row): row is LinkTarget => Boolean(row)),
                })
              }
              pages={pages}
              offerings={site.offerings}
            />
          ))}
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            onClick={() =>
              patch({ links: [...footer.links, { label: 'Link', kind: 'contact' }] })
            }
          >
            Add link
          </button>
        </div>
      </div>
    </div>
  )
}

function PopupInspector({ site, setSite, pages, onUpload }: InspectorProps) {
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
        onChange={(button) => patch({ button })}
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
        hint="Changing the content shows it again to returning visitors."
      />
    </div>
  )
}
