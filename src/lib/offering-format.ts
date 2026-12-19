import type { OwnerPlanPrice } from '~/lib/types'

export function formatPlanPrice(price: OwnerPlanPrice) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: price.currency,
      maximumFractionDigits: price.amount % 1 === 0 ? 0 : 2,
    }).format(price.amount)
  } catch {
    return `${price.amount} ${price.currency}`
  }
}

export function isHttpUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}
