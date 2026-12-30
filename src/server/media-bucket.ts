import { getSupabaseAdmin } from '~/lib/supabase.server'

/**
 * Storefront media lives in a public Supabase Storage bucket and is addressed by
 * absolute URL, because the Notio Teams renderer runs on a different origin and
 * only stores the resulting string.
 */
export const STOREFRONT_BUCKET = 'storefront-media'

/** True for a file this owner uploaded here, so the assistant only ever places their own. */
export function isOwnUpload(url: string, doctorId: string) {
  const admin = getSupabaseAdmin()
  if (!admin || url.includes('..')) return false
  return url.startsWith(admin.storage.from(STOREFRONT_BUCKET).getPublicUrl(`${doctorId}/`).data.publicUrl)
}
