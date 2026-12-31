import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { IMAGE_HINT, IMAGE_PICK, MEDIA_HINT, MEDIA_PICK } from '~/lib/media-files'
import { progressWords, type UploadProgress, type uploadMedia } from '~/lib/media-upload'
import { getAccessToken } from '~/lib/session'
import type { LinkTarget, Page, SiteOffering } from '~/lib/site-config'
import { rewriteSiteText } from '~/server/site-ideas'

/* ------------------------------------------------------------------ */
/* Primitives                                                         */
/* ------------------------------------------------------------------ */

/* ---- Other words, from the AI ---- */

/** The section the text is in and the words around it. Null where nobody may ask the AI. */
export const RewriteContext = createContext<{ section: string; around: string } | null>(null)

/** The button, and what it brings. The owner's own words stay in the list, so trying one is safe. */
function useRewrite(field: string, text: string, onUse: (text: string) => void, wanted: boolean): { button: ReactNode; choices: ReactNode } {
  const about = useContext(RewriteContext)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [list, setList] = useState<{ mine: string; choices: string[] } | null>(null)
  const asked = useRef(0)
  const id = useId()
  if (!about || !wanted) return { button: null, choices: null }

  const ask = async () => {
    const turn = ++asked.current
    const mine = list?.mine ?? text
    setBusy(true)
    setError('')
    try {
      const accessToken = (await getAccessToken()) || undefined
      const { choices } = await rewriteSiteText({ data: { accessToken, text: mine, field, ...about } })
      if (turn === asked.current) setList({ mine, choices })
    } catch (e) {
      if (turn === asked.current) setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      if (turn === asked.current) setBusy(false)
    }
  }
  const close = () => {
    asked.current++
    setBusy(false)
    setError('')
    setList(null)
  }
  const open = busy || Boolean(error) || Boolean(list)

  return {
    button: (
      <button type="button" className="nx-sb-rewrite" aria-expanded={open} aria-controls={id} onClick={() => (open ? close() : void ask())}>
        <img src="/dolphin/calm.png" alt="" width={18} height={18} />
        {open ? 'Close' : text.trim() ? 'Rewrite' : 'Write it'}
        <span className="nx-sb-sr"> {field}</span>
      </button>
    ),
    choices: (
      <div id={id} className="nx-sb-choices" role="group" aria-label={`Other words: ${field}`} hidden={!open}>
        {busy ? (
          <p role="status">
            <img src="/dolphin/thinking.webp" alt="" width={32} height={32} />
            Finding other words…
          </p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : (
          [...(list?.mine.trim() ? [list.mine] : []), ...(list?.choices ?? [])].map((choice, i) => (
            <button key={choice} type="button" aria-pressed={choice === text} onClick={() => onUse(choice)}>
              {i === 0 && list?.mine.trim() ? <small>Yours</small> : null}
              {choice}
            </button>
          ))
        )}
        {busy ? null : (
          <button type="button" className="nx-btn nx-btn-ghost" onClick={() => void ask()}>
            Try again
          </button>
        )}
      </div>
    ),
  }
}

export function Field({
  label,
  name,
  rewrite = false,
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
  /** What the preview calls it, so clicking the words there opens this. */
  name?: string
  /** Offer other words for it. */
  rewrite?: boolean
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
  const other = useRewrite(label, value, onChange, rewrite)
  return (
    <div data-name={name}>
      <div className="nx-sb-label">
        <label className="nx-label" htmlFor={id}>
          {label}
        </label>
        {other.button}
      </div>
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
      {other.choices}
      {hint ? <p className="nx-store-hint">{hint}</p> : null}
    </div>
  )
}

/** A list written one per line. What is typed stays as typed, also a line that is still empty. */
export function LinesField({ label, name, value, onChange, hint }: { label: string; name?: string; value: string[]; onChange: (lines: string[]) => void; hint?: string }) {
  const id = useId()
  const [text, setText] = useState(value.join('\n'))
  const given = value.join('\n')
  useEffect(() => {
    setText((typed) => (linesToList(typed).join('\n') === given ? typed : given))
  }, [given])
  return (
    <div data-name={name}>
      <label className="nx-label" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        className="nx-textarea"
        rows={3}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          onChange(linesToList(e.target.value))
        }}
      />
      <p className="nx-store-hint">{hint ?? 'One on each line.'}</p>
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

export function Colour({ label, value, onChange }: { label: string; value: string | undefined; onChange: (value: string | undefined) => void }) {
  return (
    <div role="group" aria-label={label}>
      <span className="nx-label">{label}</span>
      <div className="nx-store-color-row">
        <input type="color" className="nx-store-swatch" aria-label={`${label}: pick`} value={/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : '#ffffff'} onChange={(e) => onChange(e.target.value)} />
        <input className="nx-input" aria-label={`${label}: code`} value={value ?? ''} placeholder="As the theme" onChange={(e) => onChange(e.target.value || undefined)} />
      </div>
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

const mediaType = (url: string): 'image' | 'video' => (/\.(mp4|webm)(\?|$)/i.test(url) ? 'video' : 'image')

/** A picture that is somewhere on the web already. It is used once the address is whole. */
function AddressField({ value, onUse }: { value: string; onUse: (url: string) => void }) {
  const id = useId()
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const use = (typed: string) => {
    const url = typed.trim()
    if (url !== value && /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) onUse(url)
  }
  return (
    <div>
      <label className="nx-label" htmlFor={id}>
        Or paste a web address
      </label>
      <input
        id={id}
        className="nx-input"
        type="url"
        value={text}
        placeholder="https://…"
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => use(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') use(e.currentTarget.value)
        }}
        onPaste={(e) => {
          const input = e.currentTarget
          window.setTimeout(() => use(input.value))
        }}
      />
    </div>
  )
}

export function MediaField({
  label,
  media,
  onChange,
  onUpload,
  imagesOnly = false,
  name,
}: {
  label: string
  name?: string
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
    <div className="nx-store-media" data-name={name}>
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
            label="What it shows"
            value={media.alt}
            placeholder="Say it in a few words, for people who cannot see it"
            onChange={(alt) => onChange({ ...media, alt })}
          />
          <AddressField value={media.url} onUse={(url) => onChange({ ...media, type: mediaType(url), url })} />
          {media.type === 'video' ? (
            <Field
              label="Still picture before the video plays"
              value={media.posterUrl || ''}
              hint="The web address of a picture. The video plays by itself, without sound."
              onChange={(posterUrl) =>
                onChange({ ...media, ...(posterUrl.trim() ? { posterUrl } : { posterUrl: undefined }) })
              }
            />
          ) : null}
        </>
      ) : (
        <AddressField value="" onUse={(url) => onChange({ type: mediaType(url), url, alt: '' })} />
      )}
      {error ? <p className="nx-store-error">{error}</p> : null}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Link target picker                                                 */
/* ------------------------------------------------------------------ */

const KIND_OPTIONS = [
  { value: 'contact', label: 'Your contact section' },
  { value: 'offering', label: 'An offering' },
  { value: 'page', label: 'A page on this site' },
  { value: 'url', label: 'Another website' },
] as const

export function LinkTargetField({
  label,
  name,
  value,
  onChange,
  pages,
  offerings,
}: {
  label: string
  name?: string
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
    <div className="nx-store-link" data-name={name}>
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
            label="Words on it"
            value={target.label}
            placeholder="Book / Inquire"
            onChange={(nextLabel) => onChange({ ...target, label: nextLabel })}
          />
          <div>
            <label className="nx-label" htmlFor={`${id}-kind`}>
              Goes to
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
              options={[
                ...(offerings.some((o) => o.id === target.offeringId) ? [] : [{ value: target.offeringId || '', label: offerings.length ? 'Pick an offering' : 'No offerings yet' }]),
                ...offerings.map((offering) => ({ value: offering.id, label: offering.title })),
              ]}
              onChange={(offeringId) => onChange({ ...target, offeringId })}
              hint="Opens your contact section with this offering filled in."
            />
          ) : null}

          {target.kind === 'page' ? (
            <SelectField
              label="Page"
              value={target.pageSlug || ''}
              options={[
                ...(pages.some((p) => p.slug === target.pageSlug) ? [] : [{ value: target.pageSlug || '', label: 'Pick a page' }]),
                ...pages.map((page) => ({ value: page.slug, label: page.isHome ? `${page.title} (home)` : page.title })),
              ]}
              onChange={(pageSlug) => onChange({ ...target, pageSlug })}
            />
          ) : null}

          {target.kind === 'url' ? (
            <>
              <Field
                label="Web address"
                value={target.href || ''}
                type="url"
                placeholder="https://example.com"
                hint="Starts with https://. For email use mailto: and for a phone number tel:"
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
