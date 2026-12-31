import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Icon, IconBtn, MenuPop } from '~/components/storefront/bits'
import { sectionName, type Page, type Section, type SiteConfig } from '~/lib/site-config'
import { MAX_COLUMNS, type SitePick } from '~/lib/site-edit'
import type { SectionAct } from '~/lib/preview-link'

/** The first words of it, so two of the same kind can be told apart. */
const firstWords = (s: Section) => (s.type === 'hero' ? s.title : 'heading' in s ? (s.heading ?? '') : '').replace(/\s+/g, ' ').trim()

const partsOf = (s: Section): { id: string; name: string }[] =>
  s.type === 'timeline'
    ? s.items.map((item, i) => ({ id: item.id, name: item.title || `Step ${i + 1}` }))
    : s.type === 'columns'
      ? s.columns.map((c, i) => ({ id: c.id, name: c.heading || `Column ${i + 1}` }))
      : []

export function SectionList({
  site,
  page,
  pick,
  onPick,
  onAct,
  onMove,
  onRename,
  onAdd,
  onAddPart,
}: {
  site: SiteConfig
  page: Page
  pick: SitePick
  onPick: (pick: SitePick) => void
  onAct: (id: string, act: SectionAct) => void
  onMove: (id: string, to: number) => void
  onRename: (id: string, label: string) => void
  onAdd: () => void
  onAddPart: (id: string) => void
}) {
  const list = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<{ id: string; from: number; to: number } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  const { sections } = page

  const say = (section: Section, to: number) => setSaid(`${sectionName(section)} is number ${to + 1} of ${sections.length} now.`)

  /** The place the dragged row would take: past every row whose middle the pointer has passed. */
  const placeAt = (y: number, from: number) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(':scope > li') ?? [])]
    const past = rows.filter((row, i) => {
      const at = row.getBoundingClientRect()
      return i !== from && y > at.top + at.height / 2
    }).length
    return Math.min(past, rows.length - 1)
  }

  const grab = (e: PointerEvent<HTMLButtonElement>, section: Section, from: number) => {
    if (e.button) return
    e.preventDefault()
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ id: section.id, from, to: from })
  }
  const pull = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag) return
    const pane = list.current?.closest<HTMLElement>('.nx-sb-left')
    const at = pane?.getBoundingClientRect()
    if (pane && at) pane.scrollTop += e.clientY < at.top + 40 ? -10 : e.clientY > at.bottom - 40 ? 10 : 0
    const to = placeAt(e.clientY, drag.from)
    if (to !== drag.to) setDrag({ ...drag, to })
  }
  const drop = (section: Section) => {
    if (drag && drag.to !== drag.from) {
      onMove(section.id, drag.to)
      say(section, drag.to)
    }
    setDrag(null)
  }
  const nudge = (e: KeyboardEvent, section: Section, index: number) => {
    if (e.key === 'Escape') return setDrag(null)
    const to = index + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0)
    if (to === index || to < 0 || to >= sections.length) return
    e.preventDefault()
    onMove(section.id, to)
    say(section, to)
  }

  const global = (kind: 'header' | 'footer' | 'popup', name: string, hint: string) => (
    <button type="button" className="nx-sb-global" aria-current={pick.kind === kind || undefined} onClick={() => onPick({ kind })}>
      <strong>{name}</strong>
      <span>{hint}</span>
    </button>
  )

  return (
    <div className="nx-sb-list">
      <h2>Top of every page</h2>
      {global('header', 'Header', site.business.name)}

      <h2>
        {page.title}
        <IconBtn icon="gear" label={`Name, address and Google words of ${page.title}`} pressed={pick.kind === 'page'} onClick={() => onPick({ kind: 'page', page: page.slug })} />
      </h2>
      {sections.length ? null : <p className="nx-sb-hint">This page is empty. Add its first section.</p>}
      <ol ref={list} aria-label={`Sections on ${page.title}`} data-dragging={drag ? true : undefined}>
        {sections.map((section, index) => {
          const name = sectionName(section)
          const words = firstWords(section)
          const picked = pick.kind === 'section' && pick.id === section.id
          const parts = picked ? partsOf(section) : []
          const line = drag && drag.to !== drag.from && drag.to === index ? (drag.to > drag.from ? 'below' : 'above') : undefined
          return (
            <li key={section.id} data-picked={picked || undefined} data-off={section.hidden || undefined} data-held={drag?.id === section.id || undefined} data-line={line}>
              <div className="nx-sb-row">
                <button
                  type="button"
                  className="nx-sb-grip"
                  aria-label={`Move ${name}. Number ${index + 1} of ${sections.length}. Use the up and down keys, or drag.`}
                  title="Drag to move"
                  onPointerDown={(e) => grab(e, section, index)}
                  onPointerMove={pull}
                  onPointerUp={() => drop(section)}
                  onPointerCancel={() => setDrag(null)}
                  onKeyDown={(e) => nudge(e, section, index)}
                >
                  <Icon name="grip" />
                </button>
                {renaming === section.id ? (
                  <input
                    className="nx-input"
                    aria-label={`New name for ${name}`}
                    defaultValue={name}
                    maxLength={60}
                    ref={(el) => {
                      if (el && !el.dataset.on) {
                        el.dataset.on = ''
                        el.focus()
                        el.select()
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        e.currentTarget.value = name
                        e.currentTarget.blur()
                      }
                    }}
                    onBlur={(e) => {
                      if (e.currentTarget.value.trim() !== name) onRename(section.id, e.currentTarget.value)
                      setRenaming(null)
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="nx-sb-name"
                    aria-current={(picked && !(pick.kind === 'section' && pick.part)) || undefined}
                    onClick={() => onPick({ kind: 'section', page: page.slug, id: section.id })}
                    onDoubleClick={() => setRenaming(section.id)}
                  >
                    <strong>{name}</strong>
                    {section.hidden ? <span>Hidden</span> : words && words !== name ? <span>{words}</span> : null}
                  </button>
                )}
                <IconBtn icon={section.hidden ? 'hidden' : 'look'} label={`${section.hidden ? 'Show' : 'Hide'} ${name}`} onClick={() => onAct(section.id, 'hide')} />
                <MenuPop
                  label={`More for ${name}`}
                  items={[
                    { label: 'Rename', onPick: () => setRenaming(section.id) },
                    { label: 'Move up', disabled: index === 0, onPick: () => onAct(section.id, 'up') },
                    { label: 'Move down', disabled: index === sections.length - 1, onPick: () => onAct(section.id, 'down') },
                    { label: 'Add a section above', onPick: () => onAct(section.id, 'above') },
                    { label: 'Add a section below', onPick: () => onAct(section.id, 'below') },
                    { label: 'Duplicate', onPick: () => onAct(section.id, 'copy') },
                    { label: section.hidden ? 'Show' : 'Hide', onPick: () => onAct(section.id, 'hide') },
                    { label: 'Delete', danger: true, onPick: () => onAct(section.id, 'delete') },
                  ]}
                />
              </div>
              {parts.length ? (
                <ul className="nx-sb-parts" aria-label={`Inside ${name}`}>
                  {parts.map((part) => (
                    <li key={part.id}>
                      <button
                        type="button"
                        aria-current={(pick.kind === 'section' && pick.part === part.id) || undefined}
                        onClick={() => onPick({ kind: 'section', page: page.slug, id: section.id, part: part.id })}
                      >
                        {part.name}
                      </button>
                    </li>
                  ))}
                  {section.type === 'timeline' || (section.type === 'columns' && section.columns.length < MAX_COLUMNS) ? (
                    <li>
                      <button type="button" onClick={() => onAddPart(section.id)}>
                        <Icon name="plus" /> {section.type === 'timeline' ? 'Add a step' : 'Add a column'}
                      </button>
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </li>
          )
        })}
      </ol>
      <button type="button" className="nx-sb-add" onClick={onAdd}>
        <Icon name="plus" /> Add section
      </button>

      <h2>Bottom of every page</h2>
      {global('footer', 'Footer', site.footer?.note || 'Links and contact details')}
      {global('popup', 'Pop-up', site.popup?.enabled ? 'On' : 'Off')}
      <p className="nx-sb-sr" aria-live="polite">
        {said}
      </p>
    </div>
  )
}
