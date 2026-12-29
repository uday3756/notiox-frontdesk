/** Front Desk assistant mark. Drawn for this app. */
export function DolphinMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M18 33c2-8 10-14 20-14 8 0 14 4 18 10 1 2 0 4-2 5-3 1-6 0-8-2-2 5-7 9-13 11-7 2-14 0-18-5 2-1 3-3 3-5z"
      />
      <path fill="currentColor" d="M32 20c1-6 5-10 11-11-1 4 0 7 2 10-4 1-9 1-13 1z" />
      <path fill="currentColor" d="M18 33c-5-1-9-4-11-8 4 1 7 3 10 6 1-3 1-6 0-9 3 3 4 7 3 11z" />
      <path fill="currentColor" d="M28 42c-1 5 1 9 5 12 0-4 2-8 5-10-3-1-7-1-10-2z" />
      <circle cx="46" cy="28" r="1.6" fill="#083c38" />
      <path d="M50 33c2 .7 4 .5 5.5-.5" fill="none" stroke="#083c38" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}
