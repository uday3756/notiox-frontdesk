/** Photos and videos for the website and offerings: what comes in, and what is stored. */

export type UploadedMedia = { type: 'image' | 'video'; url: string; path: string; name: string }

const MB = 1024 * 1024
/** The largest file storage takes on every Supabase plan. Longer videos are made smaller to fit. */
export const MAX_STORED_BYTES = 50 * MB
/** Above this a phone browser can run out of memory while it converts. */
export const MAX_PICKED_BYTES = 1024 * MB
/** Big enough for a full-width banner on a sharp screen. */
export const MAX_IMAGE_SIDE = 2400
export const MAX_VIDEO_SIDE = 1920

export const STORED_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'video/mp4',
  'video/webm',
] as const
export type StoredType = (typeof STORED_TYPES)[number]

export const IMAGE_PICK = 'image/jpeg,image/png,image/webp,image/avif,image/gif,image/heic,image/heif,.heic,.heif'
export const MEDIA_PICK = `${IMAGE_PICK},video/mp4,video/webm,video/quicktime,.mov,.m4v`
export const IMAGE_HINT = 'Any photo, iPhone photos too'
export const MEDIA_HINT = 'Any photo, or a video from your phone'

export type PickedKind = 'jpeg' | 'png' | 'webp' | 'avif' | 'gif' | 'heic' | 'mp4' | 'mov' | 'webm'

/** What a file really is, from its first bytes. Names and types from phones are often wrong. */
export function kindOfFile(head: Uint8Array): PickedKind | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to))
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg'
  if (ascii(1, 4) === 'PNG') return 'png'
  if (ascii(0, 4) === 'GIF8') return 'gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp'
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm'
  const box = ascii(4, 8)
  if (box === 'ftyp') {
    const brand = ascii(8, 12)
    if (/^avi[fs]$/.test(brand)) return 'avif'
    if (/^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(brand)) return ascii(16, 64).includes('avif') ? 'avif' : 'heic'
    return brand === 'qt  ' ? 'mov' : 'mp4'
  }
  // Older QuickTime files have no ftyp box.
  if (/^(moov|mdat|wide|free|skip)$/.test(box)) return 'mov'
  return null
}

const AUDIO_BITS = 128_000

/**
 * Bits per second for a video that has to be made smaller, or null when it is too long to look
 * right at the size storage takes.
 */
export function videoBitsFor(seconds: number, maxBytes: number): number | null {
  if (!(seconds > 0)) return null
  // Encoders miss their target a little, so aim under the limit.
  const room = (maxBytes * 8 * 0.85) / seconds - AUDIO_BITS
  return room < 600_000 ? null : Math.min(4_000_000, Math.floor(room))
}

export const longestVideoMinutes = (maxBytes: number) =>
  Math.floor((maxBytes * 8 * 0.85) / (600_000 + AUDIO_BITS) / 60)

export const niceSize = (bytes: number) =>
  bytes >= MB ? `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
