import { useState } from 'react'
import { CopyLink } from '~/components/CopyLink'
import { Icon, IconBtn, MenuPop, Pop, type MenuItem } from '~/components/storefront/bits'
import { DEVICES, type Device } from '~/components/storefront/preview'
import type { SiteDraft } from '~/components/storefront/use-site-draft'
import { siteWarnings, type SiteChange } from '~/lib/site-changes'
import { sortedPages, type Page, type SiteConfig } from '~/lib/site-config'
import type { SitePick } from '~/lib/site-edit'

/* ---------------- pages ---------------- */

export function PagePicker({ site, page, onOpen, onDetails, onAdd }: { site: SiteConfig; page: Page; onOpen: (slug: string) => void; onDetails: (slug: string) => void; onAdd: (title: string) => void }) {
  return (
    <Pop
      className="nx-sb-page-btn"
      popClass="nx-sb-pages"
      button={
        <>
          <Icon name="page" />
          <span>
            <span className="nx-sb-page-word">Page: </span>
            {page.title}
          </span>
          <Icon name="down" />
        </>
      }
    >
      {(close) => (
        <PageList
          site={site}
          page={page}
          onOpen={(slug) => {
            close()
            onOpen(slug)
          }}
          onDetails={(slug) => {
            close()
            onDetails(slug)
          }}
          onAdd={(title) => {
            close()
            onAdd(title)
          }}
        />
      )}
    </Pop>
  )
}

function PageList({ site, page, onOpen, onDetails, onAdd }: Parameters<typeof PagePicker>[0]) {
  const [adding, setAdding] = useState(false)
  return (
    <>
      <ul aria-label="Pages">
        {sortedPages(site).map((p) => (
          <li key={p.slug}>
            <button type="button" aria-current={p.slug === page.slug || undefined} onClick={() => onOpen(p.slug)}>
              <strong>{p.title}</strong>
              <span>{[p.isHome ? 'Home page' : `/${p.slug}`, p.showInNav ? '' : 'Not in the menu'].filter(Boolean).join(' · ')}</span>
            </button>
            <IconBtn icon="gear" label={`Name, address and Google words of ${p.title}`} onClick={() => onDetails(p.slug)} />
          </li>
        ))}
      </ul>
      {adding ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onAdd(String(new FormData(e.currentTarget).get('title') ?? ''))
          }}
        >
          <label className="nx-label" htmlFor="nx-sb-new-page">
            Name of the new page
          </label>
          <input id="nx-sb-new-page" className="nx-input" name="title" maxLength={60} placeholder="Services" autoFocus required />
          <button type="submit" className="nx-btn nx-btn-primary">
            Add page
          </button>
        </form>
      ) : (
        <button type="button" className="nx-sb-add" onClick={() => setAdding(true)}>
          <Icon name="plus" /> Add page
        </button>
      )}
    </>
  )
}

/* ---------------- publishing ---------------- */

const count = (n: number) => (n === 1 ? '1 change' : `${n} changes`)

function Lines({ rows, onPick }: { rows: SiteChange[]; onPick: (at: SitePick) => void }) {
  return (
    <ul>
      {rows.map((row, i) => (
        <li key={`${i}${row.text}`}>
          <button type="button" onClick={() => onPick(row.at)}>
            {row.text}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Says what will go live, and asks. Nothing is published without the button in here. */
function PublishPanel({ draft, publicUrl, onPick, close }: { draft: SiteDraft; publicUrl: string; onPick: (at: SitePick) => void; close: () => void }) {
  const [problem, setProblem] = useState('')
  const [done, setDone] = useState(false)
  const warnings = siteWarnings(draft.site)
  const pick = (at: SitePick) => {
    close()
    onPick(at)
  }

  if (done && !draft.changes.length) {
    return (
      <div className="nx-sb-publish" role="status">
        <img src="/dolphin/happy.webp" alt="" width={96} height={96} />
        <h2>Your website is live</h2>
        <p>{publicUrl.replace(/^https?:\/\//, '')}</p>
        <div className="nx-sb-publish-foot">
          <CopyLink url={publicUrl} />
          <a className="nx-btn nx-btn-primary" href={publicUrl} target="_blank" rel="noreferrer">
            Open it
          </a>
        </div>
      </div>
    )
  }

  const again = Boolean(draft.publishedAt)
  const nothing = Boolean(draft.live) && !draft.changes.length
  return (
    <div className="nx-sb-publish">
      <h2>{nothing ? 'Everything is live' : !again ? 'Put your website online' : draft.live ? `${count(draft.changes.length)} will go live` : 'Publish your website again'}</h2>
      {nothing ? <p>Visitors see the same as you do here.</p> : null}
      {!again ? <p>It has never been published. Everyone with the link will be able to see it.</p> : null}
      {draft.changes.length ? <Lines rows={draft.changes} onPick={pick} /> : null}
      {warnings.length && !nothing ? (
        <div className="nx-sb-worth">
          <h3>Worth a look first</h3>
          <Lines rows={warnings} onPick={pick} />
        </div>
      ) : null}
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="nx-sb-publish-foot">
        <button type="button" className="nx-btn nx-btn-ghost" onClick={close}>
          Keep editing
        </button>
        {nothing ? null : (
          <button
            type="button"
            className="nx-btn nx-btn-primary"
            disabled={draft.busy !== null}
            onClick={async () => {
              setProblem('')
              try {
                if (await draft.publish()) setDone(true)
              } catch (e) {
                setProblem(e instanceof Error ? e.message : 'It was not published. Try again.')
              }
            }}
          >
            {draft.busy === 'publish' ? 'Publishing…' : 'Publish now'}
          </button>
        )}
      </div>
    </div>
  )
}

/* ---------------- the bar ---------------- */

export function TopBar({
  draft,
  page,
  device,
  onDevice,
  looking,
  onLook,
  settingsOpen,
  publicUrl,
  more,
  onOpenPage,
  onPick,
  onAddPage,
  onSave,
  onUndo,
  onRedo,
}: {
  draft: SiteDraft
  page: Page
  device: Device
  onDevice: (device: Device) => void
  looking: boolean
  onLook: () => void
  settingsOpen: boolean
  publicUrl: string
  more: MenuItem[]
  onOpenPage: (slug: string) => void
  onPick: (pick: SitePick) => void
  onAddPage: (title: string) => void
  onSave: () => void
  onUndo: () => void
  onRedo: () => void
}) {
  const changes = draft.changes.length
  return (
    <div className="nx-sb-bar">
      <div className="nx-sb-bar-start">
        <PagePicker site={draft.site} page={page} onOpen={onOpenPage} onDetails={(slug) => onPick({ kind: 'page', page: slug })} onAdd={onAddPage} />
        <button type="button" className="nx-btn nx-btn-ghost nx-sb-settings-btn" aria-pressed={settingsOpen} onClick={() => onPick({ kind: 'settings' })}>
          <Icon name="gear" />
          <span>Site settings</span>
        </button>
      </div>

      <div className="nx-sb-bar-mid">
        <div className="nx-sb-devices" role="group" aria-label="Show it as on a">
          {DEVICES.map((d) => (
            <IconBtn key={d.id} icon={d.id} label={d.label} pressed={device === d.id} onClick={() => onDevice(d.id)} />
          ))}
        </div>
        <IconBtn icon="look" label={looking ? 'Back to editing' : 'See it as a visitor'} pressed={looking} onClick={onLook} />
        <span className="nx-sb-gap" />
        <IconBtn icon="undo" label={draft.undoWhat ? `Undo: ${draft.undoWhat}` : 'Undo'} disabled={!draft.undoWhat} onClick={onUndo} />
        <IconBtn icon="redo" label={draft.redoWhat ? `Redo: ${draft.redoWhat}` : 'Redo'} disabled={!draft.redoWhat} onClick={onRedo} />
      </div>

      <div className="nx-sb-bar-end">
        <span className="nx-sb-state" role="status">
          {!draft.publishedAt ? 'Not published yet' : !draft.live ? 'Published before' : changes ? `${count(changes)} not live` : 'Everything is live'}
        </span>
        <button type="button" className="nx-btn nx-btn-ghost" disabled={!draft.dirty || draft.busy !== null} onClick={onSave}>
          {draft.busy === 'save' ? 'Saving…' : draft.dirty ? 'Save draft' : 'Draft saved'}
        </button>
        <Pop className="nx-btn nx-btn-primary" popClass="nx-sb-publish-pop" align="right" button="Publish">
          {(close) => <PublishPanel draft={draft} publicUrl={publicUrl} onPick={onPick} close={close} />}
        </Pop>
        <MenuPop label="More for this website" items={more} />
      </div>
    </div>
  )
}
