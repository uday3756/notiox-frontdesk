/**
 * What the builder and the framed website preview say to each other. The website service keeps a copy
 * in `shared/preview.ts`: change both together, and raise the version when an old copy would misread
 * a message.
 */
export const PREVIEW_VERSION = 1

/** What the owner is working on. `part` is a column or a step, `field` the words inside it. */
export type PreviewPick =
  | { kind: 'section'; id: string; part?: string; field?: string }
  | { kind: 'header' | 'footer' | 'popup' }

/** `edit`: clicks select. `look`: the page works as it does for a visitor. `picture`: one section, nothing to click. */
export type PreviewMode = 'edit' | 'look' | 'picture'

export type SectionAct = 'up' | 'down' | 'hide' | 'copy' | 'delete' | 'above' | 'below'

/** Builder to preview: the draft as it is this moment, saved or not. */
export interface PreviewShow {
  nx: 'preview'
  type: 'show'
  site: unknown
  page: string
  mode: PreviewMode
  pick: PreviewPick | null
  /** What the builder calls each section, by id. */
  names: Record<string, string>
  /** How far the frame is scaled down, so the buttons drawn in it stay finger sized. */
  scale: number
  /** Goes up when the picked thing should be brought into view. */
  seek: number
}

/** Preview to builder. */
export type PreviewSays =
  /** The page is there and can be told what to show. */
  | { type: 'ready'; version: number }
  /** It took what it was told, so from now on it follows. A builder it does not know never hears this. */
  | { type: 'following' }
  /** `typing`: the words are being typed in the page, so the builder must leave the cursor there. */
  | { type: 'pick'; pick: PreviewPick | null; typing?: boolean }
  | { type: 'words'; pick: Extract<PreviewPick, { kind: 'section' }>; field: string; index?: number; value: string }
  | { type: 'act'; id: string; act: SectionAct }
  | { type: 'page'; slug: string }
  | { type: 'key'; key: 'undo' | 'redo' | 'escape' }
  | { type: 'problem'; text: string }
