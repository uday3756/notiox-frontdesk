import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { binView } from '~/lib/bin'
import { binAllows, restoreFromBin } from '~/server/bin-restore'
import { currentBin, emptyBin } from '~/server/bin-store'
import { mutateWorkspace, splitDoctorNotes } from '~/server/fd-store'
import { resolveOwnerFromToken } from '~/server/owner-scope'

const tokenInput = z.object({ accessToken: z.string().min(10).optional() })

export const listBin = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const { doctor } = await resolveOwnerFromToken(data.accessToken)
    const { blob } = splitDoctorNotes(doctor.notes)
    return { entries: currentBin(blob).filter((e) => binAllows(doctor, e.item)).map(binView) }
  })

export const restoreBinEntry = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ id: z.string().min(1).max(80), site: z.unknown().optional() }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const { doctor } = await resolveOwnerFromToken(data.accessToken)
    return restoreFromBin(doctor, data.id, data.site)
  })

/** Deletes the entries the owner was looking at for good, so nothing that arrived meanwhile goes with them. */
export const deleteForGood = createServerFn({ method: 'POST' })
  .validator(tokenInput.extend({ ids: z.array(z.string().min(1).max(80)).min(1).max(200) }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const { doctor } = await resolveOwnerFromToken(data.accessToken)
    await mutateWorkspace(doctor.id, (blob) => {
      const ids = currentBin(blob).filter((e) => data.ids.includes(e.id) && binAllows(doctor, e.item)).map((e) => e.id)
      emptyBin(blob, ids)
      return { result: null, changed: ids.length > 0 }
    })
    return { ok: true as const }
  })
