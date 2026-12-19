import { useRef, useState } from 'react'
import { fileToBase64 } from '~/lib/file-base64'
import { formatPlanPrice, isHttpUrl } from '~/lib/offering-format'
import { getAccessToken } from '~/lib/session'
import type { OfferingKind, OfferingMode, OfferingTerm, OwnerOffering, OwnerPlan } from '~/lib/types'
import {
  linkPlanToOffering,
  unlinkPlanFromOffering,
  upsertOffering,
  upsertPlan,
} from '~/server/catalog'
import { uploadStorefrontMedia } from '~/server/storefront-media'

const STEPS = ['Basics', 'Where', 'When', 'Plans', 'Review'] as const

const TERM_LABELS: Record<OfferingTerm, string> = {
  monthly: 'Monthly recurring',
  fixed: 'Fixed term',
}
type Step = (typeof STEPS)[number]

const KIND_LABELS: Record<OfferingKind, string> = {
  class: 'Class',
  program: 'Program',
  meeting: 'Meeting',
  session: 'Session',
  other: 'Other',
}

export function OfferingCreatePanel(props: {
  editing: OwnerOffering | null
  editingPlanIds: string[]
  plans: OwnerPlan[]
  onClose: () => void
  onSaved: (offeringId: string, shareUrl: string) => Promise<void>
  onPlansChanged: () => Promise<void>
}) {
  const { editing } = props
  const [step, setStep] = useState<Step>('Basics')
  const [title, setTitle] = useState(editing?.title ?? '')
  const [kind, setKind] = useState<OfferingKind>(editing?.kind ?? 'class')
  const [description, setDescription] = useState(editing?.description ?? '')
  const [imageUrl, setImageUrl] = useState(editing?.image_url ?? '')
  const [oneToOne, setOneToOne] = useState(editing?.is_one_to_one ?? false)
  const [mode, setMode] = useState<OfferingMode>(editing?.mode ?? 'onsite')
  const [place, setPlace] = useState(editing?.place ?? '')
  const [onlineUrl, setOnlineUrl] = useState(editing?.online_url ?? '')
  const [offeringCode, setOfferingCode] = useState(editing?.offering_code ?? '')
  const [term, setTerm] = useState<OfferingTerm | null>(editing?.term ?? null)
  const [startsOn, setStartsOn] = useState(editing?.starts_on ?? '')
  const [endsOn, setEndsOn] = useState(editing?.ends_on ?? '')
  const [planIds, setPlanIds] = useState<string[]>(props.editingPlanIds)
  const [newPlanOpen, setNewPlanOpen] = useState(false)
  const [planName, setPlanName] = useState('')
  const [planAmount, setPlanAmount] = useState('')
  const [planCurrency, setPlanCurrency] = useState('INR')
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const basicsError = title.trim() ? null : 'Add a title.'
  const whereError =
    mode === 'online' && !isHttpUrl(onlineUrl.trim())
      ? 'Online offerings need a valid online URL starting with http:// or https://.'
      : null
  const whenError =
    startsOn && endsOn && endsOn < startsOn ? 'End date must be on or after the start date.' : null
  const stepError: Partial<Record<Step, string | null>> = {
    Basics: basicsError,
    Where: whereError,
    When: whenError,
  }
  const stepIndex = STEPS.indexOf(step)

  function goTo(target: Step) {
    const targetIndex = STEPS.indexOf(target)
    const blocking = STEPS.slice(0, targetIndex).find((s) => stepError[s])
    if (blocking && targetIndex > stepIndex) {
      setStep(blocking)
      setError(stepError[blocking] ?? null)
      return
    }
    setError(null)
    setStep(target)
  }

  async function onPickImage(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file (JPG, PNG, WebP, AVIF or GIF).')
      return
    }
    setUploading(true)
    setError(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const result = await uploadStorefrontMedia({
        data: {
          accessToken,
          filename: file.name,
          contentType: file.type,
          data: await fileToBase64(file),
        },
      })
      if (result.type !== 'image') throw new Error('That file is not an image.')
      setImageUrl(result.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function createPlan() {
    const amount = Number(planAmount)
    if (!planName.trim() || planAmount.trim() === '' || !Number.isFinite(amount) || amount < 0) {
      setError('A plan needs a name and a price of 0 or more.')
      return
    }
    if (!/^[A-Za-z]{3}$/.test(planCurrency.trim())) {
      setError('Currency must be a 3-letter code such as INR.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const { plan } = await upsertPlan({
        data: { accessToken, name: planName, price: { amount, currency: planCurrency } },
      })
      setPlanIds((ids) => [...ids, plan.id])
      setPlanName('')
      setPlanAmount('')
      setNewPlanOpen(false)
      await props.onPlansChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the plan')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    const blocking = STEPS.find((s) => stepError[s])
    if (blocking) {
      setStep(blocking)
      setError(stepError[blocking] ?? null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const result = await upsertOffering({
        data: {
          accessToken,
          id: editing?.id,
          title,
          description: description || undefined,
          kind,
          imageUrl,
          isOneToOne: oneToOne,
          mode,
          place: mode === 'onsite' ? place : '',
          onlineUrl: mode === 'online' ? onlineUrl : '',
          offeringCode,
          startsOn,
          endsOn,
          term: term ?? '',
        },
      })
      const offeringId = result.offering.id
      const before = new Set(props.editingPlanIds)
      const after = new Set(planIds.filter((id) => props.plans.some((p) => p.id === id)))
      // Each call rewrites the workspace blob, so these must run one at a time.
      for (const planId of after) {
        if (!before.has(planId)) {
          await linkPlanToOffering({ data: { accessToken, offeringId, planId } })
        }
      }
      for (const planId of before) {
        if (!after.has(planId)) {
          await unlinkPlanFromOffering({ data: { accessToken, offeringId, planId } })
        }
      }
      await props.onSaved(offeringId, result.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
      setBusy(false)
    }
  }

  const selectedPlans = props.plans.filter((p) => planIds.includes(p.id))

  return (
    <section className="nx-panel nx-form-grid nx-animate-in" aria-label="Offering details">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <h2 className="nx-panel-title" style={{ margin: 0 }}>
          {editing ? 'Update offering' : 'New offering'}
        </h2>
        <button type="button" className="nx-btn nx-btn-ghost" onClick={props.onClose} disabled={busy}>
          Close
        </button>
      </div>

      <div className="nx-filters" style={{ marginBottom: 0 }} role="tablist">
        {STEPS.map((s, i) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={s === step}
            className={`nx-chip${s === step ? ' nx-chip-active' : ''}`}
            onClick={() => goTo(s)}
          >
            {i + 1}. {s}
          </button>
        ))}
      </div>

      {step === 'Basics' && (
        <>
          <div>
            <span className="nx-label">Image</span>
            {imageUrl ? (
              <div style={{ display: 'grid', gap: '0.5rem' }}>
                <img
                  src={imageUrl}
                  alt=""
                  style={{ width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: '0.4rem' }}
                />
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="nx-btn nx-btn-ghost"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                  >
                    Replace
                  </button>
                  <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setImageUrl('')}>
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="nx-btn nx-btn-ghost"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
              >
                {uploading ? 'Uploading…' : 'Upload image'}
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
              hidden
              onChange={(e) => void onPickImage(e.target.files?.[0])}
            />
          </div>
          <div>
            <label className="nx-label" htmlFor="offTitle">
              Title
            </label>
            <input
              id="offTitle"
              className="nx-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="nx-label" htmlFor="offCode">
              Offering code
            </label>
            <input
              id="offCode"
              className="nx-input"
              maxLength={64}
              placeholder="Optional, e.g. YOGA-101"
              value={offeringCode}
              onChange={(e) => setOfferingCode(e.target.value)}
            />
          </div>
          <div>
            <label className="nx-label" htmlFor="offKind">
              Kind
            </label>
            <select
              id="offKind"
              className="nx-select"
              value={kind}
              onChange={(e) => setKind(e.target.value as OfferingKind)}
            >
              {(Object.keys(KIND_LABELS) as OfferingKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="nx-label" htmlFor="offDesc">
              Description
            </label>
            <textarea
              id="offDesc"
              className="nx-textarea"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </>
      )}

      {step === 'Where' && (
        <>
          <div>
            <span className="nx-label">1:1 (one client at a time)</span>
            <div className="nx-filters" style={{ marginBottom: 0 }}>
              {[true, false].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  aria-pressed={oneToOne === value}
                  className={`nx-chip${oneToOne === value ? ' nx-chip-active' : ''}`}
                  onClick={() => setOneToOne(value)}
                >
                  {value ? 'Yes' : 'No'}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="nx-label">Onsite or online</span>
            <div className="nx-filters" style={{ marginBottom: 0 }}>
              {(['onsite', 'online'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  className={`nx-chip${mode === value ? ' nx-chip-active' : ''}`}
                  onClick={() => setMode(value)}
                >
                  {value === 'onsite' ? 'Onsite' : 'Online'}
                </button>
              ))}
            </div>
          </div>
          {mode === 'onsite' ? (
            <div>
              <label className="nx-label" htmlFor="offPlace">
                Place
              </label>
              <input
                id="offPlace"
                className="nx-input"
                placeholder="Address or room"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
              />
            </div>
          ) : (
            <div>
              <label className="nx-label" htmlFor="offUrl">
                Online URL
              </label>
              <input
                id="offUrl"
                className="nx-input"
                type="url"
                inputMode="url"
                placeholder="https://meet.example.com/your-room"
                value={onlineUrl}
                onChange={(e) => setOnlineUrl(e.target.value)}
                required
              />
            </div>
          )}
        </>
      )}

      {step === 'When' && (
        <>
          <div>
            <span className="nx-label">Term</span>
            <div className="nx-filters" style={{ marginBottom: 0 }}>
              {([null, 'monthly', 'fixed'] as const).map((value) => (
                <button
                  key={value ?? 'none'}
                  type="button"
                  aria-pressed={term === value}
                  className={`nx-chip${term === value ? ' nx-chip-active' : ''}`}
                  onClick={() => setTerm(value)}
                >
                  {value ? TERM_LABELS[value] : 'Not set'}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
            <div>
              <label className="nx-label" htmlFor="offStarts">
                Start date
              </label>
              <input
                id="offStarts"
                className="nx-input"
                type="date"
                value={startsOn}
                onChange={(e) => setStartsOn(e.target.value)}
              />
            </div>
            <div>
              <label className="nx-label" htmlFor="offEnds">
                End date
              </label>
              <input
                id="offEnds"
                className="nx-input"
                type="date"
                min={startsOn || undefined}
                value={endsOn}
                onChange={(e) => setEndsOn(e.target.value)}
              />
            </div>
          </div>
          <p className="nx-panel-muted" style={{ margin: 0 }}>
            All optional. Leave the end date empty for an open-ended monthly offering.
          </p>
        </>
      )}

      {step === 'Plans' && (
        <>
          {props.plans.length === 0 ? (
            <p className="nx-panel-muted" style={{ margin: 0 }}>
              No plans yet. Add one below; you can attach it to other offerings later.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: '0.4rem' }}>
              {props.plans.map((p) => (
                <label key={p.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={planIds.includes(p.id)}
                    onChange={(e) =>
                      setPlanIds((ids) =>
                        e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id),
                      )
                    }
                  />
                  <span>
                    {p.name} <span className="nx-panel-muted">· {formatPlanPrice(p.price)}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
          {newPlanOpen ? (
            <PlanFields
              name={planName}
              amount={planAmount}
              currency={planCurrency}
              onName={setPlanName}
              onAmount={setPlanAmount}
              onCurrency={setPlanCurrency}
              idPrefix="newPlan"
            >
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button type="button" className="nx-btn nx-btn-primary" disabled={busy} onClick={() => void createPlan()}>
                  Add plan
                </button>
                <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setNewPlanOpen(false)}>
                  Cancel
                </button>
              </div>
            </PlanFields>
          ) : (
            <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setNewPlanOpen(true)}>
              + New plan
            </button>
          )}
        </>
      )}

      {step === 'Review' && (
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '0.4rem 0.9rem' }}>
          <ReviewRow label="Image">{imageUrl ? 'Added' : 'None'}</ReviewRow>
          <ReviewRow label="Title">{title || '—'}</ReviewRow>
          <ReviewRow label="Code">{offeringCode.trim() || '—'}</ReviewRow>
          <ReviewRow label="Kind">{KIND_LABELS[kind]}</ReviewRow>
          <ReviewRow label="Description">{description || '—'}</ReviewRow>
          <ReviewRow label="1:1">{oneToOne ? 'Yes' : 'No'}</ReviewRow>
          <ReviewRow label="Mode">{mode === 'onsite' ? 'Onsite' : 'Online'}</ReviewRow>
          {mode === 'onsite' ? (
            <ReviewRow label="Place">{place || '—'}</ReviewRow>
          ) : (
            <ReviewRow label="Online URL">{onlineUrl || '—'}</ReviewRow>
          )}
          <ReviewRow label="Term">{term ? TERM_LABELS[term] : '—'}</ReviewRow>
          <ReviewRow label="Dates">
            {startsOn || endsOn ? `${startsOn || '—'} to ${endsOn || '—'}` : '—'}
          </ReviewRow>
          <ReviewRow label="Plans">
            {selectedPlans.length
              ? selectedPlans.map((p) => `${p.name} (${formatPlanPrice(p.price)})`).join(', ')
              : 'None'}
          </ReviewRow>
        </dl>
      )}

      {error && <div className="nx-callout">{error}</div>}

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
        <button
          type="button"
          className="nx-btn nx-btn-ghost"
          disabled={stepIndex === 0 || busy}
          onClick={() => goTo(STEPS[stepIndex - 1]!)}
        >
          Back
        </button>
        {step === 'Review' ? (
          <button type="button" className="nx-btn nx-btn-primary" disabled={busy || uploading} onClick={() => void save()}>
            {busy ? 'Saving…' : editing ? 'Update' : 'Create'}
          </button>
        ) : (
          <button type="button" className="nx-btn nx-btn-primary" disabled={uploading} onClick={() => goTo(STEPS[stepIndex + 1]!)}>
            Next
          </button>
        )}
      </div>
    </section>
  )
}

function ReviewRow(props: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="nx-label" style={{ margin: 0 }}>
        {props.label}
      </dt>
      <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{props.children}</dd>
    </>
  )
}

export function PlanFields(props: {
  idPrefix: string
  name: string
  amount: string
  currency: string
  onName: (v: string) => void
  onAmount: (v: string) => void
  onCurrency: (v: string) => void
  children?: React.ReactNode
}) {
  return (
    <div className="nx-form-grid">
      <div>
        <label className="nx-label" htmlFor={`${props.idPrefix}Name`}>
          Plan name
        </label>
        <input
          id={`${props.idPrefix}Name`}
          className="nx-input"
          value={props.name}
          onChange={(e) => props.onName(e.target.value)}
          required
        />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 6rem', gap: '0.5rem' }}>
        <div>
          <label className="nx-label" htmlFor={`${props.idPrefix}Amount`}>
            Price
          </label>
          <input
            id={`${props.idPrefix}Amount`}
            className="nx-input"
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            value={props.amount}
            onChange={(e) => props.onAmount(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="nx-label" htmlFor={`${props.idPrefix}Currency`}>
            Currency
          </label>
          <input
            id={`${props.idPrefix}Currency`}
            className="nx-input"
            maxLength={3}
            value={props.currency}
            onChange={(e) => props.onCurrency(e.target.value.toUpperCase())}
            required
          />
        </div>
      </div>
      {props.children}
    </div>
  )
}
