import { useId, useState } from 'react'
import { IMAGE_HINT, IMAGE_PICK, MEDIA_HINT, MEDIA_PICK } from '~/lib/media-files'
import { progressWords, type UploadProgress, type uploadMedia } from '~/lib/media-upload'
import type { LinkTarget, Page, SiteOffering } from '~/lib/site-config'

/* ------------------------------------------------------------------ */
/* Primitives                                                         */
/* ------------------------------------------------------------------ */

export function Field({
  label,
  value,
  onChange,
  multiline,
  rows = 3,
  placeholder,
  hint,
  maxLength,
  type = 'text',
  min,
  max,
  step,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  multiline?: boolean
  rows?: number
  placeholder?: string
  hint?: string
  maxLength?: number
  type?: 'text' | 'number' | 'url' | 'email' | 'tel'
  min?: number
  max?: number
  step?: number
}) {
  const id = useId()
  return (
    <div>
      <label className="nx-label" htmlFor={id}>
        {label}
      </label>
      {multiline ? (
        <textarea
          id={id}
          className="nx-textarea"
          rows={rows}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          id={id}
          className="nx-input"
          type={type}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          min={min}
          max={max}
          step={step}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {hint ? <p className="nx-store-hint">{hint}</p> : null}
    </div>
  )
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  disabled = false,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  hint?: string
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div>
      <label className="nx-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="nx-select"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint ? <p className="nx-store-hint">{hint}</p> : null}
    </div>
  )
}

export function CheckField({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  hint?: string
}) {
  return (
    <div>
      <label className="nx-store-check">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        {label}
      </label>
      {hint ? <p className="nx-store-hint">{hint}</p> : null}
    </div>
  )
}

export function TwoCol({ children }: { children: React.ReactNode }) {
  return <div className="nx-store-two">{children}</div>
}

export function ThreeCol({ children }: { children: React.ReactNode }) {
  return <div className="nx-store-three">{children}</div>
}

export function linesToList(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

/* ------------------------------------------------------------------ */
/* Media picker                                                       */
/* ------------------------------------------------------------------ */

export function MediaField({
  label,
  media,
  onChange,
  onUpload,
  imagesOnly = false,
}: {
  label: string
  media: { type: 'image' | 'video'; url: string; alt: string; posterUrl?: string } | undefined
  onChange: (media: { type: 'image' | 'video'; url: string; alt: string; posterUrl?: string } | undefined) => void
  onUpload: typeof uploadMedia
  imagesOnly?: boolean
}) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function pick(file: File | null) {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const uploaded = await onUpload(file, { imagesOnly, onProgress: setProgress })
      onChange({
        type: uploaded.type,
        url: uploaded.url,
        alt: media?.alt || '',
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const working = progress ? progressWords(progress) : 'Working…'

  return (
    <div className="nx-store-media">
      <span className="nx-label">{label}</span>
      {media?.url ? (
        <div className="nx-store-media-preview">
          {media.type === 'video' ? (
            <video src={media.url} muted loop playsInline preload="metadata" />
          ) : (
            <img src={media.url} alt={media.alt || ''} />
          )}
          <div className="nx-store-media-actions">
            <label className="nx-btn nx-btn-ghost nx-store-file">
              {busy ? working : 'Replace'}
              <input
                id={id}
                type="file"
                accept={imagesOnly ? IMAGE_PICK : MEDIA_PICK}
                disabled={busy}
                onChange={(e) => void pick(e.target.files?.[0] ?? null)}
              />
            </label>
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              onClick={() => onChange(undefined)}
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <label className="nx-store-drop">
          <span>{busy ? working : imagesOnly ? 'Upload an image' : 'Upload an image or video'}</span>
          <span className="nx-store-hint">
            {imagesOnly ? IMAGE_HINT : MEDIA_HINT}
          </span>
          <input
            type="file"
            accept={imagesOnly ? IMAGE_PICK : MEDIA_PICK}
            disabled={busy}
            onChange={(e) => void pick(e.target.files?.[0] ?? null)}
          />
        </label>
      )}
      {media?.url ? (
        <>
          <Field
            label="Alt text"
            value={media.alt}
            placeholder="Describe the image for screen readers"
            onChange={(alt) => onChange({ ...media, alt })}
          />
          <Field
            label="Or paste an image or video URL"
            value={media.url}
            type="url"
            onChange={(url) =>
              onChange(url.trim() ? { ...media, url } : undefined)
            }
          />
          {media.type === 'video' ? (
            <Field
              label="Poster image URL"
              value={media.posterUrl || ''}
              hint="Shown before the video plays. Strongly recommended — videos autoplay muted with no controls."
              onChange={(posterUrl) =>
                onChange({ ...media, ...(posterUrl.trim() ? { posterUrl } : { posterUrl: undefined }) })
              }
            />
          ) : null}
        </>
      ) : (
        <Field
          label="Or paste an image or video URL"
          value=""
          type="url"
          placeholder="https://…"
          onChange={(url) =>
            onChange(
              url.trim()
                ? {
                    type: /\.(mp4|webm)(\?|$)/i.test(url) ? 'video' : 'image',
                    url,
                    alt: '',
                  }
                : undefined,
            )
          }
        />
      )}
      {error ? <p className="nx-store-error">{error}</p> : null}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Typography                                                         */
/* ------------------------------------------------------------------ */

const SIZE_OPTIONS = ['', 'xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const
const SIZE_LABELS: Record<string, string> = {
  '': 'Theme default',
  xs: 'XS',
  sm: 'Small',
  md: 'Medium',
  lg: 'Large',
  xl: 'Extra large',
  '2xl': 'Display',
}

export function TypographyField({
  typography,
  onChange,
  fontOptions,
}: {
  typography:
    | { family?: string; headingSize?: string; bodySize?: string; align?: 'left' | 'center' }
    | undefined
  onChange: (
    typography:
      | { family?: string; headingSize?: string; bodySize?: string; align?: 'left' | 'center' }
      | undefined
  ) => void
  fontOptions: { label: string; value: string }[]
}) {
  const current = typography || {}
  function set(patch: Record<string, string | undefined>) {
    const next = { ...current, ...patch }
    const cleaned = Object.fromEntries(
      Object.entries(next).filter(([, value]) => value !== undefined && value !== ''),
    )
    onChange(Object.keys(cleaned).length ? (cleaned as typeof current) : undefined)
  }

  return (
    <details className="nx-store-details">
      <summary>Typography override</summary>
      <div className="nx-form-grid" style={{ paddingTop: '0.6rem' }}>
        <div>
          <label className="nx-label">Heading font</label>
          <select
            className="nx-select"
            value={current.family || ''}
            onChange={(e) => set({ family: e.target.value || undefined })}
          >
            {fontOptions.map((font) => (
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
              value={current.headingSize || ''}
              onChange={(e) => set({ headingSize: e.target.value || undefined })}
            >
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
              value={current.bodySize || ''}
              onChange={(e) => set({ bodySize: e.target.value || undefined })}
            >
              {SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {SIZE_LABELS[size]}
                </option>
              ))}
            </select>
          </div>
        </TwoCol>
        <SelectField
          label="Alignment"
          value={(current.align || '') as '' | 'left' | 'center'}
          options={[
            { value: '', label: 'Theme default' },
            { value: 'left', label: 'Left' },
            { value: 'center', label: 'Center' },
          ]}
          onChange={(value) =>
            set({ align: value === 'left' || value === 'center' ? value : undefined })
          }
        />
      </div>
    </details>
  )
}

/* ------------------------------------------------------------------ */
/* Link target picker                                                 */
/* ------------------------------------------------------------------ */

const KIND_OPTIONS = [
  { value: 'contact', label: 'Scroll to contact' },
  { value: 'offering', label: 'An offering' },
  { value: 'page', label: 'A page' },
  { value: 'url', label: 'External URL' },
] as const

export function LinkTargetField({
  label,
  value,
  onChange,
  pages,
  offerings,
}: {
  label: string
  value: LinkTarget | undefined
  onChange: (value: LinkTarget | undefined) => void
  pages: Page[]
  offerings: SiteOffering[]
}) {
  const enabled = Boolean(value)
  const target: LinkTarget = value ?? { label: '', kind: 'contact' }
  const id = useId()

  function switchKind(kind: LinkTarget['kind']) {
    const base = { label: target.label, kind }
    if (kind === 'offering') {
      onChange({ ...base, offeringId: offerings[0]?.id ?? '' } as LinkTarget)
    } else if (kind === 'page') {
      onChange({ ...base, pageSlug: pages[0]?.slug ?? '' } as LinkTarget)
    } else if (kind === 'url') {
      onChange({ ...base, href: target.href || 'https://' } as LinkTarget)
    } else {
      onChange(base as LinkTarget)
    }
  }

  return (
    <div className="nx-store-link">
      <label className="nx-store-check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) =>
            onChange(e.target.checked ? { label: 'Book / Inquire', kind: 'contact' } : undefined)
          }
        />
        {label}
      </label>

      {value ? (
        <div className="nx-form-grid" style={{ gap: '0.6rem', paddingTop: '0.4rem' }}>
          <Field
            label="Button label"
            value={target.label}
            placeholder="Book / Inquire"
            onChange={(nextLabel) => onChange({ ...target, label: nextLabel })}
          />
          <div>
            <label className="nx-label" htmlFor={`${id}-kind`}>
              Links to
            </label>
            <select
              id={`${id}-kind`}
              className="nx-select"
              value={target.kind}
              onChange={(e) => switchKind(e.target.value as LinkTarget['kind'])}
            >
              {KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          {target.kind === 'offering' ? (
            <SelectField
              label="Offering"
              value={target.offeringId || ''}
              options={
                offerings.length
                  ? offerings.map((offering) => ({ value: offering.id, label: offering.title }))
                  : [{ value: '', label: 'No offerings yet' }]
              }
              onChange={(offeringId) => onChange({ ...target, offeringId })}
              hint="Opens the contact section with this offering preselected."
            />
          ) : null}

          {target.kind === 'page' ? (
            <SelectField
              label="Page"
              value={target.pageSlug || ''}
              options={pages.map((page) => ({
                value: page.slug,
                label: page.isHome ? `${page.title} (home)` : page.title,
              }))}
              onChange={(pageSlug) => onChange({ ...target, pageSlug })}
            />
          ) : null}

          {target.kind === 'url' ? (
            <>
              <Field
                label="URL"
                value={target.href || ''}
                type="url"
                placeholder="https://example.com"
                hint="http(s):, mailto:, tel: or #anchor"
                onChange={(href) => onChange({ ...target, href })}
              />
              <CheckField
                label="Open in a new tab"
                checked={target.newTab === true}
                onChange={(newTab) =>
                  onChange({ ...target, ...(newTab ? { newTab } : { newTab: undefined }) })
                }
              />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
