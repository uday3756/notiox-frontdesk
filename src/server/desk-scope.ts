import type { SupabaseClient, User } from '@supabase/supabase-js'
import { doctorToOwner, type DoctorRow } from '~/lib/doctor-owner'
import type { DeskRole } from '~/lib/desk'
import { normalizeFrontdeskFeatures, type FrontdeskFeatureKey } from '~/lib/frontdesk-features'
import { hasSupabase } from '~/lib/env'
import { getSupabaseAdmin } from '~/lib/supabase.server'
import type { Owner } from '~/lib/types'
import { splitDoctorNotes } from '~/server/fd-store'
import { createOwnerSupabase, resolveOwnerFromToken } from '~/server/owner-scope'

export type DeskContext = {
  role: DeskRole
  userId: string
  doctor: DoctorRow
  owner: Owner
  /** Owner: RLS-scoped. Staff: service role, so every query must filter by `doctor.id`. */
  db: SupabaseClient
  actorName: string
}

async function resolveStaff(user: User): Promise<DeskContext> {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('Staff access needs SUPABASE_SERVICE_ROLE_KEY on the server.')
  const doctorId = String(user.app_metadata?.frontdesk_doctor_id || '')
  const { data, error } = await admin.from('doctors').select('*').eq('id', doctorId).maybeSingle()
  if (error) throw new Error(error.message)
  const doctor = data as DoctorRow | null
  if (!doctor || !doctor.active) throw new Error('This staff login is not active. Ask your admin.')
  const staff = (splitDoctorNotes(doctor.notes).blob.staff || []).find((s) => s.user_id === user.id)
  if (!staff?.active) throw new Error('This staff login is not active. Ask your admin.')

  const owner = doctorToOwner(doctor)
  return {
    role: 'staff',
    userId: user.id,
    doctor,
    // Staff get the practice name only, never the owner's profile or settings.
    owner: { ...owner, email: '', full_name: null, settings: {} },
    db: admin,
    actorName: staff.name,
  }
}

/** For server functions that both the owner and staff may call. */
export async function resolveDeskFromToken(accessToken: string): Promise<DeskContext> {
  if (!hasSupabase()) throw new Error('Supabase is not configured')
  const { data, error } = await createOwnerSupabase(accessToken).auth.getUser(accessToken)
  if (error || !data.user) throw new Error(error?.message || 'Invalid session')
  if (data.user.app_metadata?.frontdesk_role === 'staff') return resolveStaff(data.user)

  const ctx = await resolveOwnerFromToken(accessToken)
  return {
    role: 'owner',
    ...ctx,
    db: createOwnerSupabase(accessToken),
    actorName: ctx.doctor.full_name || ctx.doctor.email,
  }
}

export function requireFeature(ctx: DeskContext, feature: FrontdeskFeatureKey) {
  if (!normalizeFrontdeskFeatures(ctx.doctor.frontdesk_features)[feature]) {
    throw new Error('This feature is turned off for this Front Desk.')
  }
}
