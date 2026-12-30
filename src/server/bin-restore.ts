import { binTitle, isSitePart, putPartBack, type BinItem } from '~/lib/bin'
import type { DoctorRow } from '~/lib/doctor-owner'
import { normalizeFrontdeskFeatures } from '~/lib/frontdesk-features'
import { sanitizeSiteConfig, type SiteConfig } from '~/lib/site-config'
import { loadAssistantSite, saveAssistantDraft } from '~/server/assistant-site'
import { bringBack, currentBin } from '~/server/bin-store'
import { mutateWorkspace, splitDoctorNotes, type WorkspaceBlob } from '~/server/fd-store'

export type Restored = {
  note: string
  /** The offering to open. */
  focus?: string
  /** The open website draft with the part back in it, for the builder to save. */
  site?: SiteConfig
}

/** Is the part of Front Desk this belongs to turned on for the account? */
export function binAllows(doctor: DoctorRow, item: BinItem) {
  return normalizeFrontdeskFeatures(doctor.frontdesk_features)[isSitePart(item) ? 'storefront' : 'offerings']
}

/** Deleted things this account may bring back, with the name the owner knows them by. */
export function binnedFor(doctor: DoctorRow, blob: WorkspaceBlob) {
  return currentBin(blob)
    .filter((e) => binAllows(doctor, e.item))
    .map((entry) => ({ entry, title: binTitle(entry.item), offering_code: null }))
}

export type Binned = ReturnType<typeof binnedFor>[number]

/** Brings one thing back from the Bin. With `liveSite`, a website part goes into that open draft instead of the saved one. */
export async function restoreFromBin(doctor: DoctorRow, binId: string, liveSite?: unknown): Promise<Restored> {
  const { blob } = splitDoctorNotes(doctor.notes)
  const entry = currentBin(blob).find((e) => e.id === binId)
  if (!entry || !binAllows(doctor, entry.item)) throw new Error('That is not in the Bin any more.')
  const { item } = entry
  if (!isSitePart(item)) {
    return mutateWorkspace(doctor.id, (current) => ({ result: bringBack(current, binId), changed: true }))
  }

  const title = binTitle(item)
  const { slug, site, saved, businessName, email } = await loadAssistantSite(doctor, blob, liveSite)
  const back = putPartBack(site, item)
  if (!back) {
    // Not cleared here when the draft is open: it may be there only until the owner saves.
    if (!liveSite) await forget(doctor.id, binId)
    return { note: `“${title}” is on your website draft already.` }
  }
  const next = sanitizeSiteConfig(back.site, { ownerSlug: slug, businessName, contactEmail: email, timezone: doctor.timezone || undefined })
  const where =
    item.kind === 'site-page'
      ? 'Buttons that opened it may go to your home page now, so check them.'
      : back.moved
        ? `Its page “${item.pageTitle}” is not there now, so it is at the end of “${back.at.title}”.`
        : `It is on “${back.at.title}” again.`
  if (liveSite) return { note: `“${title}” is back in the open draft. ${where} Save the draft to keep it.`, site: next }
  const written = await saveAssistantDraft(doctor.id, slug, saved, next)
  if (!written.ok) throw new Error(`The draft was not saved: ${written.error}`)
  return { note: `“${title}” is back in your website draft. ${where}` }
}

async function forget(doctorId: string, binId: string) {
  await mutateWorkspace(doctorId, (blob) => {
    blob.bin = (blob.bin || []).filter((e) => e.id !== binId)
    return { result: null, changed: true }
  })
}
