import type { OwnerOffering, OwnerTopic } from '~/lib/types'

type OfferingRef = Pick<OwnerOffering, 'id' | 'title'>

/**
 * Subjects created before offerings could be linked carry the offering only in their
 * title ("Pre-work for Adult ADHD Starter"), so an exact or "… for <title>" match counts.
 */
export function offeringIdForTopic(
  topic: Pick<OwnerTopic, 'id' | 'title'>,
  offerings: OfferingRef[],
  links: Record<string, string> | undefined,
): string | null {
  const linked = links?.[topic.id]
  if (linked && offerings.some((o) => o.id === linked)) return linked
  const title = topic.title.trim().toLowerCase()
  const match = offerings.find((o) => {
    const t = o.title.trim().toLowerCase()
    return t && (title === t || title.endsWith(` for ${t}`))
  })
  return match?.id ?? null
}

export function withTopicOfferings(
  topics: OwnerTopic[],
  offerings: OfferingRef[],
  links: Record<string, string> | undefined,
): OwnerTopic[] {
  return topics.map((t) => ({ ...t, offering_id: offeringIdForTopic(t, offerings, links) }))
}

/** A date input value (YYYY-MM-DD) as the end of that day in the owner's time zone. */
export function dueDateToIso(day: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y!, m! - 1, d!, 23, 59, 0).toISOString()
}

export function isoToDueDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function formatDueDate(iso: string | null | undefined): string {
  if (!iso) return 'No due date'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'No due date'
  return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}
