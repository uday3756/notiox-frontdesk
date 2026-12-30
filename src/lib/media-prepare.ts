import {
  MAX_IMAGE_SIDE,
  MAX_PICKED_BYTES,
  MAX_VIDEO_SIDE,
  kindOfFile,
  longestVideoMinutes,
  niceSize,
  videoBitsFor,
  type StoredType,
} from '~/lib/media-files'

export type PreparedFile = { blob: Blob; contentType: StoredType; extension: string; type: 'image' | 'video' }

const stopped = () => new DOMException('Stopped', 'AbortError')

async function drawn(source: ImageBitmap, contentType: 'image/jpeg' | 'image/png' | 'image/webp') {
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(source.width, source.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser could not open the photo.')
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  source.close()
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, contentType, 0.88))
  if (!blob) throw new Error('This browser could not open the photo.')
  return blob
}

async function openHeic(file: File) {
  try {
    // Safari opens these itself.
    return await createImageBitmap(file)
  } catch {
    const { heicTo } = await import('heic-to')
    return heicTo({ blob: file, type: 'bitmap' })
  }
}

/** Photos are drawn again: it makes them smaller and leaves out where they were taken. */
async function prepareImage(file: File, kind: 'jpeg' | 'png' | 'webp' | 'avif' | 'gif' | 'heic'): Promise<PreparedFile> {
  const asIs = (contentType: StoredType): PreparedFile => ({ blob: file, contentType, extension: kind, type: 'image' })
  // Drawing would stop an animation.
  if (kind === 'gif') return asIs('image/gif')
  let bitmap: ImageBitmap
  try {
    bitmap = kind === 'heic' ? await openHeic(file) : await createImageBitmap(file)
  } catch {
    throw new Error('That photo could not be opened. It may be damaged.')
  }
  const target = kind === 'png' ? 'image/png' : kind === 'webp' ? 'image/webp' : 'image/jpeg'
  const blob = await drawn(bitmap, target)
  // Safari cannot write WebP and hands back a PNG instead.
  const extension = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg'
  return { blob, contentType: blob.type as StoredType, extension, type: 'image' }
}

const CANNOT_CONVERT =
  'This browser cannot convert that video. Try Chrome or Safari, or on iPhone choose Settings, Camera, Formats, Most Compatible and record it again.'

/** Any phone video becomes one that plays everywhere. It is only re-encoded when it has to be. */
async function prepareVideo(
  file: File,
  kind: 'mp4' | 'mov' | 'webm',
  maxBytes: number,
  onProgress: (part: number) => void,
  signal?: AbortSignal,
  maxSide = MAX_VIDEO_SIDE,
): Promise<PreparedFile> {
  const media = await import('mediabunny')
  const input = new media.Input({ source: new media.BlobSource(file), formats: media.ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null)
    if (!track) throw new Error('That video could not be opened. It may be damaged.')
    const codec = await track.getCodec()
    const [width, height] = [await track.getDisplayWidth(), await track.getDisplayHeight()]
    const seconds = await track.computeDuration()
    const sound = await input.getPrimaryAudioTrack().catch(() => null)
    const soundCodec = sound ? await sound.getCodec() : null

    const webm = kind === 'webm' && (codec === 'vp8' || codec === 'vp9' || codec === 'av1')
    const playsEverywhere = codec === 'avc' || webm
    // Repacking adds almost nothing, so a file that nearly fills the room is still made smaller.
    const smaller = file.size > maxBytes * 0.98 || Math.max(width, height) > maxSide
    const encode = smaller || !playsEverywhere

    let toWebm = webm
    let target: 'avc' | 'vp9' | 'vp8' | undefined
    let bitrate: number | undefined
    if (encode) {
      const bits = videoBitsFor(seconds, maxBytes)
      if (bits === null) {
        throw new Error(`That video is too long to fit. Trim it to under ${longestVideoMinutes(maxBytes)} minutes and try again.`)
      }
      bitrate = bits
      const can = await media.getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'])
      if (!can) throw new Error(CANNOT_CONVERT)
      target = can as 'avc' | 'vp9' | 'vp8'
      toWebm = target !== 'avc'
    }
    const scale = Math.min(1, maxSide / Math.max(width, height))
    const buffer = new media.BufferTarget()
    const output = new media.Output({
      format: toWebm ? new media.WebMOutputFormat() : new media.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: buffer,
    })
    const conversion = await media.Conversion.init({
      input,
      output,
      tracks: 'primary',
      showWarnings: false,
      // Phones write where a video was filmed into it.
      tags: () => ({}),
      video: encode
        ? {
            codec: target,
            bitrate,
            forceTranscode: true,
            ...(scale < 1 ? { width: Math.round((width * scale) / 2) * 2 } : {}),
          }
        : {},
      audio: {
        codec: toWebm ? 'opus' : 'aac',
        ...(soundCodec && soundCodec !== (toWebm ? 'opus' : 'aac') ? { bitrate: 128_000 } : {}),
      },
    })
    const lost = conversion.discardedTracks.map((t) => t.track)
    if (!conversion.isValid || lost.includes(track) || (sound && lost.includes(sound))) throw new Error(CANNOT_CONVERT)
    conversion.onProgress = onProgress
    const stop = () => void conversion.cancel()
    signal?.addEventListener('abort', stop, { once: true })
    try {
      await conversion.execute()
    } catch (e) {
      if (signal?.aborted) throw stopped()
      console.warn('[media] conversion failed', e)
      throw new Error(CANNOT_CONVERT)
    } finally {
      signal?.removeEventListener('abort', stop)
    }
    if (signal?.aborted) throw stopped()
    if (!buffer.buffer) throw new Error(CANNOT_CONVERT)
    // Very busy pictures can come out bigger than asked. A smaller frame always gets there.
    if (encode && buffer.buffer.byteLength > maxBytes && maxSide > 960) {
      return await prepareVideo(file, kind, maxBytes, onProgress, signal, 960)
    }
    const contentType = toWebm ? 'video/webm' : 'video/mp4'
    return {
      blob: new Blob([buffer.buffer], { type: contentType }),
      contentType,
      extension: toWebm ? 'webm' : 'mp4',
      type: 'video',
    }
  } finally {
    input.dispose()
  }
}

/** Turns whatever was picked into a file every visitor's browser can show. Runs on this device. */
export async function prepareFile(
  file: File,
  opts: { maxBytes: number; imagesOnly?: boolean; onProgress?: (part: number) => void; signal?: AbortSignal },
): Promise<PreparedFile> {
  if (!file.size) throw new Error('That file is empty.')
  if (file.size > MAX_PICKED_BYTES) throw new Error(`That file is ${niceSize(file.size)}, which is too big to convert here. Trim it first.`)
  const kind = kindOfFile(new Uint8Array(await file.slice(0, 64).arrayBuffer()))
  if (!kind) throw new Error('That is not a photo or video I can use.')
  const video = kind === 'mp4' || kind === 'mov' || kind === 'webm'
  if (video && opts.imagesOnly) throw new Error('Choose a photo here, not a video.')
  const ready = video
    ? await prepareVideo(file, kind, opts.maxBytes, opts.onProgress ?? (() => undefined), opts.signal)
    : await prepareImage(file, kind)
  if (opts.signal?.aborted) throw stopped()
  if (ready.blob.size > opts.maxBytes) {
    throw new Error(`That file is ${niceSize(ready.blob.size)}. The limit is ${niceSize(opts.maxBytes)}.`)
  }
  return ready
}
