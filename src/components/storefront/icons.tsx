/**
 * Builder chrome icons. One component, one stroke language, so the rail, the tree
 * and the canvases toolbars look like the same product.
 */
import type { CSSProperties, ReactNode } from 'react'

export type IconName =
  | 'arrow-left'
  | 'chevron-down'
  | 'chevron-right'
  | 'undo'
  | 'redo'
  | 'desktop'
  | 'tablet'
  | 'mobile'
  | 'help'
  | 'more'
  | 'eye'
  | 'eye-off'
  | 'sparkles'
  | 'plus'
  | 'layers'
  | 'page'
  | 'palette'
  | 'popup'
  | 'gear'
  | 'plug'
  | 'history'
  | 'exit'
  | 'check'
  | 'external'
  | 'reload'
  | 'trash'
  | 'copy'
  | 'arrow-up'
  | 'arrow-down'
  | 'dots'
  | 'close'

const PATHS: Record<IconName, ReactNode> = {
  'arrow-left': <path d="M19 12H5m0 0 6-6m-6 6 6 6" />,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  'chevron-right': <path d="m9 6 6 6-6 6" />,
  undo: <path d="M9 14 4 9l5-5M4 9h9a7 7 0 0 1 0 14h-2" />,
  redo: <path d="m15 14 5-5-5-5M20 9h-9a7 7 0 0 0 0 14h2" />,
  desktop: (
    <>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </>
  ),
  tablet: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M11 18h2" />
    </>
  ),
  mobile: (
    <>
      <rect x="7.5" y="2.5" width="9" height="19" rx="2" />
      <path d="M11 19h2" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.3a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1 1-1.1 1.8v.3" />
      <path d="M12 17h.01" />
    </>
  ),
  more: (
    <>
      <circle cx="12" cy="5" r="1.4" />
      <circle cx="12" cy="12" r="1.4" />
      <circle cx="12" cy="19" r="1.4" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M4 4.5 20 20.5" />
      <path d="M9.9 5.9A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.7" />
      <path d="M6.3 7.9A16.6 16.6 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.4 9.4 0 0 0 3.8-.8" />
    </>
  ),
  sparkles: (
    <>
      <path d="m12 3 1.7 4.6L18 9.3l-4.3 1.7L12 15.6l-1.7-4.6L6 9.3l4.3-1.7Z" />
      <path d="M18.5 15.5 19.4 18l2.1.8-2.1.8-.9 2.4-.9-2.4-2.1-.8 2.1-.8Z" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  layers: (
    <>
      <path d="m12 3 8.5 4.5L12 12 3.5 7.5Z" />
      <path d="m4 12.5 8 4.2 8-4.2M4 16.8l8 4.2 8-4.2" />
    </>
  ),
  page: (
    <>
      <path d="M6 3.5h7L18 8v12.5H6Z" />
      <path d="M13 3.5V8h5" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.6 1.3-2 2.4-2h1.8c1.4 0 2.5-1.1 2.5-2.5C20.5 7.6 16.7 3.5 12 3.5Z" />
      <circle cx="8.4" cy="9.6" r="1.1" />
      <circle cx="12" cy="7.6" r="1.1" />
      <circle cx="15.6" cy="9.6" r="1.1" />
    </>
  ),
  popup: (
    <>
      <path d="M4 5.5h16v10H9.5L5 19.5v-4H4Z" />
      <path d="M8 10h8" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.2M12 18.3v2.2M4.8 7.2l1.9 1.1M17.3 15.7l1.9 1.1M4.8 16.8l1.9-1.1M17.3 8.3l1.9-1.1" />
    </>
  ),
  plug: (
    <>
      <path d="M9 3.5v5M15 3.5v5" />
      <path d="M6.5 8.5h11v2.2a5.5 5.5 0 0 1-5.5 5.5 5.5 5.5 0 0 1-5.5-5.5Z" />
      <path d="M12 16.2v4.3" />
    </>
  ),
  history: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3.5 4.5V10h5.5" />
      <path d="M12 8v4.4l3 1.8" />
    </>
  ),
  exit: (
    <>
      <path d="M14 4.5H6.5v15H14" />
      <path d="M17 12H9.5M17 12l-3-3M17 12l-3 3" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7" />,
  external: (
    <>
      <path d="M14 4.5h5.5V10" />
      <path d="M19.5 4.5 11 13" />
      <path d="M18 14v5.5H4.5V6H10" />
    </>
  ),
  reload: (
    <>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20 4v5h-5" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.5h5V7" />
      <path d="M6.5 7l.8 12.5h9.4L17.5 7" />
      <path d="M10.5 10.5v6M13.5 10.5v6" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 5.5h-9a2 2 0 0 0-2 2v9" />
    </>
  ),
  'arrow-up': <path d="M12 19V5m0 0-6 6m6-6 6 6" />,
  'arrow-down': <path d="M12 5v14m0 0 6-6m-6 6-6-6" />,
  dots: (
    <>
      <circle cx="5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="19" cy="12" r="1.5" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
}

export function Icon({
  name,
  size = 18,
  strokeWidth = 1.7,
  style,
  className,
}: {
  name: IconName
  size?: number
  strokeWidth?: number
  style?: CSSProperties
  className?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={className}
      style={style}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name]}
    </svg>
  )
}
