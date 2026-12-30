import type { OwnerPlanPrice, OfferingVisibility } from '~/lib/types'

/** Photos besides the cover. */
export const MAX_GALLERY = 5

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

export const VISIBILITIES: OfferingVisibility[] = ['draft', 'private', 'public']

export const VISIBILITY: Record<OfferingVisibility, { label: string; hint: string }> = {
  draft: { label: 'Draft', hint: 'Only you can see it. Its link does not open.' },
  private: { label: 'Private', hint: 'Only people with the link can see it. It is not on your website.' },
  public: { label: 'Public', hint: 'Anyone can see it, and it can be on your website.' },
}

type Seen = { visibility?: OfferingVisibility }

/** Can visitors open its link and ask for a place? */
export const isShared = (o: Seen) => o.visibility !== 'draft'

/** Does it belong on the website? */
export const isPublic = (o: Seen) => (o.visibility ?? 'public') === 'public'

/** What a change of visibility did, and what is left for the owner to do. */
export function visibilityNote(title: string, before: OfferingVisibility, now: OfferingVisibility, hasWebsite: boolean) {
  const said = {
    draft: `“${title}” is a draft. Only you can see it, and its link does not open.`,
    private: `“${title}” is private. Only people with the link can see it.`,
    public: `“${title}” is public. Anyone can see it at its link.`,
  }[now]
  if (!hasWebsite || (before === 'public') === (now === 'public')) return said
  return `${said} ${now === 'public' ? 'To show it on your website, publish from Website.' : 'If it is on your live website, publish from Website to take it off there.'}`
}
