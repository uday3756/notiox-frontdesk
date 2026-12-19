import { useState } from 'react'
import { PlanFields } from '~/components/offerings/create-panel'
import { formatPlanPrice } from '~/lib/offering-format'
import { getAccessToken } from '~/lib/session'
import type { OwnerOffering, OwnerOfferingPlanLink, OwnerPlan } from '~/lib/types'
import { deletePlan, linkPlanToOffering, unlinkPlanFromOffering, upsertPlan } from '~/server/catalog'

export function PlansPanel(props: {
  plans: OwnerPlan[]
  links: OwnerOfferingPlanLink[]
  offerings: OwnerOffering[]
  onChanged: () => Promise<void>
  onMessage: (msg: string) => void
}) {
  const [editId, setEditId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState('INR')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await props.onChanged()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback)
      return false
    } finally {
      setBusy(false)
    }
  }

  function reset() {
    setEditId(null)
    setName('')
    setAmount('')
    setCurrency('INR')
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const value = Number(amount)
    if (!name.trim() || amount.trim() === '' || !Number.isFinite(value) || value < 0) {
      setError('A plan needs a name and a price of 0 or more.')
      return
    }
    if (!/^[A-Za-z]{3}$/.test(currency.trim())) {
      setError('Currency must be a 3-letter code such as INR.')
      return
    }
    const ok = await run(async () => {
      const accessToken = (await getAccessToken()) || undefined
      await upsertPlan({
        data: { accessToken, id: editId || undefined, name, price: { amount: value, currency } },
      })
    }, 'Could not save the plan')
    if (ok) reset()
  }

  return (
    <section className="nx-panel nx-form-grid nx-animate-in-delay" aria-label="Plans">
      <h2 className="nx-panel-title" style={{ margin: 0 }}>
        Plans
      </h2>
      <p className="nx-panel-muted" style={{ margin: 0 }}>
        Create a plan once and attach it to any offering. Editing a plan changes it everywhere it is
        attached.
      </p>

      {props.plans.length === 0 ? (
        <p className="nx-panel-muted" style={{ margin: 0 }}>
          No plans yet.
        </p>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '0.75rem' }}>
          {props.plans.map((plan) => {
            const attachedIds = new Set(
              props.links.filter((l) => l.plan_id === plan.id).map((l) => l.offering_id),
            )
            const attached = props.offerings.filter((o) => attachedIds.has(o.id))
            const available = props.offerings.filter((o) => !attachedIds.has(o.id))
            return (
              <li key={plan.id} style={{ display: 'grid', gap: '0.35rem' }}>
                <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong>{plan.name}</strong>
                  <span className="nx-badge">{formatPlanPrice(plan.price)}</span>
                  <button
                    type="button"
                    className="nx-btn nx-btn-ghost"
                    onClick={() => {
                      setEditId(plan.id)
                      setName(plan.name)
                      setAmount(String(plan.price.amount))
                      setCurrency(plan.price.currency)
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="nx-btn nx-btn-ghost"
                    disabled={busy}
                    onClick={() => {
                      const note = attached.length
                        ? ` It will be detached from ${attached.length} offering(s); the offerings stay.`
                        : ''
                      if (!confirm(`Remove plan “${plan.name}”?${note}`)) return
                      void run(async () => {
                        const accessToken = (await getAccessToken()) || undefined
                        await deletePlan({ data: { accessToken, id: plan.id } })
                        if (editId === plan.id) reset()
                      }, 'Could not remove the plan')
                    }}
                  >
                    Remove
                  </button>
                </div>
                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="nx-panel-muted" style={{ margin: 0 }}>
                    {attached.length ? 'On:' : 'Not attached to any offering.'}
                  </span>
                  {attached.map((o) => (
                    <span key={o.id} className="nx-badge nx-badge-active" style={{ gap: '0.3rem' }}>
                      {o.title}
                      <button
                        type="button"
                        aria-label={`Detach ${plan.name} from ${o.title}`}
                        disabled={busy}
                        style={{ border: 0, background: 'none', cursor: 'pointer', color: 'inherit', padding: 0 }}
                        onClick={() =>
                          void run(async () => {
                            const accessToken = (await getAccessToken()) || undefined
                            await unlinkPlanFromOffering({
                              data: { accessToken, offeringId: o.id, planId: plan.id },
                            })
                          }, 'Could not detach the plan')
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                {available.length > 0 && (
                  <select
                    className="nx-select"
                    aria-label={`Attach ${plan.name} to an offering`}
                    value=""
                    disabled={busy}
                    onChange={(e) => {
                      const offeringId = e.target.value
                      if (!offeringId) return
                      void run(async () => {
                        const accessToken = (await getAccessToken()) || undefined
                        await linkPlanToOffering({ data: { accessToken, offeringId, planId: plan.id } })
                        props.onMessage(`Attached “${plan.name}”.`)
                      }, 'Could not attach the plan')
                    }}
                  >
                    <option value="">Attach to offering…</option>
                    {available.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title}
                      </option>
                    ))}
                  </select>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <form className="nx-form-grid" onSubmit={save}>
        <h3 style={{ margin: 0, fontSize: '0.95rem' }}>{editId ? 'Edit plan' : 'New plan'}</h3>
        <PlanFields
          idPrefix="planPanel"
          name={name}
          amount={amount}
          currency={currency}
          onName={setName}
          onAmount={setAmount}
          onCurrency={setCurrency}
        >
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button className="nx-btn nx-btn-primary" type="submit" disabled={busy}>
              {editId ? 'Update plan' : 'Add plan'}
            </button>
            {editId && (
              <button type="button" className="nx-btn nx-btn-ghost" onClick={reset}>
                Cancel
              </button>
            )}
          </div>
        </PlanFields>
        {error && <div className="nx-callout">{error}</div>}
      </form>
    </section>
  )
}
