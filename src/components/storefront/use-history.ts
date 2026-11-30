import { useCallback, useMemo, useRef, useState } from 'react'

export interface HistoryOptions {
  /** How many past states to keep. Older ones fall off the bottom. */
  limit?: number
  /**
   * Mutations that arrive within this window of the previous one are folded into a
   * single undo step, so typing a sentence is one undo rather than thirty.
   */
  coalesceMs?: number
}

export interface History<T> {
  present: T
  set: (next: T | ((current: T) => T), options?: { coalesceKey?: string }) => void
  /** Replace without recording a step — for loading from the server. */
  reset: (next: T) => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  undoDepth: number
  redoDepth: number
}

interface Stacks<T> {
  past: T[]
  present: T
  future: T[]
}

/**
 * Undo/redo over immutable snapshots. The storefront document is one JSON value, so
 * a stack of whole documents is both simpler and more reliable than inverse patches:
 * undo can never drift out of sync with the document it is undoing.
 *
 * All three stacks live in ONE state value. Undo and redo move a snapshot between
 * them, and a state updater must stay pure — doing that in two separate `setState`
 * calls (each moving its own stack) makes React re-invoke the updater and pushes the
 * same snapshot twice, so redo silently needs two clicks. One transition avoids it.
 */
export function useHistory<T>(initial: T, options: HistoryOptions = {}): History<T> {
  const limit = options.limit ?? 60
  const coalesceMs = options.coalesceMs ?? 600

  const [stacks, setStacks] = useState<Stacks<T>>({
    past: [],
    present: initial,
    future: [],
  })

  // Coalescing reads the previous key and timestamp inside the updater, so they are
  // refs rather than state: changing them must not trigger a render.
  const lastKeyRef = useRef<string | null>(null)
  const lastAtRef = useRef(0)

  const set = useCallback(
    (next: T | ((current: T) => T), setOptions?: { coalesceKey?: string }) => {
      const now = Date.now()
      const key = setOptions?.coalesceKey ?? null
      const coalesce =
        key !== null && key === lastKeyRef.current && now - lastAtRef.current < coalesceMs
      lastKeyRef.current = key
      lastAtRef.current = now

      setStacks((current) => {
        const nextValue =
          typeof next === 'function' ? (next as (current: T) => T)(current.present) : next
        if (Object.is(current.present, nextValue)) return current

        const past = coalesce ? current.past : [...current.past, current.present]
        return {
          past: past.length > limit ? past.slice(past.length - limit) : past,
          present: nextValue,
          // Any new edit invalidates the redo branch.
          future: [],
        }
      })
    },
    [coalesceMs, limit],
  )

  const reset = useCallback((next: T) => {
    lastKeyRef.current = null
    lastAtRef.current = 0
    setStacks({ past: [], present: next, future: [] })
  }, [])

  const undo = useCallback(() => {
    // A gesture that starts after an undo must not coalesce into the step before it.
    lastKeyRef.current = null
    setStacks((current) => {
      if (!current.past.length) return current
      const previous = current.past[current.past.length - 1]!
      return {
        past: current.past.slice(0, -1),
        present: previous,
        future: [current.present, ...current.future],
      }
    })
  }, [])

  const redo = useCallback(() => {
    lastKeyRef.current = null
    setStacks((current) => {
      if (!current.future.length) return current
      const next = current.future[0]!
      const past = [...current.past, current.present]
      return {
        past: past.length > limit ? past.slice(past.length - limit) : past,
        present: next,
        future: current.future.slice(1),
      }
    })
  }, [limit])

  return useMemo(
    () => ({
      present: stacks.present,
      set,
      reset,
      undo,
      redo,
      canUndo: stacks.past.length > 0,
      canRedo: stacks.future.length > 0,
      undoDepth: stacks.past.length,
      redoDepth: stacks.future.length,
    }),
    [stacks, set, reset, undo, redo],
  )
}
