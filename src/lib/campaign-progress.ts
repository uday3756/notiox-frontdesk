import type { CampaignCounts } from '~/server/campaign-run'

const people = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** How far a campaign got, in words. */
export function describeCounts(counts: CampaignCounts) {
  const toGo = counts.waiting + counts.sending
  return [
    `${counts.sent} of ${counts.total} sent`,
    toGo && `${toGo} to go`,
    counts.opted_out && `${counts.opted_out} opted out`,
    counts.refused && `${people(counts.refused, 'address', 'addresses')} refused`,
    counts.unsure && `${counts.unsure} may not have arrived`,
  ]
    .filter(Boolean)
    .join(', ')
}

/** Shows an exact time written as {2026-12-31T04:30:00Z} in the reader's own time zone. */
export function showTimes(text: string) {
  return text.replace(/\{(\d{4}-\d\d-\d\dT[^{}]+)\}/g, (all, iso: string) => {
    const at = new Date(iso)
    return Number.isNaN(at.getTime()) ? all : at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  })
}
