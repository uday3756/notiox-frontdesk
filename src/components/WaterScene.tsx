import type { CSSProperties } from 'react'
import { useFinishedJobs } from '~/lib/today-store'

/** How far the water can rise before it reaches the menu. */
const FULL = 5

/** The sea behind the glass panels. Decoration only: it rises a little with every job done on Today. */
export function WaterScene() {
  const risen = Math.min(useFinishedJobs(), FULL)
  return (
    <div className="nx-scene" aria-hidden="true" style={{ '--sea-up': risen } as CSSProperties}>
      <i className="nx-scene-sun" />
      <i className="nx-scene-ray" />
      <div className="nx-scene-sea">
        <svg viewBox="0 0 1200 800" preserveAspectRatio="none">
          <path fill="var(--sea-1)" d={wave(18, 16)} />
        </svg>
        <img className="nx-scene-dolphin" src="/dolphin/calm.png" alt="" width={225} height={342} decoding="async" />
        <svg viewBox="0 0 1200 800" preserveAspectRatio="none">
          <path fill="var(--sea-2)" d={wave(40, -14)} />
          <path fill="var(--sea-3)" d={wave(82, 12)} />
        </svg>
      </div>
    </div>
  )
}

/** A row of eight even waves, `y` from the top, filled down to the bottom. */
function wave(y: number, height: number) {
  const crests = Array.from({ length: 8 }, (_, i) => `q75 ${i % 2 ? height : -height} 150 0`)
  return `M0 ${y}${crests.join('')}V900H0z`
}
