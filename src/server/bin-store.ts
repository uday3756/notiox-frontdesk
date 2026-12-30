import { BIN_DAYS, binTitle, isSitePart, partOnSite, partSections, removedSiteParts, siteSectionIds, type BinEntry, type BinItem } from '~/lib/bin'
import type { SetAsideOffering, SiteConfig } from '~/lib/site-config'
import type { OwnerOfferingPlanLink } from '~/lib/types'
import { mutateWorkspace, type WorkspaceBlob } from '~/server/fd-store'

/** The Bin is saved with the rest of the workspace, so it cannot grow without end. */
const MAX_ENTRIES = 200
const DAY = 86_400_000

type Entry<K extends BinItem['kind']> = BinEntry & { item: Extract<BinItem, { kind: K }> }

function entries<K extends BinItem['kind']>(blob: WorkspaceBlob, kind: K): Entry<K>[] {
  return (blob.bin || []).filter((e): e is Entry<K> => e.item.kind === kind)
}

/** What is in the Bin now: nothing past its time, and nothing whose offering is gone for good. */
export function currentBin(blob: WorkspaceBlob, now = Date.now()): BinEntry[] {
  const recent = (blob.bin || []).filter((e) => Date.parse(e.deleted_at) > now - BIN_DAYS * DAY).slice(0, MAX_ENTRIES)
  const offerings = new Set((blob.offerings || []).map((o) => o.id))
  for (const { item } of recent) if (item.kind === 'offering') offerings.add(item.offering.id)
  return recent.filter(({ item }) => {
    if (item.kind === 'section') return offerings.has(item.section.offering_id)
    if (item.kind === 'session') return offerings.has(item.session.offering_id)
    return true
  })
}

function put(blob: WorkspaceBlob, id: string, item: BinItem) {
  blob.bin = [{ id, deleted_at: new Date().toISOString(), item }, ...(blob.bin || [])]
  blob.bin = currentBin(blob)
}

/**
 * Takes an offering, plan, section or session out of the catalog and into the Bin. Safe to run twice.
 * Returns what went in, or null when it was not there.
 */
export function moveToBin(blob: WorkspaceBlob, kind: 'offering' | 'plan' | 'section' | 'session', id: string, binId: string): BinItem | null {
  const take = <T extends { id: string }>(list: T[]) => {
    const index = list.findIndex((x) => x.id === id)
    return index < 0 ? null : { row: list[index]!, index, rest: list.filter((x) => x.id !== id) }
  }
  const links = blob.offeringPlanLinks || []
  const sections = blob.offeringSections || []
  const sessions = blob.offeringSessions || []
  const nameOf = (offeringId: string) => (blob.offerings || []).find((o) => o.id === offeringId)?.title ?? 'Offering'
  let item: BinItem

  if (kind === 'offering') {
    const found = take(blob.offerings || [])
    if (!found) return null
    item = {
      kind,
      offering: found.row,
      index: found.index,
      sections: sections.filter((s) => s.offering_id === id),
      sessions: sessions.filter((s) => s.offering_id === id),
      links: links.filter((l) => l.offering_id === id),
    }
    blob.offerings = found.rest
    blob.offeringSections = sections.filter((s) => s.offering_id !== id)
    blob.offeringSessions = sessions.filter((s) => s.offering_id !== id)
    blob.offeringPlanLinks = links.filter((l) => l.offering_id !== id)
  } else if (kind === 'plan') {
    const found = take(blob.plans || [])
    if (!found) return null
    item = { kind, plan: found.row, index: found.index, links: links.filter((l) => l.plan_id === id) }
    blob.plans = found.rest
    blob.offeringPlanLinks = links.filter((l) => l.plan_id !== id)
  } else if (kind === 'section') {
    const found = take(sections)
    if (!found) return null
    item = {
      kind,
      section: found.row,
      index: found.index,
      from: nameOf(found.row.offering_id),
      sessionIds: sessions.filter((s) => s.section_id === id).map((s) => s.id),
    }
    blob.offeringSections = found.rest
    blob.offeringSessions = sessions.map((s) => (s.section_id === id ? { ...s, section_id: null } : s))
  } else {
    const found = take(sessions)
    if (!found) return null
    item = { kind, session: found.row, index: found.index, from: nameOf(found.row.offering_id) }
    blob.offeringSessions = found.rest
  }
  put(blob, binId, item)
  return item
}

function insert<T extends { id: string }>(list: T[] | undefined, index: number, rows: T[]): T[] {
  const next = [...(list || [])]
  const missing = rows.filter((r) => !next.some((x) => x.id === r.id))
  next.splice(Math.min(index, next.length), 0, ...missing)
  return next
}

/** Joins plans and offerings again. When the other end is still in the Bin, the link waits there with it. */
function relink(blob: WorkspaceBlob, links: OwnerOfferingPlanLink[]) {
  for (const link of links) {
    const same = (l: OwnerOfferingPlanLink) => l.offering_id === link.offering_id && l.plan_id === link.plan_id
    const offering = (blob.offerings || []).some((o) => o.id === link.offering_id)
    const plan = (blob.plans || []).some((p) => p.id === link.plan_id)
    if (offering && plan) {
      if (!(blob.offeringPlanLinks || []).some(same)) blob.offeringPlanLinks = [...(blob.offeringPlanLinks || []), link]
      continue
    }
    const waiting = offering
      ? entries(blob, 'plan').find((e) => e.item.plan.id === link.plan_id)
      : entries(blob, 'offering').find((e) => e.item.offering.id === link.offering_id)
    if (waiting && !waiting.item.links.some(same)) waiting.item.links = [...waiting.item.links, link]
  }
}

export type BroughtBack = { note: string; focus?: string }

/** Puts an offering, plan, section or session back as it was. Throws in plain words when it cannot. */
export function bringBack(blob: WorkspaceBlob, binId: string): BroughtBack {
  const entry = (blob.bin || []).find((e) => e.id === binId)
  if (!entry || isSitePart(entry.item)) throw new Error('That is not in the Bin any more.')
  const { item } = entry
  const title = binTitle(item)

  if (item.kind === 'section' || item.kind === 'session') {
    const offeringId = item.kind === 'section' ? item.section.offering_id : item.session.offering_id
    if (!(blob.offerings || []).some((o) => o.id === offeringId)) {
      throw new Error(`It belongs to “${item.from}”, which is in the Bin too. Bring that back first.`)
    }
  }
  blob.bin = (blob.bin || []).filter((e) => e.id !== binId)

  if (item.kind === 'offering') {
    const code = item.offering.offering_code?.toLowerCase()
    const taken = Boolean(code) && (blob.offerings || []).some((o) => o.id !== item.offering.id && o.offering_code?.toLowerCase() === code)
    blob.offerings = insert(blob.offerings, item.index, [taken ? { ...item.offering, offering_code: null } : item.offering])
    blob.offeringSections = insert(blob.offeringSections, Infinity, item.sections)
    blob.offeringSessions = insert(blob.offeringSessions, Infinity, item.sessions)
    relink(blob, item.links)
    const offSite = (blob.siteOfferings || []).some((s) => s.item.id === item.offering.id)
    return {
      note: [
        `“${title}” is back.`,
        taken ? `Another offering uses the code “${item.offering.offering_code}” now, so it came back without a code.` : '',
        offSite && (item.offering.visibility ?? 'public') === 'public' ? 'To show it on your website again, publish from Website.' : '',
      ]
        .filter(Boolean)
        .join(' '),
      focus: item.offering.id,
    }
  }
  if (item.kind === 'plan') {
    blob.plans = insert(blob.plans, item.index, [item.plan])
    relink(blob, item.links)
    return { note: `“${title}” is back.` }
  }
  if (item.kind === 'section') {
    const { section, sessionIds } = item
    blob.offeringSections = insert(blob.offeringSections, item.index, [section])
    const inside = new Set(sessionIds)
    blob.offeringSessions = (blob.offeringSessions || []).map((s) => (inside.has(s.id) && !s.section_id ? { ...s, section_id: section.id } : s))
    return { note: `“${title}” is back.`, focus: section.offering_id }
  }
  const { session } = item
  const home = session.section_id
  const homeIsBack = !home || (blob.offeringSections || []).some((s) => s.id === home)
  if (!homeIsBack) {
    const waiting = entries(blob, 'section').find((e) => e.item.section.id === home)
    if (waiting) waiting.item.sessionIds = [...waiting.item.sessionIds, session.id]
  }
  blob.offeringSessions = insert(blob.offeringSessions, item.index, [homeIsBack ? session : { ...session, section_id: null }])
  return { note: `“${title}” is back.`, focus: session.offering_id }
}

/** Deletes entries for good. */
export function emptyBin(blob: WorkspaceBlob, ids: string[]) {
  blob.bin = (blob.bin || []).filter((e) => !ids.includes(e.id))
  blob.bin = currentBin(blob)
  blob.siteOfferings = usefulAside(blob, blob.siteOfferings || [])
}

/** Website settings are only worth keeping for an offering that can still come back. */
function usefulAside(blob: WorkspaceBlob, aside: SetAsideOffering[]) {
  const ids = new Set([...(blob.offerings || []).map((o) => o.id), ...entries(blob, 'offering').map((e) => e.item.offering.id)])
  return aside.filter((s) => ids.has(s.item.id))
}

/**
 * Keeps what a new website draft leaves out, before it is written: deleted pages and sections go to
 * the Bin, and an offering that leaves the website keeps the price, badge and place it had there.
 */
export async function keepWhatLeavesSite(doctorId: string, before: SiteConfig, after: SiteConfig): Promise<string[]> {
  const parts = removedSiteParts(before, after).map((item) => ({ id: crypto.randomUUID(), item }))
  const stays = new Set(after.offerings.map((o) => o.id))
  const leaving: SetAsideOffering[] = before.offerings
    .filter((o) => !stays.has(o.id))
    .map((item) => ({
      item,
      sections: before.pages.flatMap((p) =>
        p.sections.filter((s) => s.type === 'offerings' && s.selection.mode === 'selected' && s.selection.ids.includes(item.id)).map((s) => s.id),
      ),
    }))
  if (!parts.length && !leaving.length) return []
  await mutateWorkspace(doctorId, (blob) => {
    // A draft that was not saved the first time is tried again, so the same part may be here already.
    const again = new Set(parts.flatMap(({ item }) => partSections(item).map((s) => s.id)))
    blob.bin = (blob.bin || []).filter((e) => !isSitePart(e.item) || !partSections(e.item).some((s) => again.has(s.id)))
    for (const { id, item } of [...parts].reverse()) put(blob, id, item)
    const left = new Set(leaving.map((s) => s.item.id))
    blob.siteOfferings = usefulAside(blob, [...(blob.siteOfferings || []).filter((s) => !left.has(s.item.id)), ...leaving])
    return { result: null, changed: true }
  })
  return parts.map((p) => p.id)
}

/** Once a draft is saved, what it holds is not deleted any more. A page that came back without a section leaves that one. */
export async function clearWhatIsOnSite(doctorId: string, site: SiteConfig) {
  const ids = siteSectionIds(site)
  await mutateWorkspace(doctorId, (blob) => {
    const next = (blob.bin || []).flatMap((entry): BinEntry[] => {
      const { item } = entry
      if (!isSitePart(item) || !partOnSite(site, item)) return [entry]
      if (item.kind === 'site-section') return []
      return item.page.sections
        .filter((s) => !ids.has(s.id))
        .map((section) => ({
          ...entry,
          id: crypto.randomUUID(),
          item: { kind: 'site-section', section, pageSlug: item.page.slug, pageTitle: item.page.title, index: item.page.sections.indexOf(section) },
        }))
    })
    const changed = next.length !== (blob.bin || []).length || next.some((e, i) => e !== blob.bin![i])
    blob.bin = next
    return { result: null, changed }
  })
}
