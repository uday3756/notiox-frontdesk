/**
 * Unsaved New/Edit offering forms. Kept for this browser tab only, so closing the
 * form, changing page or reloading does not lose what the owner typed.
 */

import type { IdeaPart, OfferingIdea } from '~/lib/offering-idea'

const PREFIX = 'fd-offering-draft:'

type Stored<T> = {
  /** `updated_at` of the offering being edited, or '' for a new one. */
  base: string
  values: T
}

export const offeringDraftKey = (userId: string, offeringId: string | null) =>
  `${PREFIX}${userId}:${offeringId ?? 'new'}`

/** The sentence box on the Offerings page: what was typed, and the offering it became. */
export type KeptIdea = {
  /** Id it is saved under, so pressing twice makes one offering. */
  id: string
  words: string
  idea: OfferingIdea | null
  guessed: IdeaPart[]
  note: string
}

export const ideaDraftKey = (userId: string) => offeringDraftKey(userId, 'idea')

/** Null when there is no draft, or the offering was saved elsewhere since it was typed. */
export function loadOfferingDraft<T>(key: string, base: string): T | null {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(key) || 'null') as Stored<T> | null
    return stored && stored.base === base ? stored.values : null
  } catch {
    return null
  }
}

export function hasOfferingDraft(key: string) {
  try {
    return window.sessionStorage.getItem(key) !== null
  } catch {
    return false
  }
}

export function saveOfferingDraft<T>(key: string, base: string, values: T) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ base, values } satisfies Stored<T>))
  } catch {
    /* Storage is full or blocked: the form still works, it just cannot be restored. */
  }
}

export function clearOfferingDraft(key: string) {
  try {
    window.sessionStorage.removeItem(key)
  } catch {
    /* nothing stored */
  }
}

/** On sign-out: the next person at this browser must not find someone else's text. */
export function clearAllOfferingDrafts() {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(PREFIX)) window.sessionStorage.removeItem(key)
    }
  } catch {
    /* nothing stored */
  }
}
