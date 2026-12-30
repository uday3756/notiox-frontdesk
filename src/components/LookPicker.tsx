import { LOOKS, setLook, useLook } from '~/lib/look'

export function LookPicker() {
  const look = useLook()
  return (
    <div className="nx-ins-range nx-look" role="group" aria-label="Look">
      {LOOKS.map((l) => (
        <button
          key={l.id}
          type="button"
          className={look === l.id ? 'nx-ins-range-active' : undefined}
          aria-pressed={look === l.id}
          onClick={() => setLook(l.id)}
        >
          {l.label}
        </button>
      ))}
    </div>
  )
}

/** One tap between day and night. All three looks are in Settings. */
export function LookToggle({ className }: { className?: string }) {
  const night = useLook() === 'night'
  const label = night ? 'Day look' : 'Night look'
  return (
    <button type="button" className={className} onClick={() => setLook(night ? 'sea' : 'night')}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {night ? (
          <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1.1 1.1M17.3 17.3l1.1 1.1M18.4 5.6l-1.1 1.1M6.7 17.3l-1.1 1.1" />
        ) : (
          <path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7Z" />
        )}
      </svg>
      <span>{label}</span>
    </button>
  )
}
