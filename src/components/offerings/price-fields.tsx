import { useState, type ReactNode } from 'react'
import { formatPlanPrice } from '~/lib/offering-format'
import { usualCurrency, type OfferingIdea, type PriceFor } from '~/lib/offering-idea'
import type { OwnerPlan } from '~/lib/types'

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'CAD', 'SGD']
const PRICE_FOR: Record<PriceFor, string> = { whole: 'for all of it', session: 'per session', month: 'per month' }

type Priced = Pick<OfferingIdea, 'price' | 'planId' | 'priceFor'>

/** A new price, or one the owner has already. */
export function PriceFields(props: { idea: Priced; plans: OwnerPlan[]; mark?: ReactNode; onChange: (change: Partial<Priced>) => void }) {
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
            Price {props.mark}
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
