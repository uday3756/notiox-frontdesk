import { useEffect, useRef, useState } from 'react'
import { WhenFields } from '~/components/offerings/when-fields'
import { IMAGE_PICK } from '~/lib/media-files'
import { uploadMedia } from '~/lib/media-upload'
import { clearOfferingDraft, loadOfferingDraft, saveOfferingDraft } from '~/lib/offering-draft'
import { formatPlanPrice, isHttpUrl, MAX_GALLERY } from '~/lib/offering-format'
import { ideaPlanName, ideaTerm, sessionTimes, usualCurrency, whenWords, type DayTime, type OfferingIdea } from '~/lib/offering-idea'
import { getAccessToken } from '~/lib/session'
import type { OfferingKind, OfferingMode, OfferingTerm, OfferingVisibility, OwnerOffering, OwnerPlan } from '~/lib/types'
import {
  linkPlanToOffering,
  unlinkPlanFromOffering,
  upsertOffering,
  upsertPlan,
} from '~/server/catalog'

const STEPS = ['Images', 'Title', 'Description', 'Prices & plans', 'Format', 'Schedule', 'Review'] as const
type Step = (typeof STEPS)[number]

const STEP_PROMPTS: Record<Step, { question: string; hint: string }> = {
  Images: {
    question: 'Add images for this offering',
    hint: 'A cover image leads the share page and storefront card. Add up to 5 more to show the space, materials or past sessions.',
  },
  Title: {
    question: 'What is it called?',
    hint: 'Clients see the title everywhere. The code is optional and only for your own reference.',
  },
  Description: {
    question: 'Describe it',
    hint: 'Who it is for, what happens, and what clients walk away with.',
  },
  'Prices & plans': {
    question: 'Set the price with plans',
    hint: 'A plan is a named price you can reuse across offerings. Attach existing plans, or create a new one here.',
  },
  Format: {
    question: 'How is it delivered?',
    hint: 'Choose 1:1 or group, and whether clients come onsite or join online.',
  },
  Schedule: {
    question: 'When does it run?',
    hint: 'All optional. Leave the last day empty when it has no end.',
  },
  Review: {
    question: 'Review and save',
    hint: 'Check everything below. Use Edit to jump back to a step.',
  },
}

export const TERM_LABELS: Record<OfferingTerm, string> = {
  monthly: 'Monthly recurring',
  fixed: 'Fixed term',
}

export const KIND_LABELS: Record<OfferingKind, string> = {
  class: 'Class',
  program: 'Program',
  meeting: 'Meeting',
  session: 'Session',
  other: 'Other',
}

/** Everything the owner fills in, as kept between closing and reopening the form. */
type FormValues = {
  title: string
  kind: OfferingKind
  description: string
  imageUrl: string
  gallery: string[]
  oneToOne: boolean
  mode: OfferingMode
  place: string
  onlineUrl: string
  offeringCode: string
  term: OfferingTerm | null
  startsOn: string
  endsOn: string
  /** Weekdays and times the first sessions are made from. New offerings only. */
  times: DayTime[]
  minutes: number
  planIds: string[]
  planName: string
  planAmount: string
}

type FormDraft = FormValues & {
  step: Step
  furthest: number
  planCurrency: string
  /** Plans attached when the form was opened, to tell the owner's own changes apart. */
  basePlanIds: string[]
  /** The assistant filled this in. */
  byAssistant?: boolean
}

/** Reapplies the draft's plan changes to the plans attached now, so one attached since is kept. */
function mergePlanIds(draft: Pick<FormDraft, 'planIds' | 'basePlanIds'>, attached: string[]): string[] {
  const kept = attached.filter((id) => draft.planIds.includes(id) || !draft.basePlanIds.includes(id))
  const added = draft.planIds.filter((id) => !draft.basePlanIds.includes(id) && !kept.includes(id))
  return [...kept, ...added]
}

function sameValue(key: keyof FormValues, a: FormValues, b: FormValues): boolean {
  if (key === 'planIds') return [...a.planIds].sort().join() === [...b.planIds].sort().join()
  return JSON.stringify(a[key]) === JSON.stringify(b[key])
}

function savedValues(editing: OwnerOffering | null, planIds: string[]): FormValues {
  return {
    title: editing?.title ?? '',
    kind: editing?.kind ?? 'class',
    description: editing?.description ?? '',
    imageUrl: editing?.image_url ?? '',
    gallery: editing?.gallery_urls ?? [],
    oneToOne: editing?.is_one_to_one ?? false,
    mode: editing?.mode ?? 'onsite',
    place: editing?.place ?? '',
    onlineUrl: editing?.online_url ?? '',
    offeringCode: editing?.offering_code ?? '',
    term: editing?.term ?? null,
    startsOn: editing?.starts_on ?? '',
    endsOn: editing?.ends_on ?? '',
    times: [],
    minutes: 60,
    planIds,
    planName: '',
    planAmount: '',
  }
}

/** What the sentence box filled in, for carrying on in this form. */
export function ideaToForm(idea: OfferingIdea): Partial<FormDraft> {
  const { price, priceFor: _for, planId, ...same } = idea
  const { isOneToOne: oneToOne, ...values } = same
  return {
    ...values,
    oneToOne,
    term: ideaTerm(idea),
    planIds: planId ? [planId] : [],
    ...(price ? { planName: ideaPlanName(idea), planAmount: String(price.amount), planCurrency: price.currency } : {}),
    step: 'Review',
    furthest: STEPS.length - 1,
    byAssistant: true,
  }
}

export function OfferingCreatePanel(props: {
  editing: OwnerOffering | null
  editingPlanIds: string[]
  plans: OwnerPlan[]
  /** Where unsaved typing is kept. */
  draftKey: string
  /** `kept` is true when there is unsaved typing to come back to. */
  onClose: (kept: boolean) => void
  /** Discards the kept typing and shows a fresh form. */
  onStartOver: () => void
  onSaved: (offering: OwnerOffering, shareUrl: string) => Promise<void>
  onPlansChanged: () => Promise<void>
}) {
  const { editing, draftKey } = props
  const draftBase = editing?.updated_at ?? ''
  const [saved] = useState(() => savedValues(editing, props.editingPlanIds))
  // The assistant hands over only the fields it filled in, so the rest come from a fresh form.
  const [draft] = useState(() => {
    const stored = loadOfferingDraft<Partial<FormDraft>>(draftKey, draftBase)
    return stored && { ...saved, basePlanIds: saved.planIds, ...stored }
  })
  const initial = draft ?? saved
  // What the assistant wrote is saved as a draft: nobody else sees it before the owner decides.
  const byAssistant = !editing && Boolean(draft?.byAssistant)
  const [step, setStep] = useState<Step>(draft?.step ?? 'Images')
  const [furthest, setFurthest] = useState(draft?.furthest ?? (editing ? STEPS.length - 1 : 0))
  const [title, setTitle] = useState(initial.title)
  const [kind, setKind] = useState<OfferingKind>(initial.kind)
  const [description, setDescription] = useState(initial.description)
  const [imageUrl, setImageUrl] = useState(initial.imageUrl)
  const [gallery, setGallery] = useState<string[]>(initial.gallery)
  const [oneToOne, setOneToOne] = useState(initial.oneToOne)
  const [mode, setMode] = useState<OfferingMode>(initial.mode)
  const [place, setPlace] = useState(initial.place)
  const [onlineUrl, setOnlineUrl] = useState(initial.onlineUrl)
  const [offeringCode, setOfferingCode] = useState(initial.offeringCode)
  const [term, setTerm] = useState<OfferingTerm | null>(initial.term)
  const [startsOn, setStartsOn] = useState(initial.startsOn)
  const [endsOn, setEndsOn] = useState(initial.endsOn)
  const [times, setTimes] = useState(initial.times)
  const [minutes, setMinutes] = useState(initial.minutes)
  const [planIds, setPlanIds] = useState<string[]>(draft ? mergePlanIds(draft, saved.planIds) : saved.planIds)
  const [newPlanOpen, setNewPlanOpen] = useState(props.plans.length === 0 || Boolean(initial.planName))
  const [planName, setPlanName] = useState(initial.planName)
  const [planAmount, setPlanAmount] = useState(initial.planAmount)
  const [planCurrency, setPlanCurrency] = useState(
    draft?.planCurrency ?? usualCurrency(props.plans),
  )
  const [uploading, setUploading] = useState<'cover' | 'gallery' | null>(null)
  const [busy, setBusy] = useState(false)
  /** Pressing twice after a dropped connection still makes one offering. */
  const [newId] = useState(() => crypto.randomUUID())
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const coverRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bodyRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
  }, [step])

  useEffect(() => {
    if (props.plans.length === 0) setNewPlanOpen(true)
  }, [props.plans.length])

  const values: FormValues = {
    title,
    kind,
    description,
    imageUrl,
    gallery,
    oneToOne,
    mode,
    place,
    onlineUrl,
    offeringCode,
    term,
    startsOn,
    endsOn,
    times,
    minutes,
    planIds,
    planName,
    planAmount,
  }
  const changed = (Object.keys(saved) as (keyof FormValues)[]).some((key) => !sameValue(key, values, saved))
  const draftJson = JSON.stringify({
    ...values,
    step,
    furthest,
    planCurrency,
    basePlanIds: saved.planIds,
    ...(byAssistant ? { byAssistant } : {}),
  } satisfies FormDraft)

  useEffect(() => {
    if (changed) saveOfferingDraft(draftKey, draftBase, JSON.parse(draftJson) as FormDraft)
    else clearOfferingDraft(draftKey)
  }, [changed, draftJson, draftKey, draftBase])

  const stepError: Partial<Record<Step, string | null>> = {
    Title: title.trim() ? null : 'Add a title.',
    Format:
      mode === 'online' && onlineUrl.trim() && !isHttpUrl(onlineUrl.trim())
        ? 'The online link has to start with https://. You can also leave it empty for now.'
        : null,
    Schedule:
      startsOn && endsOn && endsOn < startsOn ? 'End date must be on or after the start date.' : null,
  }
  const stepIndex = STEPS.indexOf(step)
  const selectedPlans = props.plans.filter((p) => planIds.includes(p.id))

  function goTo(target: Step) {
    const targetIndex = STEPS.indexOf(target)
    if (targetIndex > stepIndex) {
      const blocking = STEPS.slice(0, targetIndex).find((s) => stepError[s])
      if (blocking) {
        setStep(blocking)
        setError(stepError[blocking] ?? null)
        return
      }
    }
    setError(null)
    setNote(null)
    setStep(target)
    setFurthest((f) => Math.max(f, targetIndex))
  }

  // A price typed for a new offering counts, whether or not its own button was pressed.
  const typedAmount = planAmount.trim() ? Number(planAmount) : NaN
  const typedPlan =
    !editing && planName.trim() && typedAmount >= 0 && /^[A-Za-z]{3}$/.test(planCurrency.trim())
      ? { name: planName.trim(), price: { amount: typedAmount, currency: planCurrency.trim() } }
      : undefined

  const uploadImage = async (file: File) => (await uploadMedia(file, { imagesOnly: true })).url

  async function onPickCover(file: File | undefined) {
    if (!file) return
    setUploading('cover')
    setError(null)
    try {
      setImageUrl(await uploadImage(file))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed')
    } finally {
      setUploading(null)
      if (coverRef.current) coverRef.current.value = ''
    }
  }

  async function onPickGallery(files: FileList | null) {
    if (!files?.length) return
    const room = MAX_GALLERY - gallery.length
    const picked = Array.from(files).slice(0, Math.max(0, room))
    setUploading('gallery')
    setError(files.length > room ? `Only ${MAX_GALLERY} extra images fit; the rest were skipped.` : null)
    try {
      for (const file of picked) {
        const url = await uploadImage(file)
        setGallery((g) => [...g, url].slice(0, MAX_GALLERY))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed')
    } finally {
      setUploading(null)
      if (galleryRef.current) galleryRef.current.value = ''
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
      setNote(`Created “${plan.name}” (${formatPlanPrice(plan.price)}) and attached it.`)
      await props.onPlansChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the plan')
    } finally {
      setBusy(false)
    }
  }

  async function save(visibility?: OfferingVisibility) {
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
          ...(editing
            ? { id: editing.id }
            : { newId, planIds: planIds.filter((id) => props.plans.some((p) => p.id === id)), newPlan: typedPlan, sessions: sessionTimes({ startsOn, endsOn, times, minutes }) }),
          title,
          description: description || undefined,
          kind,
          imageUrl,
          galleryUrls: gallery,
          isOneToOne: oneToOne,
          mode,
          place: mode === 'onsite' ? place : '',
          onlineUrl: mode === 'online' ? onlineUrl : '',
          offeringCode,
          startsOn,
          endsOn,
          term: term ?? '',
          visibility,
        },
      })
      if (editing) {
        const before = new Set(props.editingPlanIds)
        const after = new Set(planIds.filter((id) => props.plans.some((p) => p.id === id)))
        // Each call rewrites the workspace blob, so these must run one at a time.
        for (const planId of after) {
          if (!before.has(planId)) await linkPlanToOffering({ data: { accessToken, offeringId: editing.id, planId } })
        }
        for (const planId of before) {
          if (!after.has(planId)) await unlinkPlanFromOffering({ data: { accessToken, offeringId: editing.id, planId } })
        }
      }
      clearOfferingDraft(draftKey)
      await props.onSaved(result.offering, result.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
      setBusy(false)
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || uploading) return
    if (step === 'Prices & plans' && newPlanOpen && planName.trim()) {
      void createPlan()
      return
    }
    if (step === 'Review') void save(byAssistant ? 'draft' : undefined)
    else goTo(STEPS[stepIndex + 1]!)
  }

  const nextLabel =
    (step === 'Images' && !imageUrl && gallery.length === 0) ||
    (step === 'Description' && !description.trim()) ||
    (step === 'Prices & plans' && planIds.length === 0 && !typedPlan)
      ? 'Skip for now'
      : 'Next'
  const prompt = STEP_PROMPTS[step]

  return (
    <form className="nx-panel nx-wizard nx-animate-in" aria-label="Offering details" onSubmit={onSubmit} noValidate>
      <div className="nx-wizard-head">
        <h2 className="nx-panel-title" style={{ margin: 0 }}>
          {editing ? `Update “${editing.title}”` : 'New offering'}
        </h2>
        <button type="button" className="nx-btn nx-btn-ghost" onClick={() => props.onClose(changed)} disabled={busy}>
          Close
        </button>
      </div>

      {draft && changed && (
        <div className="nx-wizard-note nx-wizard-kept" role="status">
          <span>
            {draft.byAssistant ? 'This is filled in for you. Check it, then save it.' : 'We kept what you typed last time.'}
          </span>
          <button
            type="button"
            className="nx-wizard-edit"
            disabled={busy}
            onClick={() => {
              if (!confirm(editing ? 'Undo your changes to this offering?' : 'Clear everything you typed here?')) return
              props.onStartOver()
            }}
          >
            Start over
          </button>
        </div>
      )}

      <ol className="nx-wizard-steps" aria-label="Steps">
        {STEPS.map((s, i) => {
          const state = s === step ? 'current' : i <= furthest ? 'done' : 'todo'
          return (
            <li key={s}>
              <button
                type="button"
                className={`nx-wizard-step nx-wizard-step-${state}`}
                aria-current={s === step ? 'step' : undefined}
                disabled={i > furthest || busy}
                onClick={() => goTo(s)}
              >
                <span className="nx-wizard-dot">{state === 'done' ? '✓' : i + 1}</span>
                <span className="nx-wizard-step-label">{s}</span>
              </button>
            </li>
          )
        })}
      </ol>
      <div className="nx-wizard-bar" aria-hidden>
        <span style={{ width: `${((stepIndex + 1) / STEPS.length) * 100}%` }} />
      </div>

      <div className="nx-wizard-body" ref={bodyRef}>
        <div>
          <p className="nx-wizard-count">
            Step {stepIndex + 1} of {STEPS.length}
          </p>
          <h3 className="nx-wizard-question">{prompt.question}</h3>
          <p className="nx-panel-muted" style={{ margin: 0 }}>
            {prompt.hint}
          </p>
        </div>

        {step === 'Images' && (
          <>
            <div>
              <span className="nx-label">Cover image</span>
              {imageUrl ? (
                <div style={{ display: 'grid', gap: '0.5rem' }}>
                  <img src={imageUrl} alt="Cover" className="nx-wizard-cover" />
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className="nx-btn nx-btn-ghost"
                      disabled={uploading !== null}
                      onClick={() => coverRef.current?.click()}
                    >
                      {uploading === 'cover' ? 'Uploading…' : 'Replace'}
                    </button>
                    <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setImageUrl('')}>
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="nx-wizard-drop"
                  data-autofocus
                  disabled={uploading !== null}
                  onClick={() => coverRef.current?.click()}
                >
                  {uploading === 'cover' ? 'Uploading…' : '+ Upload cover image'}
                </button>
              )}
              <input
                ref={coverRef}
                type="file"
                accept={IMAGE_PICK}
                hidden
                aria-label="Cover image file"
                onChange={(e) => void onPickCover(e.target.files?.[0])}
              />
            </div>
            <div>
              <span className="nx-label">
                More images ({gallery.length}/{MAX_GALLERY})
              </span>
              <div className="nx-wizard-thumbs">
                {gallery.map((url, i) => (
                  <div key={url + i} className="nx-wizard-thumb">
                    <img src={url} alt={`Image ${i + 2}`} />
                    <button
                      type="button"
                      aria-label={`Remove image ${i + 2}`}
                      onClick={() => setGallery((g) => g.filter((_, j) => j !== i))}
                    >
                      ×
                    </button>
                  </div>
                ))}
                {gallery.length < MAX_GALLERY && (
                  <button
                    type="button"
                    className="nx-wizard-thumb nx-wizard-thumb-add"
                    disabled={uploading !== null}
                    onClick={() => galleryRef.current?.click()}
                  >
                    {uploading === 'gallery' ? '…' : '+ Add'}
                  </button>
                )}
              </div>
              <input
                ref={galleryRef}
                type="file"
                accept={IMAGE_PICK}
                multiple
                hidden
                aria-label="More image files"
                onChange={(e) => void onPickGallery(e.target.files)}
              />
            </div>
          </>
        )}

        {step === 'Title' && (
          <>
            <div>
              <label className="nx-label" htmlFor="offTitle">
                Title
              </label>
              <input
                id="offTitle"
                className="nx-input"
                data-autofocus
                placeholder="e.g. Adult ADHD Starter (6 weeks)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
            <div>
              <span className="nx-label">Kind</span>
              <div className="nx-filters" style={{ marginBottom: 0 }}>
                {(Object.keys(KIND_LABELS) as OfferingKind[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={kind === k}
                    className={`nx-chip${kind === k ? ' nx-chip-active' : ''}`}
                    onClick={() => setKind(k)}
                  >
                    {KIND_LABELS[k]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="nx-label" htmlFor="offCode">
                Offering code
              </label>
              <input
                id="offCode"
                className="nx-input"
                maxLength={64}
                placeholder="Optional, e.g. ADHD-101"
                value={offeringCode}
                onChange={(e) => setOfferingCode(e.target.value)}
              />
            </div>
          </>
        )}

        {step === 'Description' && (
          <div>
            <label className="nx-label" htmlFor="offDesc">
              Description
            </label>
            <textarea
              id="offDesc"
              className="nx-textarea"
              data-autofocus
              rows={6}
              placeholder="Weekly group coaching for adults newly diagnosed with ADHD…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        )}

        {step === 'Prices & plans' && (
          <>
            {props.plans.length > 0 && (
              <div>
                <span className="nx-label">Your plans · tap to attach</span>
                <div className="nx-wizard-plans">
                  {props.plans.map((p) => {
                    const on = planIds.includes(p.id)
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={on}
                        className={`nx-wizard-plan${on ? ' nx-wizard-plan-on' : ''}`}
                        onClick={() =>
                          setPlanIds((ids) => (on ? ids.filter((id) => id !== p.id) : [...ids, p.id]))
                        }
                      >
                        <span className="nx-wizard-plan-check" aria-hidden>
                          {on ? '✓' : ''}
                        </span>
                        <span className="nx-wizard-plan-name">{p.name}</span>
                        <span className="nx-wizard-plan-price">{formatPlanPrice(p.price)}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {newPlanOpen ? (
              <div className="nx-wizard-newplan">
                <strong style={{ fontSize: '0.9rem' }}>
                  {props.plans.length === 0 ? 'No plans yet. Create the first one' : 'Create a new plan'}
                </strong>
                <PlanFields
                  idPrefix="newPlan"
                  name={planName}
                  amount={planAmount}
                  currency={planCurrency}
                  onName={setPlanName}
                  onAmount={setPlanAmount}
                  onCurrency={setPlanCurrency}
                  namePlaceholder={title.trim() ? `e.g. ${title.trim()} · monthly` : 'e.g. Monthly membership'}
                  autoFocus
                >
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className="nx-btn nx-btn-primary"
                      disabled={busy}
                      onClick={() => void createPlan()}
                    >
                      {busy ? 'Creating…' : 'Create & attach plan'}
                    </button>
                    {props.plans.length > 0 && (
                      <button
                        type="button"
                        className="nx-btn nx-btn-ghost"
                        onClick={() => {
                          setPlanName('')
                          setPlanAmount('')
                          setNewPlanOpen(false)
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </PlanFields>
              </div>
            ) : (
              <button
                type="button"
                className="nx-btn nx-btn-ghost"
                style={{ justifySelf: 'start' }}
                onClick={() => {
                  setNewPlanOpen(true)
                  setNote(null)
                }}
              >
                + Create a new plan
              </button>
            )}

            {note && <div className="nx-wizard-note">{note}</div>}
            <p className="nx-panel-muted" style={{ margin: 0 }}>
              {selectedPlans.length
                ? `Attached: ${selectedPlans.map((p) => `${p.name} (${formatPlanPrice(p.price)})`).join(', ')}`
                : 'No price attached yet. You can continue and attach a plan later.'}
            </p>
          </>
        )}

        {step === 'Format' && (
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
                    {value ? 'Yes, 1:1' : 'No, group'}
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
                />
                <p className="nx-panel-muted" style={{ margin: '0.3rem 0 0' }}>
                  Only you and booked clients see this link. You can add it later.
                </p>
              </div>
            )}
          </>
        )}

        {step === 'Schedule' && (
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
            <WhenFields
              idPrefix="off"
              sessions={!editing}
              value={{ startsOn, endsOn, times, minutes }}
              onChange={(change) => {
                if (change.startsOn !== undefined) setStartsOn(change.startsOn)
                if (change.endsOn !== undefined) setEndsOn(change.endsOn)
                if (change.times) setTimes(change.times)
                if (change.minutes) setMinutes(change.minutes)
              }}
            />
          </>
        )}

        {step === 'Review' && (
          <dl className="nx-wizard-review">
            <ReviewRow label="Images" onEdit={() => goTo('Images')}>
              {imageUrl || gallery.length ? (
                <span className="nx-wizard-review-thumbs">
                  {[imageUrl, ...gallery].filter(Boolean).map((u, i) => (
                    <img key={u + i} src={u} alt="" />
                  ))}
                </span>
              ) : (
                'None'
              )}
            </ReviewRow>
            <ReviewRow label="Title" onEdit={() => goTo('Title')}>
              {title || '—'} · {KIND_LABELS[kind]}
              {offeringCode.trim() ? ` · ${offeringCode.trim()}` : ''}
            </ReviewRow>
            <ReviewRow label="Description" onEdit={() => goTo('Description')}>
              {description || '—'}
            </ReviewRow>
            <ReviewRow label="Prices & plans" onEdit={() => goTo('Prices & plans')}>
              {[...selectedPlans, ...(typedPlan ? [typedPlan] : [])].map((p) => `${p.name} (${formatPlanPrice(p.price)})`).join(', ') || 'None attached'}
            </ReviewRow>
            <ReviewRow label="Format" onEdit={() => goTo('Format')}>
              {oneToOne ? '1:1' : 'Group'} · {mode === 'onsite' ? `Onsite${place ? ` · ${place}` : ''}` : `Online${onlineUrl.trim() ? ` · ${onlineUrl}` : ', no link yet'}`}
            </ReviewRow>
            <ReviewRow label="Schedule" onEdit={() => goTo('Schedule')}>
              {term ? TERM_LABELS[term] : 'No term'}
              {times.length && startsOn
                ? ` · ${whenWords({ startsOn, endsOn, times, minutes })}`
                : startsOn || endsOn
                  ? ` · ${startsOn || '—'} to ${endsOn || 'open-ended'}`
                  : ''}
            </ReviewRow>
          </dl>
        )}
      </div>

      {error && <div className="nx-callout">{error}</div>}

      <div className="nx-wizard-nav">
        <button
          type="button"
          className="nx-btn nx-btn-ghost"
          disabled={stepIndex === 0 || busy}
          onClick={() => goTo(STEPS[stepIndex - 1]!)}
        >
          ← Back
        </button>
        {step === 'Review' && !editing && !byAssistant ? (
          <button
            type="button"
            className="nx-btn nx-btn-ghost nx-wizard-draft"
            disabled={busy || uploading !== null}
            onClick={() => void save('draft')}
          >
            Save as draft
          </button>
        ) : null}
        {step === 'Review' ? (
          <button type="submit" className="nx-btn nx-btn-primary" disabled={busy || uploading !== null}>
            {busy ? 'Saving…' : editing ? 'Save changes' : byAssistant ? 'Save as draft' : 'Create offering'}
          </button>
        ) : (
          <button type="submit" className="nx-btn nx-btn-primary" disabled={uploading !== null || busy}>
            {nextLabel} →
          </button>
        )}
      </div>
    </form>
  )
}

function ReviewRow(props: { label: string; onEdit: () => void; children: React.ReactNode }) {
  return (
    <>
      <dt className="nx-label" style={{ margin: 0 }}>
        {props.label}
      </dt>
      <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{props.children}</dd>
      <dd style={{ margin: 0 }}>
        <button type="button" className="nx-wizard-edit" onClick={props.onEdit}>
          Edit
        </button>
      </dd>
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
  namePlaceholder?: string
  autoFocus?: boolean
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
          placeholder={props.namePlaceholder}
          autoFocus={props.autoFocus}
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
