import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CopyLink } from '~/components/CopyLink'
import { KIND_LABELS } from '~/components/offerings/create-panel'
import { WhenFields } from '~/components/offerings/when-fields'
import { useVoice } from '~/components/useVoice'
import { SpeakButton, VoiceBar } from '~/components/VoiceControls'
import { IMAGE_PICK } from '~/lib/media-files'
import { uploadMedia } from '~/lib/media-upload'
import { clearOfferingDraft, loadOfferingDraft, saveOfferingDraft, type KeptIdea } from '~/lib/offering-draft'
import { formatPlanPrice, visibilityNote } from '~/lib/offering-format'
import { ideaProblem, ideaToSave, listWords, stillToAdd, usualCurrency, type IdeaPart, type OfferingIdea, type PriceFor } from '~/lib/offering-idea'
import { getAccessToken } from '~/lib/session'
import type { OfferingKind, OwnerOffering, OwnerPlan } from '~/lib/types'
import { setOfferingVisibility, upsertOffering } from '~/server/catalog'
import { draftOffering } from '~/server/offering-ideas'

const EXAMPLE = 'Sleep reset, 4 weeks, online, Tuesdays 7pm, ₹3,000'
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'CAD', 'SGD']
const PRICE_FOR: Record<PriceFor, string> = { whole: 'for all of it', session: 'per session', month: 'per month' }

const WHEN_PARTS = [
  ['startsOn', 'start'],
  ['times', 'times'],
  ['minutes', 'length'],
] as const

type Saved = { offering: OwnerOffering; url: string; note: string; missing: string[] }

const MARKS = { guess: 'my guess', add: 'please add', wrote: 'I wrote this' }

/** What the owner still has to look at. */
function Mark({ is }: { is: keyof typeof MARKS | false }) {
  return is ? (
    <span className="nx-idea-mark" data-is={is}>
      {MARKS[is]}
    </span>
  ) : null
}

function Choice<T extends string>(props: { label: ReactNode; id: string; value: T; options: [T, string][]; onPick: (value: T) => void }) {
  return (
    <div role="group" aria-labelledby={props.id}>
      <span className="nx-label" id={props.id}>
        {props.label}
      </span>
      <div className="nx-idea-pick">
        {props.options.map(([value, words]) => (
          <button
            key={value}
            type="button"
            aria-pressed={props.value === value}
            className={`nx-chip${props.value === value ? ' nx-chip-active' : ''}`}
            onClick={() => props.onPick(value)}
          >
            {words}
          </button>
        ))}
      </div>
    </div>
  )
}

/** One sentence in, a filled-in offering out. The owner checks it, saves it, and says who can see it. */
export function OfferingFromWords(props: {
  draftKey: string
  plans: OwnerPlan[]
  hasWebsite: boolean
  googleConnected: boolean
  /** Opened on purpose: go to the box. */
  arrived: boolean
  onByHand: () => void
  /** Carries on in the seven-step form. */
  onAllDetails: (idea: OfferingIdea) => void
  onSaved: () => Promise<void>
  onOpen: (offeringId: string) => void
}) {
  const { draftKey, plans } = props
  const [kept, setKept] = useState<KeptIdea>(
    () => loadOfferingDraft<KeptIdea>(draftKey, '') ?? { id: '', words: '', idea: null, guessed: [], note: '' },
  )
  const [busy, setBusy] = useState<'write' | 'draft' | 'public' | 'private' | 'photo' | null>(null)
  const [error, setError] = useState<{ at: 'box' | 'card'; words: string } | null>(null)
  const [saved, setSaved] = useState<Saved | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const result = useRef<HTMLElement>(null)
  const photo = useRef<HTMLInputElement>(null)
  /** Only the newest request may fill the card in. */
  const asked = useRef(0)
  const { words, idea, guessed } = kept

  const voice = useVoice(
    useCallback((heard: string) => {
      setKept((k) => ({ ...k, words: [k.words.trim(), heard].filter(Boolean).join(' ').slice(0, 1500) }))
      box.current?.focus()
    }, []),
  )

  useEffect(() => {
    if (kept.words.trim() || kept.idea) saveOfferingDraft(draftKey, '', kept)
    else clearOfferingDraft(draftKey)
  }, [draftKey, kept])

  // The box grows with the words, up to a point.
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, 180)}px`
  }, [words])

  const show = () =>
    window.requestAnimationFrame(() => {
      result.current?.focus({ preventScroll: true })
      result.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    })

  useEffect(() => {
    if (!props.arrived) return
    if (kept.idea) show()
    else box.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function draftIt() {
    if (busy || !words.trim()) return
    const mine = ++asked.current
    setBusy('write')
    setError(null)
    setSaved(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
      const got = await draftOffering({ data: { accessToken, words, timeZone } })
      if (mine !== asked.current) return
      if (!got.found) {
        setError({ at: 'box', words: `I could not find an offering in that. Say what it is, like “${EXAMPLE}”.` })
        return
      }
      setKept({ id: crypto.randomUUID(), words, idea: got.idea, guessed: got.guessed, note: got.note })
      show()
    } catch (e) {
      if (mine === asked.current) setError({ at: 'box', words: e instanceof Error ? e.message : 'I could not write that one down. Try again.' })
    } finally {
      if (mine === asked.current) setBusy(null)
    }
  }

  /** What the owner changes is theirs, so its mark goes. */
  const set = (change: Partial<OfferingIdea>, ...parts: IdeaPart[]) => {
    setError(null)
    setKept((k) => (k.idea ? { ...k, idea: { ...k.idea, ...change }, guessed: k.guessed.filter((p) => !parts.includes(p)) } : k))
  }
  const isGuess = (part: IdeaPart) => guessed.includes(part) && 'guess'

  async function save(visibility: 'draft' | 'public') {
    if (busy || !idea) return
    const problem = ideaProblem(idea)
    if (problem) return setError({ at: 'card', words: problem })
    setBusy(visibility)
    setError(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const { offering, url } = await upsertOffering({ data: { accessToken, newId: kept.id, visibility, ...ideaToSave(idea) } })
      setSaved({ offering, url, note: visibilityNote(offering.title, 'draft', offering.visibility, props.hasWebsite), missing: stillToAdd(idea) })
      setKept({ id: '', words: '', idea: null, guessed: [], note: '' })
      show()
      await props.onSaved()
    } catch (e) {
      setError({ at: 'card', words: e instanceof Error ? e.message : 'It was not saved. Try again.' })
    } finally {
      setBusy(null)
    }
  }

  async function open(to: 'public' | 'private') {
    if (busy || !saved) return
    setBusy(to)
    setError(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const { offering, url, before } = await setOfferingVisibility({ data: { accessToken, id: saved.offering.id, visibility: to } })
      setSaved({ ...saved, offering, url, note: visibilityNote(offering.title, before, to, props.hasWebsite) })
      await props.onSaved()
    } catch (e) {
      setError({ at: 'card', words: e instanceof Error ? e.message : 'It did not work. Try again.' })
    } finally {
      setBusy(null)
    }
  }

  async function addPhoto(file: File | undefined) {
    if (!file) return
    setBusy('photo')
    setError(null)
    try {
      const { url } = await uploadMedia(file, { imagesOnly: true })
      set({ imageUrl: url })
    } catch (e) {
      setError({ at: 'card', words: e instanceof Error ? e.message : 'The photo did not upload. Try again.' })
    } finally {
      setBusy(null)
    }
  }

  const listening = voice.state !== 'idle'
  const boxError = error?.at === 'box' ? error.words : voice.error

  return (
    <section className="nx-idea nx-animate-in" aria-label="New offering">
      <form
        className="nx-idea-box"
        onSubmit={(e) => {
          e.preventDefault()
          void draftIt()
        }}
      >
        <label htmlFor="ideaWords">Describe a new offering in a sentence</label>
        <div className="nx-idea-write">
          <textarea
            id="ideaWords"
            ref={box}
            rows={1}
            maxLength={1500}
            placeholder={`For example: ${EXAMPLE}`}
            value={words}
            disabled={busy === 'write'}
            onChange={(e) => {
              const next = e.target.value
              setError(null)
              setKept((k) => ({ ...k, words: next }))
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void draftIt()
              }
            }}
          />
          {listening ? (
            <VoiceBar voice={voice} />
          ) : (
            <div className="nx-idea-tools">
              <SpeakButton voice={voice} disabled={busy === 'write'} />
              <button type="submit" className="nx-btn nx-btn-primary" disabled={busy !== null || !words.trim()}>
                {busy === 'write' ? 'Writing…' : idea ? 'Draft it again' : 'Draft it'}
              </button>
            </div>
          )}
        </div>
        <div className="nx-idea-under">
          {busy === 'write' ? (
            <p role="status">
              <img src="/dolphin/thinking.webp" alt="" width={36} height={36} />
              Filling it in for you…
            </p>
          ) : boxError ? (
            <p role="alert" className="nx-idea-error">
              {boxError}
            </p>
          ) : (
            <p>Type it or say it. I fill in the rest and you check it.</p>
          )}
          <button type="button" className="nx-off-link" disabled={busy !== null} onClick={props.onByHand}>
            Fill it in myself
          </button>
        </div>
      </form>

      {idea ? (
        <form
          ref={result as React.RefObject<HTMLFormElement | null>}
          tabIndex={-1}
          className="nx-panel nx-idea-card"
          aria-label="Check this, then create it"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void save('draft')
          }}
        >
          <div className="nx-idea-head">
            <h2 className="nx-panel-title">Check this, then create it</h2>
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              disabled={busy !== null}
              onClick={() => props.onAllDetails(idea)}
            >
              All details
            </button>
          </div>
          {kept.note ? <p className="nx-idea-note">{kept.note}</p> : null}

          <div className="nx-idea-cols">
            <div className="nx-idea-grid">
              <div>
                <label className="nx-label" htmlFor="ideaTitle">
                  Title <Mark is={isGuess('title')} />
                </label>
                <input id="ideaTitle" className="nx-input" value={idea.title} maxLength={120} onChange={(e) => set({ title: e.target.value }, 'title')} />
              </div>
              <div>
                <label className="nx-label" htmlFor="ideaKind">
                  Kind
                </label>
                <select id="ideaKind" className="nx-select" value={idea.kind} onChange={(e) => set({ kind: e.target.value as OfferingKind })}>
                  {(Object.keys(KIND_LABELS) as OfferingKind[]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>

              <PriceFields key={kept.id} idea={idea} plans={plans} mark={isGuess('price') || (!idea.price && !idea.planId && 'add')} onChange={(change) => set(change, 'price')} />

              <Choice
                id="ideaWho"
                label={
                  <>
                    Who <Mark is={isGuess('who')} />
                  </>
                }
                value={idea.isOneToOne ? 'one' : 'group'}
                options={[
                  ['group', 'Group'],
                  ['one', 'One to one'],
                ]}
                onPick={(v) => set({ isOneToOne: v === 'one' }, 'who')}
              />
              <Choice
                id="ideaMode"
                label={
                  <>
                    Where <Mark is={isGuess('mode')} />
                  </>
                }
                value={idea.mode}
                options={[
                  ['onsite', 'In person'],
                  ['online', 'Online'],
                ]}
                onPick={(mode) => set({ mode }, 'mode')}
              />
              {idea.mode === 'online' ? (
                <div className="nx-idea-wide">
                  <label className="nx-label" htmlFor="ideaLink">
                    Online link <Mark is={idea.onlineUrl.trim() ? isGuess('where') : 'add'} />
                  </label>
                  <input
                    id="ideaLink"
                    className="nx-input"
                    type="url"
                    inputMode="url"
                    placeholder="https://meet.example.com/your-room"
                    value={idea.onlineUrl}
                    onChange={(e) => set({ onlineUrl: e.target.value }, 'where')}
                  />
                  <p className="nx-panel-muted">Only you and booked clients see this link. You can add it later.</p>
                </div>
              ) : (
                <div className="nx-idea-wide">
                  <label className="nx-label" htmlFor="ideaPlace">
                    Place <Mark is={idea.place.trim() ? isGuess('where') : 'add'} />
                  </label>
                  <input id="ideaPlace" className="nx-input" placeholder="Address or room" value={idea.place} onChange={(e) => set({ place: e.target.value }, 'where')} />
                </div>
              )}

            </div>

            <div className="nx-idea-grid">
              <div className="nx-idea-wide">
                <WhenFields
                  idPrefix="idea"
                  value={idea}
                  googleConnected={props.googleConnected}
                  marks={{
                    start: <Mark is={idea.startsOn ? isGuess('start') : 'add'} />,
                    times: <Mark is={isGuess('times')} />,
                    length: <Mark is={isGuess('length')} />,
                  }}
                  onChange={(change) =>
                    set(change, ...WHEN_PARTS.filter(([field]) => field in change).map(([, part]) => part))
                  }
                />
              </div>

              <div className="nx-idea-wide">
                <label className="nx-label" htmlFor="ideaAbout">
                  Description {idea.description ? <Mark is="wrote" /> : null}
                </label>
                <textarea id="ideaAbout" className="nx-textarea" rows={4} value={idea.description} onChange={(e) => set({ description: e.target.value })} />
              </div>

              <div className="nx-idea-wide nx-idea-photo">
                {idea.imageUrl ? <img src={idea.imageUrl} alt="Cover photo" /> : null}
                <button type="button" className="nx-btn nx-btn-ghost" disabled={busy !== null} onClick={() => photo.current?.click()}>
                  {busy === 'photo' ? 'Uploading…' : idea.imageUrl ? 'Change the photo' : 'Add a cover photo'}
                </button>
                {idea.imageUrl ? (
                  <button type="button" className="nx-btn nx-btn-ghost" disabled={busy !== null} onClick={() => set({ imageUrl: '' })}>
                    Remove it
                  </button>
                ) : (
                  <span className="nx-panel-muted">You can also skip this.</span>
                )}
                <input
                  ref={photo}
                  type="file"
                  accept={IMAGE_PICK}
                  hidden
                  aria-label="Cover photo file"
                  onChange={(e) => {
                    void addPhoto(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </div>
            </div>
          </div>

          {error?.at === 'card' ? (
            <p role="alert" className="nx-idea-error">
              {error.words}
            </p>
          ) : null}
          <div className="nx-idea-go">
            <button type="submit" className="nx-btn nx-btn-primary" disabled={busy !== null}>
              {busy === 'draft' ? 'Saving…' : 'Save as draft'}
            </button>
            <button type="button" className="nx-btn nx-btn-ghost" disabled={busy !== null} onClick={() => void save('public')}>
              {busy === 'public' ? 'Making it public…' : 'Create and make public'}
            </button>
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              disabled={busy !== null}
              onClick={() => {
                setError(null)
                setKept((k) => ({ ...k, idea: null, guessed: [], note: '' }))
                box.current?.focus()
              }}
            >
              Discard
            </button>
            <p className="nx-panel-muted">Only you can see a draft. I ask before anyone else can.</p>
          </div>
        </form>
      ) : null}

      {saved ? (
        <section ref={result} tabIndex={-1} className="nx-panel nx-idea-done" aria-label="Saved">
          <img src="/dolphin/head-happy.webp" alt="" width={56} height={56} />
          <div>
            <p role="status">{saved.note}</p>
            {saved.offering.visibility === 'draft' ? <h2 className="nx-panel-title">Shall I make it public?</h2> : null}
            {saved.missing.length ? <p className="nx-panel-muted">Still to add: {listWords(saved.missing)}. Open it to add {saved.missing.length === 1 ? 'it' : 'them'}.</p> : null}
            {error?.at === 'card' ? (
              <p role="alert" className="nx-idea-error">
                {error.words}
              </p>
            ) : null}
            <div className="nx-idea-go">
              {saved.offering.visibility === 'draft' ? (
                <>
                  <button type="button" className="nx-btn nx-btn-primary" disabled={busy !== null} onClick={() => void open('public')}>
                    {busy === 'public' ? 'Making it public…' : 'Make it public'}
                  </button>
                  <button type="button" className="nx-btn nx-btn-ghost" disabled={busy !== null} onClick={() => void open('private')}>
                    {busy === 'private' ? 'Making it private…' : 'Private, by link'}
                  </button>
                </>
              ) : (
                <CopyLink url={saved.url} />
              )}
              <button type="button" className="nx-btn nx-btn-ghost" onClick={() => props.onOpen(saved.offering.id)}>
                Open it
              </button>
              <button type="button" className="nx-btn nx-btn-ghost" disabled={busy !== null} onClick={() => setSaved(null)}>
                {saved.offering.visibility === 'draft' ? 'Skip' : 'Close'}
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </section>
  )
}

function PriceFields(props: { idea: OfferingIdea; plans: OwnerPlan[]; mark: 'guess' | 'add' | false; onChange: (change: Partial<OfferingIdea>) => void }) {
  const { idea, plans } = props
  const [amount, setAmount] = useState(idea.price ? String(idea.price.amount) : '')
  const [currency, setCurrency] = useState(idea.price?.currency ?? usualCurrency(plans))
  const put = (typed: string, code: string) => {
    setAmount(typed)
    setCurrency(code)
    const value = typed.trim() ? Number(typed) : NaN
    props.onChange({ price: value >= 0 ? { amount: value, currency: code } : null, planId: '' })
  }
  const codes = [...new Set([...CURRENCIES, ...plans.map((p) => p.price.currency), currency])]
  return (
    <div className="nx-idea-wide">
      <div className="nx-idea-price">
        <div>
          <label className="nx-label" htmlFor="ideaPrice">
            Price <Mark is={props.mark} />
          </label>
          <input
            id="ideaPrice"
            className="nx-input"
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            placeholder="0 for free"
            value={amount}
            onChange={(e) => put(e.target.value, currency)}
          />
        </div>
        <select className="nx-select" aria-label="Currency" value={currency} onChange={(e) => put(amount, e.target.value)}>
          {codes.map((code) => (
            <option key={code}>{code}</option>
          ))}
        </select>
        <select className="nx-select" aria-label="What the price is for" value={idea.priceFor} onChange={(e) => props.onChange({ priceFor: e.target.value as PriceFor })}>
          {(Object.keys(PRICE_FOR) as PriceFor[]).map((key) => (
            <option key={key} value={key}>
              {PRICE_FOR[key]}
            </option>
          ))}
        </select>
      </div>
      {plans.length && !idea.price ? (
        <div className="nx-idea-pick" role="group" aria-label="Or use a price you have">
          <span className="nx-panel-muted">Or use one you have:</span>
          {plans.slice(0, 5).map((plan) => (
            <button
              key={plan.id}
              type="button"
              aria-pressed={idea.planId === plan.id}
              className={`nx-chip${idea.planId === plan.id ? ' nx-chip-active' : ''}`}
              onClick={() => {
                setAmount('')
                props.onChange({ price: null, planId: idea.planId === plan.id ? '' : plan.id })
              }}
            >
              {plan.name} · {formatPlanPrice(plan.price)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
