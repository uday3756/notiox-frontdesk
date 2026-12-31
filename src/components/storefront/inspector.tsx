import { useEffect, useState, type ReactNode } from 'react'
import { Group, Icon } from '~/components/storefront/bits'
import { CheckField, Colour, Field, LinesField, LinkTargetField, MediaField, RewriteContext, SelectField, TwoCol } from '~/components/storefront/fields'
import { BrandFields, SiteSettings, type SiteSettingsProps } from '~/components/storefront/site-settings'
import { uploadMedia } from '~/lib/media-upload'
import {
  FONT_OPTIONS,
  SECTION_LABELS,
  SIZE_LABELS,
  SIZE_OPTIONS,
  pageSlugify,
  sectionName,
  sortedPages,
  type ColumnBlock,
  type LinkTarget,
  type Page,
  type Section,
  type SectionType,
  type SiteConfig,
  type SiteFooter,
  type SitePopup,
  type Size,
  type TimelineItem,
  type Typography,
} from '~/lib/site-config'
import { MAX_COLUMNS, findSection, makeHome, movePage, patchPage, patchPart, patchSection, type SitePick } from '~/lib/site-edit'

export type PartAct = 'earlier' | 'later' | 'delete'

export interface InspectorProps extends Omit<SiteSettingsProps, 'site' | 'setSite'> {
  site: SiteConfig
  setSite: (mutate: (site: SiteConfig) => SiteConfig) => void
  pick: SitePick
  onPick: (pick: SitePick) => void
  canAsk: boolean
  /** Where visitors find a page today, or null while it is not live. */
  liveAt: (slug: string) => string | null
  onAddPart: (id: string) => void
  onPart: (id: string, part: string, act: PartAct) => void
  onAddress: (slug: string, wanted: string) => void
  onDeletePage: (slug: string) => void
}

/** The settings of whatever is picked, in folded groups. The words always come first. */
export function Inspector(props: InspectorProps) {
  const { pick, site } = props
  if (pick.kind === 'settings') {
    return (
      <Shell title="Site settings" about="For every page">
        <SiteSettings {...props} />
      </Shell>
    )
  }
  if (pick.kind === 'header') {
    return (
      <Shell title="Header" about="Top of every page">
        <HeaderFields {...props} />
      </Shell>
    )
  }
  if (pick.kind === 'footer') {
    return (
      <Shell title="Footer" about="Bottom of every page">
        <FooterFields {...props} />
      </Shell>
    )
  }
  if (pick.kind === 'popup') {
    return (
      <Shell title="Pop-up" about="A message over the page">
        <PopupFields {...props} />
      </Shell>
    )
  }

  const page = site.pages.find((p) => p.slug === pick.page)
  if (!page) return null
  if (pick.kind === 'page') {
    return (
      <Shell title={page.title} about={page.isHome ? 'Home page' : 'Page'}>
        <PageFields key={page.slug} {...props} page={page} />
      </Shell>
    )
  }

  const section = findSection(site, page.slug, pick.id)
  if (!section) return null
  const name = sectionName(section)
  const ask = props.canAsk ? { section: name, around: wordsIn(section) } : null
  const parts: (ColumnBlock | TimelineItem)[] = section.type === 'timeline' ? section.items : section.type === 'columns' ? section.columns : []
  const at = pick.part ? parts.findIndex((p) => p.id === pick.part) : -1
  if (at >= 0) {
    return (
      <Shell title={section.type === 'timeline' ? `Step ${at + 1}` : `Column ${at + 1}`} about="" back={{ name, go: () => props.onPick({ kind: 'section', page: page.slug, id: section.id }) }}>
        <RewriteContext value={ask}>
          <PartFields key={pick.part} {...props} page={page} section={section} part={parts[at]!} index={at} count={parts.length} />
        </RewriteContext>
      </Shell>
    )
  }
  return (
    <Shell title={name} about={name === SECTION_LABELS[section.type] ? page.title : `${SECTION_LABELS[section.type]} · ${page.title}`}>
      <RewriteContext value={ask}>
        <SectionFields key={section.id} {...props} page={page} section={section} />
      </RewriteContext>
    </Shell>
  )
}

function Shell({ title, about, back, children }: { title: string; about: string; back?: { name: string; go: () => void }; children: ReactNode }) {
  return (
    <div className="nx-sb-inspector">
      <header>
        {back ? (
          <button type="button" className="nx-sb-back" onClick={back.go}>
            <Icon name="back" /> {back.name}
          </button>
        ) : (
          <p>{about}</p>
        )}
        <h2>{title}</h2>
      </header>
      {children}
    </div>
  )
}

/* ---------------- a section ---------------- */

/** Key, label, and how many lines the box has. */
type TextRow = [key: string, label: string, rows?: number]

const UNDER = 'Text under the heading'
const TEXTS: Record<SectionType, TextRow[]> = {
  hero: [
    ['eyebrow', 'Small line above'],
    ['title', 'Headline', 2],
    ['subtitle', 'Text under the headline', 3],
  ],
  offerings: [
    ['heading', 'Heading'],
    ['subheading', UNDER, 2],
  ],
  category: [
    ['heading', 'Heading'],
    ['subheading', UNDER, 2],
  ],
  timeline: [
    ['heading', 'Heading'],
    ['subheading', UNDER, 2],
  ],
  cta: [
    ['heading', 'Heading', 2],
    ['body', 'Text', 3],
    ['note', 'Small line under the buttons'],
  ],
  columns: [
    ['heading', 'Heading'],
    ['subheading', UNDER, 2],
  ],
  imageText: [
    ['heading', 'Heading', 2],
    ['body', 'Text', 6],
    ['signature', 'Name under the text'],
  ],
  imageCode: [['heading', 'Heading']],
  contact: [
    ['heading', 'Heading'],
    ['description', 'Text', 3],
  ],
}

/** These have to be there, so clearing one leaves it empty instead of taking it out. */
const NEEDED = new Set(['hero.title', 'cta.heading', 'imageText.heading'])

/** What the section says, for the AI to match. */
function wordsIn(section: Section): string {
  const row = section as unknown as Record<string, unknown>
  const own = TEXTS[section.type].map(([key]) => row[key])
  const parts = section.type === 'timeline' ? section.items.map((i) => [i.title, i.description]) : section.type === 'columns' ? section.columns.map((c) => [c.heading, c.body]) : []
  return [...own, ...parts.flat()].filter(Boolean).join(' / ').slice(0, 1200)
}

type SectionProps = InspectorProps & { page: Page; section: Section }

function SectionFields({ page, section, ...props }: SectionProps) {
  const { site } = props
  const pages = sortedPages(site)
  const set = (patch: object) => props.setSite((now) => patchSection(now, page.slug, section.id, patch as Partial<Section>))
  const row = section as unknown as Record<string, unknown>
  const link = (key: string, label: string) => (
    <LinkTargetField label={label} name={key} value={row[key] as LinkTarget | undefined} onChange={(target) => set({ [key]: target })} pages={pages} offerings={site.offerings} />
  )

  return (
    <>
      <Group title="Words" open>
        {TEXTS[section.type].map(([key, label, rows]) => (
          <Field
            key={key}
            name={key}
            label={label}
            rewrite={key !== 'signature'}
            multiline={Boolean(rows)}
            rows={rows}
            value={(row[key] as string | undefined) ?? ''}
            hint={key === 'body' && rows === 6 ? 'Leave an empty line between paragraphs.' : undefined}
            onChange={(value) => set({ [key]: value || (NEEDED.has(`${section.type}.${key}`) ? '' : undefined) })}
          />
        ))}
        {section.type === 'hero' ? <LinesField label="Short points" name="highlights" value={section.highlights ?? []} onChange={(highlights) => set({ highlights })} /> : null}
        {section.type === 'imageText' ? <LinesField label="List" name="bullets" value={section.bullets ?? []} onChange={(bullets) => set({ bullets: bullets.length ? bullets : undefined })} /> : null}
        {section.type === 'imageCode' ? (
          <>
            <Field name="code" label="Code" multiline rows={4} maxLength={4000} value={section.code} hint="Visitors see it as it is and can copy it." onChange={(code) => set({ code })} />
            <Field name="copyLabel" label="Words on the copy button" maxLength={40} value={section.copyLabel ?? 'Copy code'} onChange={(copyLabel) => set({ copyLabel })} />
          </>
        ) : null}
      </Group>

      {section.type === 'timeline' || section.type === 'columns' ? <Parts {...props} page={page} section={section} /> : null}
      {section.type === 'offerings' || section.type === 'category' ? <Shows site={site} section={section} set={set} /> : null}
      {section.type === 'contact' ? <ContactFields section={section} set={set} /> : null}

      {section.type === 'hero' || section.type === 'cta' ? (
        <Group title="Buttons" open>
          {link('primaryButton', 'Main button')}
          {link('secondaryButton', 'Second button')}
        </Group>
      ) : section.type === 'imageText' ? (
        <Group title="Buttons" open>
          {link('primaryButton', 'Button')}
        </Group>
      ) : null}

      <Group title="Picture or video">
        <MediaField label="Picture or video" name="media" media={section.media} onChange={(media) => set({ media })} onUpload={uploadMedia} />
      </Group>
      <Layout section={section} set={set} />
      <TextStyle section={section} onChange={(typography) => set({ typography })} />
    </>
  )
}

/** The steps or columns in a section, each a tap away. */
function Parts({ page, section, onPick, onAddPart }: SectionProps) {
  const steps = section.type === 'timeline'
  const parts = section.type === 'timeline' ? section.items.map((i) => ({ id: i.id, name: i.title })) : section.type === 'columns' ? section.columns.map((c) => ({ id: c.id, name: c.heading ?? '' })) : []
  return (
    <Group title={steps ? 'Steps' : 'Columns'} open>
      <ul className="nx-sb-part-list">
        {parts.map((part, i) => (
          <li key={part.id}>
            <button type="button" onClick={() => onPick({ kind: 'section', page: page.slug, id: section.id, part: part.id })}>
              <span>{i + 1}</span>
              <strong>{part.name || (steps ? 'Step without a name' : 'Column without a heading')}</strong>
              <Icon name="right" />
            </button>
          </li>
        ))}
      </ul>
      {steps || parts.length < MAX_COLUMNS ? (
        <button type="button" className="nx-sb-add" onClick={() => onAddPart(section.id)}>
          <Icon name="plus" /> {steps ? 'Add a step' : 'Add a column'}
        </button>
      ) : null}
    </Group>
  )
}

/** A few choices next to each other. */
function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (value: T) => void }) {
  return (
    <div role="group" aria-label={label}>
      <span className="nx-label">{label}</span>
      <div className="nx-sb-choice">
        {options.map(([id, words]) => (
          <button key={id} type="button" aria-pressed={value === id} onClick={() => onPick(id)}>
            {words}
          </button>
        ))}
      </div>
    </div>
  )
}

function Ticks({ rows, on, onChange }: { rows: { id: string; name: string; about?: string }[]; on: Set<string>; onChange: (ids: string[]) => void }) {
  return (
    <div className="nx-store-picker">
      {rows.map((row) => (
        <label key={row.id} className="nx-store-picker-row">
          <input type="checkbox" checked={on.has(row.id)} onChange={(e) => onChange(e.target.checked ? [...on, row.id] : [...on].filter((id) => id !== row.id))} />
          <span>
            <strong>{row.name}</strong>
            {row.about ? <em>{row.about}</em> : null}
          </span>
        </label>
      ))}
    </div>
  )
}

type Of<T extends SectionType> = Extract<Section, { type: T }>

function Shows({ site, section, set }: { site: SiteConfig; section: Of<'offerings'> | Of<'category'>; set: (patch: object) => void }) {
  const groups = [...new Set(site.offerings.map((o) => o.category).filter((c): c is string => Boolean(c)))]
  return (
    <Group title="What it shows" open>
      {section.type === 'offerings' ? (
        <>
          <Choice
            label="Offerings"
            value={section.selection.mode}
            options={[
              ['all', 'All of them'],
              ['selected', 'The ones I pick'],
            ]}
            onPick={(mode) => set({ selection: { mode, ids: mode === 'all' ? [] : section.selection.ids } })}
          />
          {section.selection.mode === 'selected' && site.offerings.length ? (
            <Ticks rows={site.offerings.map((o) => ({ id: o.id, name: o.title, about: o.category }))} on={new Set(section.selection.ids)} onChange={(ids) => set({ selection: { mode: 'selected', ids } })} />
          ) : null}
          {site.offerings.length ? null : <p className="nx-store-hint">You have no public offerings yet. Make one on the Offerings page.</p>}
        </>
      ) : groups.length ? (
        <div>
          <span className="nx-label">Groups</span>
          <p className="nx-store-hint">Tick none to show them all.</p>
          <Ticks rows={groups.map((g) => ({ id: g, name: g }))} on={new Set(section.categories ?? [])} onChange={(categories) => set({ categories })} />
        </div>
      ) : (
        <p className="nx-store-hint">Give your offerings a group under Site settings, Offerings.</p>
      )}
      <CheckField label="Show prices" checked={section.showPrice !== false} onChange={(showPrice) => set({ showPrice })} />
    </Group>
  )
}

function ContactFields({ section, set }: { section: Of<'contact'>; set: (patch: object) => void }) {
  const details = section.details ?? {}
  const form = section.form ?? { enabled: true, fields: ['name' as const, 'email' as const, 'message' as const] }
  const detail = (patch: Partial<typeof details>) => set({ details: { ...details, ...patch } })
  return (
    <>
      <Group title="Contact details" open>
        <div className="nx-sb-fields" data-name="details">
          <Field label="Email" type="email" value={details.email ?? ''} onChange={(email) => detail({ email: email || undefined })} />
          <Field label="Phone" type="tel" value={details.phone ?? ''} onChange={(phone) => detail({ phone: phone || undefined })} />
          <Field label="Address" value={details.address ?? ''} onChange={(address) => detail({ address: address || undefined })} />
          <LinesField label="Opening hours" value={details.hours ?? []} onChange={(hours) => detail({ hours: hours.length ? hours : undefined })} />
        </div>
      </Group>
      <Group title="Message form" open>
        <div className="nx-sb-fields" data-name="form">
          <CheckField label="Let visitors write to you" checked={form.enabled !== false} onChange={(enabled) => set({ form: { ...form, enabled } })} />
          {form.enabled !== false ? (
            <>
              <div role="group" aria-label="Ask for">
                <span className="nx-label">Ask for</span>
                <div className="nx-store-inline-checks">
                  {(
                    [
                      ['name', 'Name'],
                      ['email', 'Email'],
                      ['message', 'Message'],
                    ] as const
                  ).map(([id, label]) => (
                    <label key={id} className="nx-store-check">
                      <input
                        type="checkbox"
                        checked={form.fields?.includes(id) ?? false}
                        onChange={(e) => {
                          const fields = e.target.checked ? [...(form.fields ?? []), id] : (form.fields ?? []).filter((f) => f !== id)
                          set({ form: { ...form, fields: fields.length ? fields : ['message'] } })
                        }}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
              <Field label="Words on the send button" value={form.submitLabel ?? ''} placeholder="Send" onChange={(submitLabel) => set({ form: { ...form, submitLabel: submitLabel || undefined } })} />
            </>
          ) : null}
        </div>
      </Group>
    </>
  )
}

const PER_ROW = [
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
]

function Layout({ section, set }: { section: Section; set: (patch: object) => void }) {
  let fields: ReactNode = null
  if (section.type === 'hero') {
    fields = (
      <TwoCol>
        <SelectField
          label="Height"
          value={section.height ?? 'lg'}
          options={[
            { value: 'sm', label: 'Short' },
            { value: 'md', label: 'Medium' },
            { value: 'lg', label: 'Tall' },
            { value: 'full', label: 'Whole screen' },
          ]}
          onChange={(height) => set({ height })}
        />
        <SelectField
          label="Shade on the picture"
          value={section.overlay ?? 'dark'}
          options={[
            { value: 'none', label: 'None' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'primary', label: 'Your main colour' },
          ]}
          onChange={(overlay) => set({ overlay })}
        />
      </TwoCol>
    )
  } else if (section.type === 'offerings' || section.type === 'category') {
    const list = section.type === 'offerings' && section.layout === 'list'
    fields = (
      <>
        {section.type === 'offerings' ? (
          <Choice
            label="Show them as"
            value={section.layout ?? 'grid'}
            options={[
              ['grid', 'Cards'],
              ['list', 'A list'],
            ]}
            onPick={(layout) => set({ layout })}
          />
        ) : null}
        {list ? null : <SelectField label="Cards next to each other" value={String(section.columns ?? 3)} options={PER_ROW} hint="On a computer. Tablets and phones show one." onChange={(n) => set({ columns: Number(n) })} />}
      </>
    )
  } else if (section.type === 'timeline') {
    fields = (
      <Choice
        label="Show it as"
        value={section.variant ?? 'steps'}
        options={[
          ['steps', 'Numbered steps'],
          ['sessions', 'A plan with dates'],
        ]}
        onPick={(variant) => set({ variant })}
      />
    )
  } else if (section.type === 'cta') {
    fields = (
      <Choice
        label="Shape"
        value={section.layout ?? 'banner'}
        options={[
          ['banner', 'Full width'],
          ['boxed', 'Rounded card'],
        ]}
        onPick={(layout) => set({ layout })}
      />
    )
  } else if (section.type === 'columns') {
    fields = (
      <Choice
        label="Space between columns"
        value={section.gap ?? 'md'}
        options={[
          ['sm', 'Small'],
          ['md', 'Normal'],
          ['lg', 'Wide'],
        ]}
        onPick={(gap) => set({ gap })}
      />
    )
  } else if (section.type === 'imageText') {
    fields = (
      <Choice
        label="Picture on the"
        value={section.imagePosition ?? 'left'}
        options={[
          ['left', 'Left'],
          ['right', 'Right'],
        ]}
        onPick={(imagePosition) => set({ imagePosition })}
      />
    )
  }
  return fields ? <Group title="Layout">{fields}</Group> : null
}

const SIZES = [{ value: '', label: 'As the theme' }, ...SIZE_OPTIONS.map((size) => ({ value: size as string, label: SIZE_LABELS[size] }))]

function TextStyle({ section, onChange }: { section: Section; onChange: (typography: Typography | undefined) => void }) {
  const style = section.typography ?? {}
  const set = (patch: Partial<Typography>) => {
    const kept = Object.entries({ ...style, ...patch }).filter(([, value]) => value)
    onChange(kept.length ? (Object.fromEntries(kept) as Typography) : undefined)
  }
  return (
    <Group title="Text style and colours">
      <SelectField label="Letters" value={style.family ?? ''} options={FONT_OPTIONS.map((f) => (f.value ? f : { ...f, label: 'As the theme' }))} onChange={(family) => set({ family })} />
      <TwoCol>
        <SelectField label="Heading size" value={style.headingSize ?? ''} options={SIZES} onChange={(size) => set({ headingSize: (size || undefined) as Size | undefined })} />
        <SelectField label="Text size" value={style.bodySize ?? ''} options={SIZES} onChange={(size) => set({ bodySize: (size || undefined) as Size | undefined })} />
      </TwoCol>
      <Choice
        label="Line up"
        value={style.align ?? ''}
        options={[
          ['', 'As the theme'],
          ['left', 'Left'],
          ['center', 'Middle'],
        ]}
        onPick={(align) => set({ align: align || undefined })}
      />
      <TwoCol>
        <Colour label="Text colour" value={style.textColor} onChange={(textColor) => set({ textColor })} />
        <Colour label="Background" value={style.backgroundColor} onChange={(backgroundColor) => set({ backgroundColor })} />
      </TwoCol>
    </Group>
  )
}

/* ---------------- a step or a column ---------------- */

function PartFields({ page, section, part, index, count, site, setSite, onPart }: SectionProps & { part: ColumnBlock | TimelineItem; index: number; count: number }) {
  const set = (patch: Partial<ColumnBlock> | Partial<TimelineItem>) => setSite((now) => patchPart(now, page.slug, section.id, part.id, patch))
  const step = section.type === 'timeline'
  const act = (what: PartAct) => onPart(section.id, part.id, what)
  return (
    <>
      <Group title="Words" open>
        {step ? (
          <>
            <Field name="date" label="When" value={(part as TimelineItem).date ?? ''} placeholder="Week 1" onChange={(date) => set({ date: date || undefined })} />
            <Field name="title" label="Name of the step" rewrite value={(part as TimelineItem).title} onChange={(title) => set({ title })} />
            <Field name="description" label="Text" rewrite multiline rows={4} value={(part as TimelineItem).description ?? ''} onChange={(description) => set({ description: description || undefined })} />
          </>
        ) : (
          <>
            <Field name="heading" label="Heading" rewrite value={(part as ColumnBlock).heading ?? ''} onChange={(heading) => set({ heading: heading || undefined })} />
            <Field name="body" label="Text" rewrite multiline rows={4} value={(part as ColumnBlock).body ?? ''} onChange={(body) => set({ body: body || undefined })} />
            <LinesField name="bullets" label="List" value={(part as ColumnBlock).bullets ?? []} onChange={(bullets) => set({ bullets: bullets.length ? bullets : undefined })} />
          </>
        )}
      </Group>
      {step ? null : (
        <Group title="Buttons" open>
          <LinkTargetField name="button" label="Button" value={(part as ColumnBlock).button} onChange={(button) => set({ button })} pages={sortedPages(site)} offerings={site.offerings} />
        </Group>
      )}
      <Group title="Picture or video">
        <MediaField label="Picture or video" name="media" media={part.media} onChange={(media) => set({ media })} onUpload={uploadMedia} />
      </Group>
      <div className="nx-sb-actions">
        <button type="button" className="nx-btn nx-btn-ghost" disabled={index === 0} onClick={() => act('earlier')}>
          Move earlier
        </button>
        <button type="button" className="nx-btn nx-btn-ghost" disabled={index === count - 1} onClick={() => act('later')}>
          Move later
        </button>
        <button type="button" className="nx-btn nx-btn-ghost" data-danger disabled={count < 2} onClick={() => act('delete')}>
          {step ? 'Delete step' : 'Delete column'}
        </button>
      </div>
    </>
  )
}

/* ---------------- a page ---------------- */

function PageFields({ page, site, setSite, liveAt, onAddress, onDeletePage }: InspectorProps & { page: Page }) {
  const pages = sortedPages(site)
  const at = pages.findIndex((p) => p.slug === page.slug)
  const [address, setAddress] = useState(page.slug)
  useEffect(() => setAddress(page.slug), [page.slug])
  const wanted = pageSlugify(address)
  const live = liveAt(page.slug)
  // The same rule as on the website: a page's own words, or else those of the whole site.
  const google = page.seo?.title || page.seo?.description ? page.seo : site.seo
  const googleTitle = google?.title || (page.isHome ? site.business.name : `${page.title} · ${site.business.name}`)
  const seo = (patch: Partial<NonNullable<Page['seo']>>) => {
    const next = { ...page.seo, ...patch }
    // Emptied again means the words of the whole site, so nothing may stay behind here.
    setSite((now) => patchPage(now, page.slug, { seo: Object.values(next).some(Boolean) ? next : undefined }))
  }

  return (
    <>
      <Group title="Page" open>
        <Field name="title" label="Name" maxLength={60} value={page.title} hint="Shown in the menu." onChange={(title) => setSite((now) => patchPage(now, page.slug, { title }))} />
        {page.isHome ? (
          <p className="nx-store-hint">This is the home page. People see it first.</p>
        ) : (
          <form
            className="nx-sb-address"
            onSubmit={(e) => {
              e.preventDefault()
              if (wanted && wanted !== page.slug) onAddress(page.slug, address)
            }}
          >
            <Field label="Address" value={address} hint={`Your website address, then /${wanted || page.slug}`} onChange={setAddress} />
            {wanted && wanted !== page.slug ? (
              <>
                {live ? (
                  <p className="nx-sb-caution" role="alert">
                    People may have saved {live}. After you publish, that link stops working.
                  </p>
                ) : null}
                <button type="submit" className="nx-btn nx-btn-ghost">
                  Change the address
                </button>
              </>
            ) : null}
          </form>
        )}
        <CheckField label="Show in the menu" checked={page.showInNav} onChange={(showInNav) => setSite((now) => patchPage(now, page.slug, { showInNav }))} />
      </Group>

      <Group title="In Google" open>
        <div className="nx-sb-google" aria-label="How it looks in Google" role="img">
          <span>{(live ?? liveAt(pages.find((p) => p.isHome)?.slug ?? '') ?? 'your website').split('/')[0]}</span>
          <strong>{googleTitle}</strong>
          <p>{google?.description || 'Google picks a line from the page. Write your own below.'}</p>
        </div>
        <Field label="Title" value={page.seo?.title ?? ''} placeholder={googleTitle} onChange={(title) => seo({ title: title || undefined })} />
        <Field label="Description" multiline rows={3} value={page.seo?.description ?? ''} onChange={(description) => seo({ description: description || undefined })} />
      </Group>

      <div className="nx-sb-actions">
        {page.isHome ? null : (
          <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setSite((now) => makeHome(now, page.slug))}>
            Make it the home page
          </button>
        )}
        <button type="button" className="nx-btn nx-btn-ghost" disabled={at === 0} onClick={() => setSite((now) => movePage(now, page.slug, -1))}>
          Earlier in the menu
        </button>
        <button type="button" className="nx-btn nx-btn-ghost" disabled={at === pages.length - 1} onClick={() => setSite((now) => movePage(now, page.slug, 1))}>
          Later in the menu
        </button>
        <button type="button" className="nx-btn nx-btn-ghost" data-danger disabled={pages.length < 2} onClick={() => onDeletePage(page.slug)}>
          Delete page
        </button>
      </div>
    </>
  )
}

/* ---------------- what is on every page ---------------- */

function HeaderFields(props: InspectorProps) {
  const { site, setSite, onPick } = props
  return (
    <>
      <Group title="Name and logo" open>
        <BrandFields {...props} />
      </Group>
      <Group title="Menu" open>
        <div className="nx-store-picker">
          {sortedPages(site).map((page) => (
            <label key={page.slug} className="nx-store-picker-row">
              <input type="checkbox" checked={page.showInNav} onChange={(e) => setSite((now) => patchPage(now, page.slug, { showInNav: e.target.checked }))} />
              <span>
                <strong>{page.title}</strong>
                {page.isHome ? <em>Home page</em> : null}
              </span>
            </label>
          ))}
        </div>
        <p className="nx-store-hint">The ticked pages are in the menu.</p>
        <button type="button" className="nx-btn nx-btn-ghost" onClick={() => onPick({ kind: 'settings' })}>
          Colours and fonts
        </button>
      </Group>
    </>
  )
}

function FooterFields({ site, setSite }: InspectorProps) {
  const footer: SiteFooter = site.footer ?? { note: '', links: [], showContact: true }
  const set = (patch: Partial<SiteFooter>) => setSite((now) => ({ ...now, footer: { ...footer, ...patch } }))
  return (
    <>
      <Group title="Words" open>
        <Field label="Small line" value={footer.note} onChange={(note) => set({ note })} />
        <CheckField label="Show contact details" checked={footer.showContact} onChange={(showContact) => set({ showContact })} />
      </Group>
      <Group title="Links" open>
        {footer.links.map((link, i) => (
          <LinkTargetField
            key={i}
            label={`Link ${i + 1}`}
            value={link}
            onChange={(next) => set({ links: footer.links.flatMap((l, at) => (at !== i ? [l] : next ? [next] : [])) })}
            pages={sortedPages(site)}
            offerings={site.offerings}
          />
        ))}
        <button type="button" className="nx-sb-add" onClick={() => set({ links: [...footer.links, { label: 'Contact', kind: 'contact' }] })}>
          <Icon name="plus" /> Add a link
        </button>
      </Group>
    </>
  )
}

function PopupFields({ site, setSite }: InspectorProps) {
  const popup: SitePopup = site.popup ?? { enabled: false, title: '', description: '', trigger: 'delay', delaySeconds: 5, frequency: 'once-per-visitor', dismissible: true }
  const set = (patch: Partial<SitePopup>) => setSite((now) => ({ ...now, popup: { ...popup, ...patch } }))
  return (
    <>
      <Group title="Words" open>
        <CheckField label="Show the pop-up to visitors" checked={popup.enabled} onChange={(enabled) => set({ enabled })} />
        <Field label="Heading" value={popup.title} onChange={(title) => set({ title })} />
        <Field label="Text" multiline rows={3} value={popup.description} onChange={(description) => set({ description })} />
      </Group>
      <Group title="Buttons" open>
        <LinkTargetField label="Button" value={popup.button} onChange={(button) => set({ button })} pages={sortedPages(site)} offerings={site.offerings} />
      </Group>
      <Group title="Picture or video">
        <MediaField label="Picture or video" media={popup.media} onChange={(media) => set({ media })} onUpload={uploadMedia} />
      </Group>
      <Group title="When it shows">
        <TwoCol>
          <SelectField
            label="Open it"
            value={popup.trigger}
            options={[
              { value: 'delay', label: 'After a moment' },
              { value: 'load', label: 'Straight away' },
            ]}
            onChange={(trigger) => set({ trigger })}
          />
          {popup.trigger === 'delay' ? (
            <Field label="Seconds to wait" type="number" min={0} max={120} value={String(popup.delaySeconds)} onChange={(n) => set({ delaySeconds: Math.min(120, Math.max(0, Number(n) || 0)) })} />
          ) : null}
        </TwoCol>
        <SelectField
          label="How often"
          value={popup.frequency}
          options={[
            { value: 'once-per-visitor', label: 'Once for each visitor' },
            { value: 'every-visit', label: 'Every visit' },
          ]}
          hint="When you change it, people who saw it before see it again."
          onChange={(frequency) => set({ frequency })}
        />
        <CheckField label="Visitors can close it" checked={popup.dismissible !== false} onChange={(dismissible) => set({ dismissible })} />
      </Group>
    </>
  )
}
