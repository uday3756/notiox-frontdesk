import type { ReactNode } from 'react'
import type { useVoice } from '~/components/useVoice'

type Voice = ReturnType<typeof useVoice>

export function IconButton({ label, children, ...rest }: { label: string; children: ReactNode; disabled?: boolean; pressed?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="nx-ai-icon" aria-label={label} title={label} aria-pressed={rest.pressed} disabled={rest.disabled} onClick={rest.onClick}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  )
}

export function SpeakButton({ voice, disabled }: { voice: Voice; disabled?: boolean }) {
  return (
    <IconButton label="Speak" disabled={disabled} onClick={() => void voice.start()}>
      <rect x="9" y="3.5" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
    </IconButton>
  )
}

/** Takes the place of the buttons while the microphone is on. */
export function VoiceBar({ voice }: { voice: Voice }) {
  return (
    <div className="nx-ai-voice" role="status">
      <span className="nx-ai-voice-dot" style={{ transform: `scale(${1 + voice.level})` }} aria-hidden />
      <span className="nx-ai-voice-words">
        {voice.state === 'starting'
          ? 'Allow the microphone to start'
          : voice.state === 'writing'
            ? 'Writing it down…'
            : `Listening ${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, '0')}`}
      </span>
      {voice.state === 'writing' ? null : (
        <button type="button" className="nx-btn nx-btn-ghost" onClick={voice.cancel}>
          Cancel
        </button>
      )}
      {voice.state === 'listening' ? (
        <button type="button" className="nx-btn nx-btn-primary" onClick={voice.done}>
          Done
        </button>
      ) : null}
    </div>
  )
}
