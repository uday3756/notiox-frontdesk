import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { useBin } from '~/components/BinProvider'
import { FeatureGate } from '~/components/FeatureGate'
import { MoreToggle } from '~/components/MoreToggle'
import { ideaToForm, KIND_LABELS, OfferingCreatePanel, TERM_LABELS } from '~/components/offerings/create-panel'
import { OfferingFromWords } from '~/components/offerings/from-words'
import { WhoCanSee } from '~/components/offerings/who-can-see'
import { RowMenu } from '~/components/RowMenu'
import { PlansPanel } from '~/components/offerings/plans-panel'
import type { OfferingQuickAction } from '~/components/CreateMenu'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { audienceLabels } from '~/lib/audience'
import { clearOfferingDraft, hasOfferingDraft, ideaDraftKey, offeringDraftKey, saveOfferingDraft } from '~/lib/offering-draft'
import { formatPlanPrice, VISIBILITY, visibilityNote } from '~/lib/offering-format'
import { getAccessToken } from '~/lib/session'
import type { OwnerOffering, OwnerPlan } from '~/lib/types'
import {
  deleteOffering,
  deletePlan,
  deleteSection,
  deleteSession,
  linkPlanToOffering,
  listOfferings,
  setOfferingVisibility,
  unlinkPlanFromOffering,
  upsertSection,
  upsertSession,
} from '~/server/catalog'

const QUICK_ACTIONS: OfferingQuickAction[] = ['create-offering', 'create-plan', 'plans']

export const Route = createFileRoute('/offerings')({
  validateSearch: (search: Record<string, unknown>): { do?: OfferingQuickAction; focus?: string } => ({
    ...(QUICK_ACTIONS.includes(search.do as OfferingQuickAction) ? { do: search.do as OfferingQuickAction } : {}),
    ...(typeof search.focus === 'string' && search.focus ? { focus: search.focus } : {}),
  }),
  component: () => (
    <FeatureGate feature="offerings">
      <OfferingsPage />
    </FeatureGate>
  ),
})

type OfferingsData = Awaited<ReturnType<typeof listOfferings>>

function OfferingsPage() {
  const fetch = useCallback(
    (accessToken: string | undefined) => listOfferings({ data: { accessToken } }),
    [],
  )
  const state = useOwnerQuery(fetch, { requireAuth: true })
  /** null = closed, 'new' = creating, otherwise the id being edited. */
  const [panel, setPanel] = useState<'new' | string | null>(null)
  const [panelKey, setPanelKey] = useState(0)
  /** Goes up each time the owner asks for a new offering, which brings the sentence box up fresh. */
  const [describe, setDescribe] = useState(0)
  const [sectionTitle, setSectionTitle] = useState('')
  const [sessionTitle, setSessionTitle] = useState('')
  const [sessionStart, setSessionStart] = useState('')
  const [sessionEnd, setSessionEnd] = useState('')
  const [sessionLocation, setSessionLocation] = useState('')
  const [activeOffering, setActiveOffering] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [plansOpen, setPlansOpen] = useState(false)
  const [planFocusKey, setPlanFocusKey] = useState(0)
  const [detailMore, setDetailMore] = useState(false)
  const [detailTool, setDetailTool] = useState<'plans' | 'sections' | 'session'>('plans')
  const detailRef = useRef<HTMLElement>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const bin = useBin()
  const { do: quickAction, focus } = Route.useSearch()
  const navigate = useNavigate()

  const people = audienceLabels(undefined)
  const features = useFrontdeskFeatures()
  const userId = features.status === 'ready' ? features.session.userId : ''
  const hasWebsite = features.status === 'ready' && features.features.storefront
  const draftKeyFor = (offeringId: string | null) => offeringDraftKey(userId, offeringId)

  function openPanel(target: 'new' | OwnerOffering) {
    setPanel(target === 'new' ? 'new' : target.id)
    setPanelKey((k) => k + 1)
    setPlansOpen(false)
    setDetailMore(false)
    setMsg(null)
    window.requestAnimationFrame(() => topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  function manage(offeringId: string) {
    setActiveOffering(offeringId)
    setDetailMore(false)
    window.requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  function describeNew() {
    setPanel(null)
    setPlansOpen(false)
    setMsg(null)
    setDescribe((n) => n + 1)
    window.requestAnimationFrame(() => topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  function openPlans(focusNew: boolean) {
    setPlansOpen(true)
    if (focusNew) setPlanFocusKey((k) => k + 1)
  }

  useEffect(() => {
    const reload = () => {
      void state.reload()
    }
    window.addEventListener('nx-offerings-changed', reload)
    return () => window.removeEventListener('nx-offerings-changed', reload)
  }, [state.reload])

  useEffect(() => {
    if (!focus) return
    setPanel(null)
    setActiveOffering(focus)
    setDetailMore(false)
  }, [focus])

  useEffect(() => {
    if (!quickAction) return
    if (quickAction === 'create-offering') describeNew()
    else openPlans(quickAction === 'create-plan')
    void navigate({ to: '/offerings', search: {}, replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction])

  useEffect(() => {
    if (!planFocusKey) return
    const t = window.setTimeout(() => {
      const input = document.getElementById('planPanelName') as HTMLInputElement | null
      input?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      input?.focus({ preventScroll: true })
    }, 60)
    return () => window.clearTimeout(t)
  }, [planFocusKey])

  useEffect(() => {
    if (!plansOpen && !detailMore) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (plansOpen) setPlansOpen(false)
      else setDetailMore(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [plansOpen, detailMore])

  async function runDetail(action: () => Promise<unknown>, fallback: string) {
    setBusy(true)
    try {
      await action()
      await state.reload()
    } catch (err) {
      setMsg(err instanceof Error ? err.message : fallback)
    } finally {
      setBusy(false)
    }
  }

  /** Deletes at once and offers Undo, so there is nothing to confirm. */
  const remove = (action: (accessToken: string | undefined) => Promise<{ binId: string | null; note: string }>) =>
    runDetail(async () => {
      const { binId, note } = await action((await getAccessToken()) || undefined)
      setMsg(null)
      bin.offerUndo(note, binId ? async () => (await bin.bringBack(binId)).note : undefined)
    }, 'Could not delete it')

  const lastData = useRef<OfferingsData | null>(null)
  if (state.status === 'ready') lastData.current = state.data
  // Keep the page (and an open create panel) mounted while a save reloads the catalog.
  const data = state.status === 'ready' ? state.data : lastData.current

  if (!data && state.status === 'loading') {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>Loading offerings…</p>
      </AppShell>
    )
  }
  if (state.status === 'error' || !data) {
    return (
      <AppShell>
        <div className="nx-callout">{state.status === 'error' ? state.message : 'Failed to load'}</div>
      </AppShell>
    )
  }

  const { offerings, sections, sessions, links, plans, planLinks } = data
  const linkMap = new Map(links.map((l) => [l.offeringId, l.url]))
  const planById = new Map(plans.map((p) => [p.id, p]))
  const plansFor = (offeringId: string) =>
    planLinks
      .filter((l) => l.offering_id === offeringId)
      .map((l) => planById.get(l.plan_id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
  const current = offerings.find((o) => o.id === activeOffering) || null
  const currentId = current?.id || null
  const currentSections = sections.filter((s) => s.offering_id === currentId)
  const currentSessions = sessions.filter((s) => s.offering_id === currentId)
  const currentPlans = current ? plansFor(current.id) : []
  const unattachedPlans = plans.filter((p) => !currentPlans.some((c) => c.id === p.id))
  const editing = panel && panel !== 'new' ? offerings.find((o) => o.id === panel) || null : null

  const offerRelink = (said: string, link: { offeringId: string; planId: string }) =>
    bin.offerUndo(said, async () => {
      const accessToken = (await getAccessToken()) || undefined
      await linkPlanToOffering({ data: { accessToken, ...link } })
      window.dispatchEvent(new Event('nx-offerings-changed'))
      return 'It is back.'
    }, false)

  const plansPanel = (
    <PlansPanel
      plans={plans}
      links={planLinks}
      offerings={offerings}
      onChanged={state.reload}
      onMessage={setMsg}
      onDetached={offerRelink}
      onDelete={(id) => remove((accessToken) => deletePlan({ data: { accessToken, id } }))}
    />
  )

  return (
    <AppShell peopleLabel={people.titlePlural}>
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Offerings</h1>
          <p>Describe a new one in a sentence, or pick one to change.</p>
        </div>
        <div className="nx-page-actions">
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            aria-pressed={plansOpen}
            onClick={() => setPlansOpen((v) => !v)}
          >
            Plans <span className="nx-off-count">{plans.length}</span>
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            aria-expanded={bin.open}
            onClick={() => {
              setPlansOpen(false)
              bin.setOpen(!bin.open)
            }}
          >
            Bin
          </button>
        </div>
      </header>
      {msg && <p className="nx-panel-muted">{msg}</p>}

      <div ref={topRef} className="nx-off-top">
        {panel && (
          <div className="nx-off-create">
            <OfferingCreatePanel
              key={panelKey}
              editing={editing}
              editingPlanIds={editing ? plansFor(editing.id).map((p) => p.id) : []}
              plans={plans}
              draftKey={draftKeyFor(editing?.id ?? null)}
              onClose={(kept) => {
                setPanel(null)
                if (kept) {
                  setMsg(
                    editing
                      ? `Your changes to “${editing.title}” are kept. Tap Edit to carry on.`
                      : 'What you typed is kept. Tap “Fill it in myself” to carry on.',
                  )
                }
              }}
              onStartOver={() => {
                clearOfferingDraft(draftKeyFor(editing?.id ?? null))
                setPanelKey((k) => k + 1)
              }}
              onPlansChanged={state.reload}
              onSaved={async (offering, url) => {
                setPanel(null)
                setActiveOffering(offering.id)
                setDetailMore(false)
                setMsg(
                  offering.visibility === 'draft'
                    ? `“${offering.title}” is saved as a draft. Choose who can see it below.`
                    : `Saved. Share link: ${url}`,
                )
                await state.reload()
              }}
            />
          </div>
        )}
        {!panel && (
          <OfferingFromWords
            key={`${userId}:${describe}`}
            draftKey={ideaDraftKey(userId)}
            plans={plans}
            hasWebsite={hasWebsite}
            googleConnected={data.google.connected}
            arrived={describe > 0}
            onByHand={() => openPanel('new')}
            onAllDetails={(idea) => {
              const key = draftKeyFor(null)
              if (hasOfferingDraft(key) && !confirm('You have an unfinished offering in the form. Replace it with this one?')) return
              saveOfferingDraft(key, '', ideaToForm(idea))
              clearOfferingDraft(ideaDraftKey(userId))
              openPanel('new')
            }}
            onSaved={state.reload}
            onOpen={manage}
          />
        )}
      </div>

      {!panel && (
      <section className="nx-off-section nx-animate-in-delay" aria-label="Your offerings">
        <div className="nx-off-section-head">
          <h2 className="nx-panel-title" style={{ margin: 0 }}>
            Your offerings
          </h2>
          <span className="nx-panel-muted" style={{ margin: 0 }}>
            {offerings.length} offering{offerings.length === 1 ? '' : 's'} · {plans.length} plan
            {plans.length === 1 ? '' : 's'}
          </span>
        </div>
        <ul className="nx-off-grid">
          {offerings.map((o) => (
            <OfferingCard
              key={o.id}
              offering={o}
              plans={plansFor(o.id)}
              selected={o.id === currentId}
              busy={busy}
              onManage={() => manage(o.id)}
              onEdit={() => openPanel(o)}
              onRemove={() => {
                void remove((accessToken) => deleteOffering({ data: { accessToken, id: o.id } }))
              }}
            />
          ))}
          <li>
            <button type="button" className="nx-off-card nx-off-card-add" onClick={describeNew}>
              <span aria-hidden>+</span>
              <strong>New offering</strong>
              <small>Say it in one sentence. I fill in the rest.</small>
            </button>
          </li>
        </ul>
      </section>
      )}

      {plansOpen && (
        <aside className="nx-off-drawer" aria-label="Plans drawer">
          <div className="nx-off-drawer-head">
            <strong>Plans</strong>
            <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setPlansOpen(false)}>
              Close
            </button>
          </div>
          {plansPanel}
        </aside>
      )}

      {!panel && current && (
        <section ref={detailRef} className="nx-panel nx-animate-in nx-off-detail" aria-label="Offering details">
          <div className="nx-off-detail-head">
            <div>
              <h2 className="nx-panel-title">{current.title}</h2>
              <p className="nx-panel-muted">
                {current.mode === 'online' ? (
                  <>Online · {current.online_url || 'no link yet, add it with Edit'}</>
                ) : (
                  <>Onsite{current.place ? ` · ${current.place}` : ''}</>
                )}
                {current.is_one_to_one ? ' · 1:1' : ''}
              </p>
            </div>
            <div className="nx-page-actions">
              <button
                type="button"
                className="nx-btn nx-btn-primary"
                onClick={() => {
                  setDetailMore(true)
                  setDetailTool('session')
                }}
              >
                {currentSessions.length === 0 ? 'Add a session' : 'Add another session'}
              </button>
              <MoreToggle
                open={detailMore}
                controls="offering-more"
                onToggle={() => setDetailMore((v) => !v)}
              />
            </div>
          </div>

          <WhoCanSee
            offering={current}
            url={linkMap.get(current.id)}
            busy={busy}
            onChange={(visibility) =>
              void runDetail(async () => {
                const accessToken = (await getAccessToken()) || undefined
                const { before } = await setOfferingVisibility({ data: { accessToken, id: current.id, visibility } })
                setMsg(visibilityNote(current.title, before, visibility, hasWebsite))
              }, 'Could not change who can see it')
            }
          />

          <div className="nx-off-session-list">
            <h3 style={{ margin: 0 }}>Sessions</h3>
            {currentSessions.length === 0 ? (
              <p className="nx-panel-muted" style={{ margin: 0 }}>
                No sessions yet. Add the first one so clients know when it runs.
              </p>
            ) : (
              currentSessions.map((s) => (
                <div key={s.id} className="nx-off-session-row">
                  <span>
                    {s.title} · {new Date(s.starts_at).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    className="nx-btn nx-btn-ghost"
                    disabled={busy}
                    aria-label={`Delete session ${s.title}`}
                    onClick={() => {
                      void remove((accessToken) => deleteSession({ data: { accessToken, id: s.id } }))
                    }}
                  >
                    Delete
                  </button>
                </div>
              ))
            )}
          </div>

          <div id="offering-more" hidden={!detailMore} className="nx-more-panel">
            <div className="nx-more-carousel" role="tablist" aria-label="Offering tools">
              {(
                [
                  ['plans', 'Plans'],
                  ['sections', 'Sections'],
                  ['session', 'Add session'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={detailTool === id}
                  className={`nx-chip${detailTool === id ? ' nx-chip-active' : ''}`}
                  onClick={() => setDetailTool(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {detailTool === 'plans' && (
              <div className="nx-form-grid" role="tabpanel" aria-label="Plans">
                <h3 style={{ margin: 0 }}>Plans</h3>
                {currentPlans.length === 0 ? (
                  <p className="nx-panel-muted" style={{ margin: 0 }}>
                    No plans attached.
                  </p>
                ) : (
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    {currentPlans.map((p) => (
                      <span key={p.id} className="nx-badge nx-badge-active" style={{ gap: '0.3rem' }}>
                        {p.name} · {formatPlanPrice(p.price)}
                        <button
                          type="button"
                          aria-label={`Detach ${p.name}`}
                          disabled={busy}
                          style={{ border: 0, background: 'none', cursor: 'pointer', color: 'inherit', padding: 0 }}
                          onClick={() =>
                            void runDetail(async () => {
                              const accessToken = (await getAccessToken()) || undefined
                              const link = { offeringId: current.id, planId: p.id }
                              await unlinkPlanFromOffering({ data: { accessToken, ...link } })
                              offerRelink(`“${p.name}” is off “${current.title}”.`, link)
                            }, 'Could not detach the plan')
                          }
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {unattachedPlans.length > 0 && (
                  <select
                    className="nx-select"
                    aria-label="Attach a plan"
                    value=""
                    disabled={busy}
                    style={{ maxWidth: 320 }}
                    onChange={(e) => {
                      const planId = e.target.value
                      if (!planId) return
                      void runDetail(async () => {
                        const accessToken = (await getAccessToken()) || undefined
                        await linkPlanToOffering({ data: { accessToken, offeringId: current.id, planId } })
                      }, 'Could not attach the plan')
                    }}
                  >
                    <option value="">Attach a plan…</option>
                    {unattachedPlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {formatPlanPrice(p.price)}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" className="nx-btn nx-btn-ghost" onClick={() => openPlans(false)}>
                  Open all plans
                </button>
              </div>
            )}

            {detailTool === 'sections' && (
              <form
                className="nx-form-grid"
                role="tabpanel"
                aria-label="Sections"
                onSubmit={async (e) => {
                  e.preventDefault()
                  setBusy(true)
                  try {
                    const accessToken = (await getAccessToken()) || undefined
                    await upsertSection({
                      data: {
                        accessToken,
                        offeringId: current.id,
                        title: sectionTitle,
                      },
                    })
                    setSectionTitle('')
                    await state.reload()
                  } catch (err) {
                    setMsg(err instanceof Error ? err.message : 'Section failed')
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                <h3 style={{ margin: 0 }}>Sections</h3>
                {currentSections.map((s) => (
                  <div key={s.id} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <span>{s.title}</span>
                    <button
                      type="button"
                      className="nx-btn nx-btn-ghost"
                      disabled={busy}
                      aria-label={`Delete section ${s.title}`}
                      onClick={() => {
                        if (activeSection === s.id) setActiveSection('')
                        void remove((accessToken) => deleteSection({ data: { accessToken, id: s.id } }))
                      }}
                    >
                      Delete
                    </button>
                  </div>
                ))}
                <input
                  className="nx-input"
                  placeholder="New section"
                  value={sectionTitle}
                  onChange={(e) => setSectionTitle(e.target.value)}
                />
                <button className="nx-btn nx-btn-ghost" type="submit" disabled={busy || !sectionTitle.trim()}>
                  Add section
                </button>
              </form>
            )}

            {detailTool === 'session' && (
              <form
                className="nx-form-grid"
                role="tabpanel"
                aria-label="Add session"
                onSubmit={async (e) => {
                  e.preventDefault()
                  setBusy(true)
                  try {
                    const accessToken = (await getAccessToken()) || undefined
                    const result = await upsertSession({
                      data: {
                        accessToken,
                        offeringId: current.id,
                        sectionId: activeSection || undefined,
                        title: sessionTitle,
                        startsAt: new Date(sessionStart).toISOString(),
                        endsAt: sessionEnd ? new Date(sessionEnd).toISOString() : undefined,
                        location: sessionLocation || undefined,
                        syncGoogle: true,
                      },
                    })
                    setSessionTitle('')
                    setMsg(`Session saved. Link: ${result.url}`)
                    await state.reload()
                  } catch (err) {
                    setMsg(err instanceof Error ? err.message : 'Session failed')
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                <h3 style={{ margin: 0 }}>Add a session</h3>
                <input
                  className="nx-input"
                  placeholder="Session title"
                  value={sessionTitle}
                  onChange={(e) => setSessionTitle(e.target.value)}
                  required
                />
                <select
                  className="nx-select"
                  value={activeSection}
                  onChange={(e) => setActiveSection(e.target.value)}
                >
                  <option value="">No section</option>
                  {currentSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
                <input
                  className="nx-input"
                  type="datetime-local"
                  value={sessionStart}
                  onChange={(e) => setSessionStart(e.target.value)}
                  required
                />
                <input
                  className="nx-input"
                  type="datetime-local"
                  value={sessionEnd}
                  onChange={(e) => setSessionEnd(e.target.value)}
                />
                <input
                  className="nx-input"
                  placeholder="Location or room"
                  value={sessionLocation}
                  onChange={(e) => setSessionLocation(e.target.value)}
                />
                <button className="nx-btn nx-btn-primary" type="submit" disabled={busy || !sessionTitle.trim() || !sessionStart}>
                  Add session
                </button>
              </form>
            )}
          </div>
        </section>
      )}
    </AppShell>
  )
}

function OfferingCard(props: {
  offering: OwnerOffering
  plans: OwnerPlan[]
  selected: boolean
  busy: boolean
  onManage: () => void
  onEdit: () => void
  onRemove: () => void
}) {
  const o = props.offering
  const cheapest = props.plans.reduce<OwnerPlan | null>(
    (min, p) => (!min || p.price.amount < min.price.amount ? p : min),
    null,
  )
  const format = [o.is_one_to_one ? '1:1' : KIND_LABELS[o.kind], o.mode === 'online' ? 'Online' : 'In person']
  const where = o.mode === 'online' ? 'Online' : o.place || 'Onsite'
  return (
    <li className={`nx-off-card${props.selected ? ' nx-off-card-on' : ''}`}>
      <button type="button" className="nx-off-card-media" onClick={props.onManage} aria-label={`Manage ${o.title}`}>
        {o.image_url ? (
          <img src={o.image_url} alt="" loading="lazy" />
        ) : (
          <span className="nx-off-card-ph">{o.title}</span>
        )}
        {o.gallery_urls.length > 0 && <span className="nx-off-card-photos">+{o.gallery_urls.length} photos</span>}
      </button>
      <div className="nx-off-card-body">
        <div className="nx-off-card-tags">
          <span className="nx-off-tag">{format.join(' · ')}</span>
          <span className="nx-off-tag nx-off-seen" data-seen={o.visibility}>
            {VISIBILITY[o.visibility].label}
          </span>
          {o.offering_code && <span className="nx-off-code">{o.offering_code}</span>}
        </div>
        <h3>{o.title}</h3>
        {o.description && <p className="nx-off-card-desc">{o.description}</p>}
        <p className="nx-off-card-meta">
          {where}
          {o.term ? ` · ${TERM_LABELS[o.term]}` : ''}
        </p>
        <div className="nx-off-card-foot">
          <div>
            <strong>{cheapest ? `From ${formatPlanPrice(cheapest.price)}` : 'No plans yet'}</strong>
            <small>
              {props.plans.length} plan{props.plans.length === 1 ? '' : 's'}
            </small>
          </div>
          <div className="nx-off-card-actions">
            <button type="button" className="nx-off-link" onClick={props.onEdit}>
              Edit
            </button>
            <button type="button" className="nx-off-link" onClick={props.onManage}>
              Manage →
            </button>
          </div>
        </div>
      </div>
      <RowMenu
        label={`More for ${o.title}`}
        items={[
          { label: 'Edit', onPick: props.onEdit },
          { label: 'Manage', onPick: props.onManage },
          { label: 'Delete', danger: true, disabled: props.busy, onPick: props.onRemove },
        ]}
      />
    </li>
  )
}
