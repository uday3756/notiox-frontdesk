import { useCallback, useEffect, useRef, useState } from 'react'
import { useBin } from '~/components/BinProvider'
import { BIN_DAYS, binView, putPartBack, removedSiteParts, siteSectionIds, type BinView, type SitePart } from '~/lib/bin'
import { getAccessToken } from '~/lib/session'
import { applyLiveSiteDraft, liveSiteDraft, savedSiteDraft } from '~/lib/site-draft-bridge'
import { deleteForGood, listBin } from '~/server/bin'

const DAY = 86_400_000

function agoWords(iso: string) {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(new Date()) - start(new Date(iso))) / DAY)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

function leftWords(iso: string) {
  const left = Math.max(1, Math.ceil((Date.parse(iso) + BIN_DAYS * DAY - Date.now()) / DAY))
  return left === 1 ? 'last day' : `${left} days left`
}

const whenWords = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

/** Deleted from the open website draft, but not saved yet, so not in the Bin on the server. */
type Unsaved = { view: BinView; part: SitePart }

function unsavedParts(): Unsaved[] {
  const live = liveSiteDraft()
  const saved = savedSiteDraft()
  if (!live || !saved) return []
  return removedSiteParts(saved, live).map((part, i) => ({
    part,
    view: binView({ id: `unsaved-${i}-${part.kind}`, deleted_at: new Date().toISOString(), item: part }),
  }))
}

export function BinDrawer() {
  const bin = useBin()
  const [entries, setEntries] = useState<BinView[] | null>(null)
  const [unsaved, setUnsaved] = useState<Unsaved[]>([])
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  /** The entry, or 'all', waiting for a second yes before it is gone for good. */
  const [sure, setSure] = useState<string | null>(null)
  const box = useRef<HTMLElement>(null)
  const { setOpen } = bin

  const load = useCallback(async () => {
    try {
      const accessToken = (await getAccessToken()) || undefined
      const { entries: rows } = await listBin({ data: { accessToken } })
      const live = liveSiteDraft()
      const there = live ? siteSectionIds(live) : null
      setEntries(there ? rows.filter((r) => !r.sectionIds?.some((id) => there.has(id))) : rows)
      setUnsaved(unsavedParts())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The Bin did not open. Try again.')
    }
  }, [])

  useEffect(() => {
    void load()
    const from = document.activeElement as HTMLElement | null
    box.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      from?.focus?.()
    }
  }, [load, setOpen])

  async function run(id: string, action: () => Promise<string>) {
    setBusy(id)
    setNote(null)
    setError(null)
    try {
      const said = await action()
      await load()
      setNote(said)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'It did not work. Try again.')
    } finally {
      setBusy(null)
      setSure(null)
      // The button that was pressed is gone now.
      box.current?.focus()
    }
  }

  const back = (view: BinView) => run(view.id, async () => (await bin.bringBack(view.id)).note)
  const backUnsaved = ({ view, part }: Unsaved) =>
    run(view.id, async () => {
      const live = liveSiteDraft()
      const next = live && putPartBack(live, part, true)
      if (next) applyLiveSiteDraft(next.site)
      return `“${view.title}” is back.`
    })
  const gone = (ids: string[], id: string, said: string) =>
    run(id, async () => {
      const accessToken = (await getAccessToken()) || undefined
      await deleteForGood({ data: { accessToken, ids } })
      return said
    })

  const ask = (id: string, label: string, ids: string[], said: string, short: string) =>
    sure === id ? (
      <span className="nx-bin-sure" role="group" aria-label={label}>
        <button type="button" className="nx-btn nx-btn-danger" disabled={busy !== null} onClick={() => void gone(ids, id, said)}>
          {busy === id ? 'Deleting…' : 'Yes, delete for good'}
        </button>
        <button type="button" className="nx-btn nx-btn-ghost" autoFocus disabled={busy !== null} onClick={() => setSure(null)}>
          Keep
        </button>
      </span>
    ) : (
      <button type="button" className="nx-bin-gone" aria-label={label} disabled={busy !== null} onClick={() => setSure(id)}>
        {short}
      </button>
    )

  const row = (view: BinView, when: string, restore: () => void, forGood: boolean) => (
    <li key={view.id} className="nx-bin-row">
      <div>
        <strong>{view.title}</strong>
        <small>
          {view.detail}
          {view.startsAt ? `, ${whenWords(view.startsAt)}` : ''}
        </small>
        <small>{when}</small>
      </div>
      <div className="nx-bin-actions">
        <button type="button" className="nx-btn nx-btn-primary" aria-label={`Bring back ${view.title}`} disabled={busy !== null} onClick={restore}>
          {busy === view.id && sure !== view.id ? 'Bringing it back…' : 'Bring back'}
        </button>
        {forGood ? ask(view.id, `Delete ${view.title} for good`, [view.id], `“${view.title}” is gone for good.`, 'Delete for good') : null}
      </div>
    </li>
  )

  const empty = entries && !entries.length && !unsaved.length

  return (
    <aside ref={box} className="nx-off-drawer nx-bin" role="dialog" aria-labelledby="nx-bin-title" tabIndex={-1}>
      <div className="nx-off-drawer-head">
        <strong id="nx-bin-title">Bin</strong>
        <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <div className="nx-bin-body">
        <p className="nx-panel-muted">What you delete waits here for {BIN_DAYS} days. After that it is gone for good.</p>
        <p className="nx-bin-note" role="status">
          {note}
        </p>
        {error ? <div className="nx-callout">{error}</div> : null}
        {!entries && !error ? <p className="nx-panel-muted">Opening the Bin…</p> : null}
        {empty ? (
          <div className="nx-bin-empty">
            <img src="/dolphin/head-happy.webp" alt="" width={72} height={72} />
            <p>The Bin is empty.</p>
          </div>
        ) : null}
        {unsaved.length || entries?.length ? (
          <ul className="nx-bin-list">
            {unsaved.map((u) => row(u.view, 'Deleted from your open draft, not saved yet', () => void backUnsaved(u), false))}
            {entries?.map((v) => row(v, `Deleted ${agoWords(v.deletedAt)} · ${leftWords(v.deletedAt)}`, () => void back(v), true))}
          </ul>
        ) : null}
        {entries && entries.length > 1 ? (
          <div className="nx-bin-foot">{ask('all', 'Empty the Bin', entries.map((e) => e.id), 'The Bin is empty now.', 'Empty the Bin')}</div>
        ) : null}
      </div>
    </aside>
  )
}
