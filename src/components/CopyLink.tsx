import { useEffect, useState } from 'react'

export function CopyLink({ url }: { url: string }) {
  const [said, setSaid] = useState('')
  useEffect(() => {
    if (!said) return
    const t = window.setTimeout(() => setSaid(''), 2500)
    return () => window.clearTimeout(t)
  }, [said])
  return (
    <button
      type="button"
      className="nx-btn nx-btn-ghost"
      onClick={() => {
        // Some browsers refuse this. The link is written beside the button, or opens from the card.
        void Promise.resolve(navigator.clipboard?.writeText(url)).then(
          () => setSaid(navigator.clipboard ? 'Copied' : 'Could not copy'),
          () => setSaid('Could not copy'),
        )
      }}
    >
      <span aria-live="polite">{said || 'Copy link'}</span>
    </button>
  )
}
