import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { hasSupabase } from '~/lib/env'
import { getSupabaseAdmin } from '~/lib/supabase.server'
import { resolveOwnerFromToken } from '~/server/owner-scope'
import { notioTeamsBaseUrl } from '~/server/notio-teams'

/**
 * Storefront media lives in a public Supabase Storage bucket and is addressed by
 * absolute URL, because the Notio Teams renderer runs on a different origin and
 * only stores the resulting string.
 */
export const STOREFRONT_BUCKET = 'storefront-media'

const MAX_BYTES = 12 * 1024 * 1024
const ALLOWED = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'video/mp4',
  'video/webm',
])

const uploadInput = z.object({
  accessToken: z.string().min(10).optional(),
  filename: z.string().min(1).max(200),
  contentType: z.string().min(3).max(120),
  /** base64 (no data: prefix). Kept as a string so it survives the RPC boundary. */
  data: z.string().min(1),
})

function extensionFor(filename: string, contentType: string) {
  const fromName = filename.toLowerCase().match(/\.([a-z0-9]{2,5})$/)
  if (fromName) return fromName[1]!
  if (contentType.includes('png')) return 'png'
  if (contentType.includes('webp')) return 'webp'
  if (contentType.includes('avif')) return 'avif'
  if (contentType.includes('gif')) return 'gif'
  if (contentType.includes('webm')) return 'webm'
  if (contentType.includes('mp4')) return 'mp4'
  return 'jpg'
}

function safeName(filename: string) {
  return filename
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'file'
}

/** Creates the public bucket on first use; harmless when it already exists. */
async function ensureBucket(): Promise<string | null> {
  const admin = getSupabaseAdmin()
  if (!admin) return 'Media upload needs SUPABASE_SERVICE_ROLE_KEY on the server.'
  const { data: buckets, error: listErr } = await admin.storage.listBuckets()
  if (listErr) return `Could not list storage buckets: ${listErr.message}`
  if (buckets?.some((b) => b.name === STOREFRONT_BUCKET)) return null
  const { error } = await admin.storage.createBucket(STOREFRONT_BUCKET, {
    public: true,
    fileSizeLimit: MAX_BYTES,
    allowedMimeTypes: [...ALLOWED],
  })
  // A concurrent request may have created it already.
  if (error && !/already exists|duplicate/i.test(error.message)) {
    return `Could not create the media bucket: ${error.message}`
  }
  return null
}

export const uploadStorefrontMedia = createServerFn({ method: 'POST' })
  .validator(uploadInput)
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (!hasSupabase()) throw new Error('Supabase is not configured')

    const ctx = await resolveOwnerFromToken(data.accessToken)

    const contentType = data.contentType.split(';')[0]!.trim().toLowerCase()
    if (!ALLOWED.has(contentType)) {
      throw new Error(
        `Unsupported file type “${contentType}”. Use JPG, PNG, WebP, AVIF, GIF, MP4 or WebM.`,
      )
    }

    let bytes: Buffer
    try {
      bytes = Buffer.from(data.data, 'base64')
    } catch {
      throw new Error('Could not read the upload.')
    }
    if (!bytes.length) throw new Error('The file is empty.')
    if (bytes.length > MAX_BYTES) {
      throw new Error(`That file is ${(bytes.length / 1048576).toFixed(1)} MB — the limit is 12 MB.`)
    }

    const bucketError = await ensureBucket()
    if (bucketError) throw new Error(bucketError)

    const admin = getSupabaseAdmin()!
    const path = `${ctx.doctor.id}/${newIdPath()}-${safeName(data.filename)}.${extensionFor(
      data.filename,
      contentType,
    )}`

    const { error } = await admin.storage.from(STOREFRONT_BUCKET).upload(path, bytes, {
      contentType,
      cacheControl: '31536000',
      upsert: false,
    })
    if (error) throw new Error(`Upload failed: ${error.message}`)

    const { data: pub } = admin.storage.from(STOREFRONT_BUCKET).getPublicUrl(path)
    return {
      url: pub.publicUrl,
      path,
      type: contentType.startsWith('video/') ? ('video' as const) : ('image' as const),
      bytes: bytes.length,
    }
  })

function newIdPath() {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14)
  return `${Date.now().toString(36)}-${rand}`
}

/**
 * Notio Teams' own `/media/...` paths resolve on its origin, so a path pasted
 * from there still works; anything else must be absolute.
 */
export const resolveMediaUrl = createServerFn({ method: 'POST' })
  .validator(z.object({ url: z.string().min(1).max(2000) }))
  .handler(async ({ data }) => {
    const url = data.url.trim()
    if (/^https?:\/\//i.test(url)) return { url }
    if (url.startsWith('/')) return { url: `${notioTeamsBaseUrl()}${url}` }
    return { url }
  })
