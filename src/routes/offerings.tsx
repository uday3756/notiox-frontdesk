import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useRef, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { FeatureGate } from '~/components/FeatureGate'
import { OfferingCreatePanel } from '~/components/offerings/create-panel'
import { PlansPanel } from '~/components/offerings/plans-panel'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { audienceLabels } from '~/lib/audience'
import { formatPlanPrice } from '~/lib/offering-format'
import { getAccessToken } from '~/lib/session'
import type { OwnerOffering } from '~/lib/types'
import {
  deleteOffering,
  deleteSection,
  deleteSession,
  linkPlanToOffering,
  listOfferings,
  unlinkPlanFromOffering,
  upsertSection,
  upsertSession,
} from '~/server/catalog'

export const Route = createFileRoute('/offerings')({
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
  const [sectionTitle, setSectionTitle] = useState('')
  const [sessionTitle, setSessionTitle] = useState('')
  const [sessionStart, setSessionStart] = useState('')
  const [sessionEnd, setSessionEnd] = useState('')
  const [sessionLocation, setSessionLocation] = useState('')
  const [activeOffering, setActiveOffering] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const people = audienceLabels(undefined)

  function openPanel(target: 'new' | OwnerOffering) {
    setPanel(target === 'new' ? 'new' : target.id)
    setPanelKey((k) => k + 1)
    setMsg(null)
  }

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
  const current = offerings.find((o) => o.id === activeOffering) || offerings[0] || null
  const currentId = current?.id || null
  const currentSections = sections.filter((s) => s.offering_id === currentId)
  const currentSessions = sessions.filter((s) => s.offering_id === currentId)
  const currentPlans = current ? plansFor(current.id) : []
  const unattachedPlans = plans.filter((p) => !currentPlans.some((c) => c.id === p.id))
  const editing = panel && panel !== 'new' ? offerings.find((o) => o.id === panel) || null : null

  return (
    <AppShell peopleLabel={people.titlePlural}>
      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">Offerings</h1>
          <p>
            Classes, programs, meetings, and sessions. Each offering has a share link you can attach
            in Email.
          </p>
        </div>
        <div className="nx-page-actions">
          <Link to="/calendar" className="nx-btn nx-btn-ghost">
            Calendar
          </Link>
          <Link to="/email/studio" className="nx-btn nx-btn-ghost">
            Attach in mail
          </Link>
          <button type="button" className="nx-btn nx-btn-primary" onClick={() => openPanel('new')}>
            New offering
          </button>
        </div>
      </header>
      {msg && <p className="nx-panel-muted">{msg}</p>}

      <div className="nx-split">
        <div style={{ display: 'grid', gap: '1rem', alignContent: 'start' }}>
          {panel && (
            <OfferingCreatePanel
              key={panelKey}
              editing={editing}
              editingPlanIds={editing ? plansFor(editing.id).map((p) => p.id) : []}
              plans={plans}
              onClose={() => setPanel(null)}
              onPlansChanged={state.reload}
              onSaved={async (offeringId, url) => {
                setPanel(null)
                setActiveOffering(offeringId)
                setMsg(`Saved. Share link: ${url}`)
                await state.reload()
              }}
            />
          )}
          {!panel && (
            <PlansPanel
              plans={plans}
              links={planLinks}
              offerings={offerings}
              onChanged={state.reload}
              onMessage={setMsg}
            />
          )}
        </div>

        <div className="nx-panel nx-animate-in-delay" style={{ alignSelf: 'start' }}>
          <h2 className="nx-panel-title">Your offerings</h2>
          {offerings.length === 0 ? (
            <p className="nx-panel-muted">
              None yet. Use <strong>New offering</strong> to create a class or meeting.
            </p>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '0.75rem' }}>
              {offerings.map((o) => {
                const attached = plansFor(o.id)
                return (
                  <li key={o.id} style={{ display: 'flex', gap: '0.65rem', alignItems: 'flex-start' }}>
                    {o.image_url ? (
                      <img
                        src={o.image_url}
                        alt=""
                        style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: '0.35rem', flex: 'none' }}
                      />
                    ) : (
                      <span
                        aria-hidden
                        style={{ width: 48, height: 48, borderRadius: '0.35rem', background: '#eef2f6', flex: 'none' }}
                      />
                    )}
                    <div style={{ display: 'grid', gap: '0.3rem', minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        <button
                          type="button"
                          className="nx-btn nx-btn-ghost"
                          aria-pressed={o.id === currentId}
                          onClick={() => setActiveOffering(o.id)}
                        >
                          {o.title}
                        </button>
                        {o.offering_code && (
                          <span className="nx-badge" style={{ textTransform: 'none' }}>
                            {o.offering_code}
                          </span>
                        )}
                        <span className="nx-badge">{o.kind}</span>
                        <span className="nx-badge">{o.mode === 'online' ? 'Online' : 'Onsite'}</span>
                        {o.is_one_to_one && <span className="nx-badge nx-badge-active">1:1</span>}
                        <span className="nx-badge">
                          {attached.length} plan{attached.length === 1 ? '' : 's'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <button type="button" className="nx-btn nx-btn-ghost" onClick={() => openPanel(o)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="nx-btn nx-btn-ghost"
                          disabled={busy}
                          onClick={() => {
                            if (!confirm(`Remove “${o.title}”? Its plans stay in your Plans list.`)) return
                            void runDetail(async () => {
                              const accessToken = (await getAccessToken()) || undefined
                              await deleteOffering({ data: { accessToken, id: o.id } })
                              if (activeOffering === o.id) setActiveOffering(null)
                              if (panel === o.id) setPanel(null)
                            }, 'Delete failed')
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>

      {current && (
        <section className="nx-panel nx-animate-in" style={{ marginTop: '1rem' }}>
          <h2 className="nx-panel-title">{current.title}</h2>
          <p className="nx-panel-muted">
            {current.mode === 'online' ? (
              <>Online{current.online_url ? ` · ${current.online_url}` : ''}</>
            ) : (
              <>Onsite{current.place ? ` · ${current.place}` : ''}</>
            )}
            {current.is_one_to_one ? ' · 1:1' : ''}
          </p>
          <p className="nx-panel-muted">
            Share link:{' '}
            <a href={linkMap.get(current.id)} style={{ color: 'var(--nx-accent-deep)' }}>
              {linkMap.get(current.id)}
            </a>
          </p>
          <div className="nx-form-grid" style={{ marginBottom: '1rem' }}>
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
                          await unlinkPlanFromOffering({
                            data: { accessToken, offeringId: current.id, planId: p.id },
                          })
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
          </div>
          <div className="nx-split">
            <form
              className="nx-form-grid"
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
                    onClick={async () => {
                      const accessToken = (await getAccessToken()) || undefined
                      await deleteSection({ data: { accessToken, id: s.id } })
                      await state.reload()
                    }}
                  >
                    Remove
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

            <form
              className="nx-form-grid"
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
              <h3 style={{ margin: 0 }}>Sessions / meetings</h3>
              {currentSessions.map((s) => (
                <div key={s.id} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span>
                    {s.title} · {new Date(s.starts_at).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    className="nx-btn nx-btn-ghost"
                    onClick={async () => {
                      const accessToken = (await getAccessToken()) || undefined
                      await deleteSession({ data: { accessToken, id: s.id } })
                      await state.reload()
                    }}
                  >
                    Remove
                  </button>
                </div>
              ))}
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
          </div>
        </section>
      )}
    </AppShell>
  )
}
