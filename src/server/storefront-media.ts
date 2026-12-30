import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { env, hasSupabase } from '~/lib/env'
import { MAX_STORED_BYTES, STORED_TYPES, niceSize, type StoredType } from '~/lib/media-files'
import { getSupabaseAdmin } from '~/lib/supabase.server'
import { STOREFRONT_BUCKET } from '~/server/media-bucket'
import { resolveOwnerFromToken } from '~/server/owner-scope'
import { notioTeamsBaseUrl } from '~/server/notio-teams'

const EXTENSION: Record<StoredType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
}

function safeName(filename: string) {
  return filename
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'file'
}

/** Creates the public bucket on first use, and makes room for phone videos in an older one. */
async function openBucket(admin: SupabaseClient): Promise<number> {
  const settings = { public: true, fileSizeLimit: MAX_STORED_BYTES, allowedMimeTypes: [...STORED_TYPES] }
  const { data: buckets, error: listErr } = await admin.storage.listBuckets()
  if (listErr) throw new Error(`Could not open your media storage: ${listErr.message}`)
  const bucket = buckets.find((b) => b.name === STOREFRONT_BUCKET)
  if (!bucket) {
    const { error } = await admin.storage.createBucket(STOREFRONT_BUCKET, settings)
    // A concurrent request may have created it already.
    if (error && !/already exists|duplicate/i.test(error.message)) {
      throw new Error(`Could not open your media storage: ${error.message}`)
    }
    return MAX_STORED_BYTES
  }
  const limit = bucket.file_size_limit
  if (!limit || limit >= MAX_STORED_BYTES) return limit || MAX_STORED_BYTES
  const { error } = await admin.storage.updateBucket(STOREFRONT_BUCKET, settings)
  if (error) console.error('[storefront-media] could not raise the size limit:', error.message)
  return error ? limit : MAX_STORED_BYTES
}

/** A one-time address the browser sends the file to. The file itself never passes through here. */
export const startMediaUpload = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      accessToken: z.string().min(10).optional(),
      filename: z.string().min(1).max(200),
      contentType: z.enum(STORED_TYPES),
      bytes: z.number().int().positive(),
    }),
  )
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    if (!hasSupabase()) throw new Error('Supabase is not configured')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    const admin = getSupabaseAdmin()
    const apikey = env.supabaseAnonKey()
    if (!admin || !apikey) throw new Error('Media upload needs SUPABASE_SERVICE_ROLE_KEY on the server.')

    const limit = await openBucket(admin)
    if (data.bytes > limit) {
      throw new Error(`That file is ${niceSize(data.bytes)}. Your storage takes files up to ${niceSize(limit)}.`)
    }
    const path = `${ctx.doctor.id}/${newIdPath()}-${safeName(data.filename)}.${EXTENSION[data.contentType]}`
    const bucket = admin.storage.from(STOREFRONT_BUCKET)
    const { data: signed, error } = await bucket.createSignedUploadUrl(path)
    if (error) throw new Error(`Upload failed: ${error.message}`)
    return {
      uploadUrl: signed.signedUrl,
      apikey,
      path,
      url: bucket.getPublicUrl(path).data.publicUrl,
    }
  })

/** Deletes a file that was attached in the assistant and taken out again before it was sent. */
export const discardMediaUpload = createServerFn({ method: 'POST' })
  .validator(z.object({ accessToken: z.string().min(10).optional(), path: z.string().min(3).max(400) }))
  .handler(async ({ data }) => {
    if (!data.accessToken) throw new Error('Sign in required')
    const ctx = await resolveOwnerFromToken(data.accessToken)
    if (!data.path.startsWith(`${ctx.doctor.id}/`) || data.path.includes('..')) throw new Error('That is not your file.')
    await getSupabaseAdmin()?.storage.from(STOREFRONT_BUCKET).remove([data.path])
    return { ok: true }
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
