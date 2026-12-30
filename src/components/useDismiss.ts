import { useEffect, type RefObject } from 'react'

/** Closes an open menu on Esc or a press outside it. Esc puts focus back on the button. */
export function useDismiss(open: boolean, close: () => void, root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      // Handled here, so a panel open behind the menu stays open.
      e.preventDefault()
      close()
      root.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus()
    }
    function onDown(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [open, close, root])
}
