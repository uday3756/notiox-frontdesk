import { useEffect, useState } from 'react'
import { CopyLink } from '~/components/CopyLink'
import { isShared, VISIBILITIES, VISIBILITY } from '~/lib/offering-format'
import type { OfferingVisibility, OwnerOffering } from '~/lib/types'

/** Draft, private or public, with the link to share when it opens for other people. */
export function WhoCanSee(props: {
  offering: OwnerOffering
  url: string | undefined
  busy: boolean
  onChange: (visibility: OfferingVisibility) => void
}) {
  const { offering, url, busy } = props
  /** Shown at once, while it is being saved. */
  const [picked, setPicked] = useState<OfferingVisibility | null>(null)
  useEffect(() => {
    if (!busy) setPicked(null)
  }, [busy])
  const shown = picked ?? offering.visibility
  return (
    <fieldset className="nx-seen" aria-busy={busy}>
      <legend>Who can see it</legend>
      <div className="nx-seen-row">
        {VISIBILITIES.map((v) => (
          <label key={v} data-on={shown === v || undefined}>
            <input
              type="radio"
              name={`seen-${offering.id}`}
              checked={shown === v}
              onChange={() => {
                if (busy) return
                setPicked(v)
                props.onChange(v)
              }}
            />
            {VISIBILITY[v].label}
          </label>
        ))}
      </div>
      <p className="nx-panel-muted">{picked ? 'Saving…' : VISIBILITY[shown].hint}</p>
      {url && !picked && isShared(offering) ? (
        <div className="nx-seen-link">
          <a href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
          <CopyLink url={url} />
        </div>
      ) : null}
    </fieldset>
  )
}
