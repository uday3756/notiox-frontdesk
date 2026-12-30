import { useSyncExternalStore } from 'react'

/** How Front Desk looks on this device. Public pages always keep the plain look. */
export const LOOKS = [
  { id: 'sea', label: 'Sea glass' },
  { id: 'night', label: 'Night water' },
  { id: 'plain', label: 'Plain' },
] as const

export type Look = (typeof LOOKS)[number]['id']

const KEY = 'fd-look'
const CHANGED = 'fd-look-changed'

/** Runs in <head> before the first paint, so a saved look never flashes in late. */
export const LOOK_SCRIPT = `try{var l=localStorage.getItem('${KEY}');if(l==='night'||l==='plain')document.documentElement.dataset.look=l}catch(e){}`

function currentLook(): Look {
  const look = document.documentElement.dataset.look
  return look === 'night' || look === 'plain' ? look : 'sea'
}

export function setLook(look: Look) {
  document.documentElement.dataset.look = look
  try {
    localStorage.setItem(KEY, look)
  } catch {
    // Storage can be blocked. The look still changes until the page is reloaded.
  }
  window.dispatchEvent(new Event(CHANGED))
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange)
  return () => window.removeEventListener(CHANGED, onChange)
}

export function useLook(): Look {
  return useSyncExternalStore(subscribe, currentLook, () => 'sea')
}
