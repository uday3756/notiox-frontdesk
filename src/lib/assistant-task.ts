export type AssistantTask =
  | { kind: 'offering'; label: string }
  | { kind: 'site'; label: string }

const MUTATE = /\b(create|add|new|make|update|change|edit|rename|delete|remove|build)\b/i

/** Owner requests that change an offering or the website, so the desk can open that page. */
export function assistantTaskFor(text: string, owner: boolean): AssistantTask | null {
  if (!owner) return null
  const ask = text.trim()
  if (!ask || !MUTATE.test(ask)) return null
  if (/\bofferings?\b/i.test(ask) && /\b(create|add|new|make)\b/i.test(ask)) {
    return { kind: 'offering', label: 'Creating an offering' }
  }
  if (
    /\b(pages?|sections?|website|storefront|site|colou?rs?|fonts?|logo|favicon|palette|theme|hero|tagline|pop-?up)\b/i.test(
      ask,
    )
  ) {
    return { kind: 'site', label: 'Updating the website' }
  }
  return null
}
