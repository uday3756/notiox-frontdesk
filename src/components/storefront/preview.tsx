import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { PREVIEW_VERSION, type PreviewSays, type PreviewShow } from '~/lib/preview-link'

/** The page is drawn as wide as on the device and then made smaller, so it looks as it does there. */
export const DEVICES = [
  { id: 'desktop', label: 'Computer', px: 1280 },
  { id: 'tablet', label: 'Tablet', px: 820 },
  { id: 'phone', label: 'Phone', px: 390 },
] as const
export type Device = (typeof DEVICES)[number]['id']

type Shown = Omit<PreviewShow, 'nx' | 'type' | 'scale'>

/** Asks the website service for the page alone, without its own editor. */
const framed = (url: string) => `${url}${url.includes('?') ? '&' : '?'}embed=1`

/**
 * The website in a frame. The page in it follows `shown` as it changes. A website service that does not
 * know how yet shows the saved draft, and is loaded again when `savedKey` or the page changes.
 */
export function PreviewFrame({
  url,
  savedKey,
  px,
  title,
  shown,
  onSays,
  children,
  waiting,
}: {
  url: string
  savedKey: number
  px: number
  title: string
  shown: Shown
  onSays?: (says: PreviewSays) => void
  /** Drawn over the frame. `follows` is false once it is clear the page only shows what is saved. */
  children?: (follows: boolean | null) => ReactNode
  waiting?: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [follows, setFollows] = useState<boolean | null>(null)
  /** Counts the hellos: a page that was loaded again has forgotten what it was told. */
  const [hello, setHello] = useState(0)
  const [painted, setPainted] = useState(false)
  // A page that follows is never loaded again: that would lose the place the owner scrolled to.
  const src = useRef(framed(url))
  const loadKey = useRef(savedKey)
  if (!follows) {
    src.current = framed(url)
    loadKey.current = savedKey
  }
  const home = new URL(url, 'https://x.invalid').origin
  const says = useRef(onSays)
  says.current = onSays

  useEffect(() => {
    const el = box.current!
    const measure = () => {
      // Hidden behind another pane on a phone: keep the last size.
      if (el.clientWidth) setSize({ width: el.clientWidth, height: el.clientHeight })
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== home) return
      const said = event.data as ({ nx?: string } & PreviewSays) | null
      if (said?.nx !== 'preview') return
      if (said.type === 'ready') {
        if (said.version === PREVIEW_VERSION) setHello((n) => n + 1)
        return
      }
      if (said.type === 'following') return setFollows(true)
      says.current?.(said)
    }
    window.addEventListener('message', hear)
    return () => window.removeEventListener('message', hear)
  }, [home])

  const width = size.width ? Math.min(size.width, px) : px
  const scale = width / px
  const { site, page, mode, pick, names, seek } = shown

  const send = useCallback(() => {
    const show: PreviewShow = { nx: 'preview', type: 'show', site, page, mode, pick, names, seek, scale }
    frame.current?.contentWindow?.postMessage(show, home)
  }, [site, page, mode, pick, names, seek, scale, home])
  useEffect(() => {
    if (hello) send()
  }, [hello, send])

  return (
    <div className="nx-sb-frame" ref={box}>
      <iframe
        key={`${src.current}#${loadKey.current}`}
        ref={frame}
        title={title}
        src={src.current}
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms"
        style={{ width: px, height: size.height / scale || '100%', transform: `translateX(-50%) scale(${scale})` }}
        onLoad={() => {
          setPainted(true)
          // It speaks as soon as its own code runs, which is before or right after this.
          window.setTimeout(() => setFollows((now) => now ?? false), 2500)
        }}
      />
      {painted ? null : <div className="nx-sb-frame-wait">{waiting ?? <p>Opening the preview…</p>}</div>}
      {children?.(follows)}
    </div>
  )
}
