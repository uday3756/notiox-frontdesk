import { MAX_STORED_BYTES, type UploadedMedia } from '~/lib/media-files'
import { getAccessToken } from '~/lib/session'
import { startMediaUpload } from '~/server/storefront-media'

export type UploadProgress = { stage: 'preparing' | 'sending'; part: number }

export function progressWords({ stage, part }: UploadProgress) {
  const percent = part > 0 && part < 1 ? ` ${Math.round(part * 100)}%` : ''
  return `${stage === 'preparing' ? 'Getting it ready' : 'Uploading'}${percent}…`
}

/** Sent straight to storage: the app's own server refuses anything over a few MB. */
function put(url: string, apikey: string, blob: Blob, contentType: string, onProgress: (part: number) => void, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const stop = () => xhr.abort()
    const finish = (error?: Error) => {
      signal?.removeEventListener('abort', stop)
      if (error) reject(error)
      else resolve()
    }
    xhr.open('PUT', url)
    xhr.setRequestHeader('apikey', apikey)
    xhr.setRequestHeader('content-type', contentType)
    xhr.setRequestHeader('cache-control', 'max-age=31536000')
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return finish()
      finish(new Error(xhr.status === 413 ? 'That file is too big for your storage.' : 'The file did not upload. Try again.'))
    }
    xhr.onerror = () => finish(new Error('The connection dropped while uploading. Try again.'))
    xhr.onabort = () => finish(new DOMException('Stopped', 'AbortError'))
    signal?.addEventListener('abort', stop, { once: true })
    if (signal?.aborted) return finish(new DOMException('Stopped', 'AbortError'))
    xhr.send(blob)
  })
}

/** Converts a photo or video if it needs it, then stores it. Used by every upload button. */
export async function uploadMedia(
  file: File,
  opts: { imagesOnly?: boolean; onProgress?: (progress: UploadProgress) => void; signal?: AbortSignal } = {},
): Promise<UploadedMedia> {
  const tell = opts.onProgress ?? (() => undefined)
  tell({ stage: 'preparing', part: 0 })
  const { prepareFile } = await import('~/lib/media-prepare')
  const ready = await prepareFile(file, {
    maxBytes: MAX_STORED_BYTES,
    imagesOnly: opts.imagesOnly,
    onProgress: (part) => tell({ stage: 'preparing', part }),
    signal: opts.signal,
  })
  tell({ stage: 'sending', part: 0 })
  const accessToken = (await getAccessToken()) || undefined
  const name = file.name.replace(/\.[a-z0-9]{2,5}$/i, '') || (ready.type === 'video' ? 'Video' : 'Photo')
  const slot = await startMediaUpload({
    data: { accessToken, filename: name.slice(0, 200), contentType: ready.contentType, bytes: ready.blob.size },
  })
  await put(slot.uploadUrl, slot.apikey, ready.blob, ready.contentType, (part) => tell({ stage: 'sending', part }), opts.signal)
  return { type: ready.type, url: slot.url, path: slot.path, name: name.slice(0, 80) }
}
