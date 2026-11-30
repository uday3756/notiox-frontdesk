import { useState } from 'react'
import {
  SECTION_HINTS,
  SECTION_LABELS,
  SECTION_TYPES,
  type ColumnBlock,
  type Page,
  type Section,
  type SectionType,
  type SiteConfig,
  type TimelineItem,
} from '~/lib/site-config'

/** What the inspector is editing. `null` means no layer is selected. */
export type Selection =
  | { kind: 'page'; pageSlug: string }
  | { kind: 'section'; pageSlug: string; sectionId: string }
  | { kind: 'timelineItem'; pageSlug: string; sectionId: string; itemId: string }
  | { kind: 'column'; pageSlug: string; sectionId: string; columnId: string }
  | { kind: 'footer' }
  | { kind: 'popup' }

export interface LayerTreeProps {
  site: SiteConfig
  pages: Page[]
  activePageSlug: string
  selection: Selection
  onSelect: (selection: Selection) => void
  onSwitchPage: (slug: string) => void
  onAddSection: (type: SectionType) => void
  onAddPage: () => void
  onRenamePage: (slug: string) => void
  onDeletePage: (slug: string) => void
  onMovePage: (slug: string, direction: -1 | 1) => void
  onMakeHome: (slug: string) => void
  onToggleNav: (slug: string, showInNav: boolean) => void
  onMoveSection: (id: string, direction: -1 | 1) => void
  onRemoveSection: (id: string) => void
  onDuplicateSection: (id: string) => void
  onToggleHidden: (id: string) => void
}

/**
 * Left rail, mirroring the Omnify builder: Settings / Sections / Pages, where
 * each page expands into a layer tree of its sections and their child elements.
 */
export function LayerTree(props: LayerTreeProps) {
  const [tab, setTab] = useState<'sections' | 'pages'>('pages')
  const { site, pages, activePageSlug, selection } = props

  return (
    <div className="nx-rail">
      <div className="nx-rail-tabs" role="tablist" aria-label="Builder panels">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'pages'}
          className={tab === 'pages' ? 'nx-rail-tab nx-rail-tab-active' : 'nx-rail-tab'}
          onClick={() => setTab('pages')}
        >
          Pages
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'sections'}
          className={tab === 'sections' ? 'nx-rail-tab nx-rail-tab-active' : 'nx-rail-tab'}
          onClick={() => setTab('sections')}
        >
          Sections
        </button>
      </div>

      {tab === 'pages' ? (
        <PageTree {...props} />
      ) : (
        <SectionLibrary onAdd={props.onAddSection} />
      )}

      <div className="nx-rail-foot">
        <button
          type="button"
          className={`nx-rail-global ${
            selection.kind === 'footer' ? 'nx-rail-global-active' : ''
          }`}
          onClick={() => props.onSelect({ kind: 'footer' })}
        >
          Footer
        </button>
        <button
          type="button"
          className={`nx-rail-global ${
            selection.kind === 'popup' ? 'nx-rail-global-active' : ''
          }`}
          onClick={() => props.onSelect({ kind: 'popup' })}
        >
          Pop-up
        </button>
      </div>
    </div>
  )
}

function PageTree({
  pages,
  activePageSlug,
  selection,
  onSelect,
  onSwitchPage,
  onAddPage,
  onRenamePage,
  onDeletePage,
  onMovePage,
  onMakeHome,
  onToggleNav,
  onMoveSection,
  onRemoveSection,
  onDuplicateSection,
  onToggleHidden,
}: LayerTreeProps) {
  const [pageMenu, setPageMenu] = useState<string | null>(null)

  return (
    <div className="nx-tree">
      <div className="nx-tree-head">
        <span>Pages — {pages.length}</span>
        <button type="button" className="nx-store-icon-btn" aria-label="Add page" onClick={onAddPage}>
          +
        </button>
      </div>

      <ul className="nx-tree-list">
        {pages.map((page, index) => {
          const isCurrent = page.slug === activePageSlug
          const expanded = isCurrent
          return (
            <li key={page.slug} className="nx-tree-page">
              <div
                className={`nx-tree-row ${isCurrent ? 'nx-tree-row-active' : ''}`}
                onClick={() => {
                  onSwitchPage(page.slug)
                  onSelect({ kind: 'page', pageSlug: page.slug })
                }}
              >
                <button
                  type="button"
                  className="nx-tree-twisty"
                  aria-label={expanded ? 'Collapse page' : 'Expand page'}
                  onClick={(e) => {
                    e.stopPropagation()
                    onSwitchPage(page.slug)
                  }}
                >
                  {expanded ? '▾' : '▸'}
                </button>
                <span className="nx-tree-label">
                  {page.title}
                  {page.isHome ? <em className="nx-tree-badge">Home</em> : null}
                  {!page.showInNav ? <em className="nx-tree-badge">Hidden</em> : null}
                </span>
                <button
                  type="button"
                  className="nx-tree-menu-btn"
                  aria-label={`Page actions for ${page.title}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    setPageMenu(pageMenu === page.slug ? null : page.slug)
                  }}
                >
                  ⋯
                </button>
              </div>

              {pageMenu === page.slug ? (
                <div className="nx-tree-menu">
                  <button type="button" onClick={() => { onRenamePage(page.slug); setPageMenu(null) }}>
                    Rename & change URL
                  </button>
                  <button type="button" onClick={() => { onMovePage(page.slug, -1); setPageMenu(null) }} disabled={index === 0}>
                    Move up
                  </button>
                  <button type="button" onClick={() => { onMovePage(page.slug, 1); setPageMenu(null) }} disabled={index === pages.length - 1}>
                    Move down
                  </button>
                  {!page.isHome ? (
                    <button type="button" onClick={() => { onMakeHome(page.slug); setPageMenu(null) }}>
                      Make home page
                    </button>
                  ) : null}
                  <button type="button" onClick={() => onToggleNav(page.slug, !page.showInNav)}>
                    {page.showInNav ? 'Hide from nav' : 'Show in nav'}
                  </button>
                  <button
                    type="button"
                    className="nx-tree-menu-danger"
                    disabled={pages.length <= 1}
                    onClick={() => { onDeletePage(page.slug); setPageMenu(null) }}
                  >
                    Delete page
                  </button>
                </div>
              ) : null}

              {expanded ? (
                <ul className="nx-tree-children">
                  {page.sections.length === 0 ? (
                    <li className="nx-tree-empty">No sections yet</li>
                  ) : (
                    page.sections.map((section, sectionIndex) => (
                      <SectionLayer
                        key={section.id}
                        section={section}
                        index={sectionIndex}
                        total={page.sections.length}
                        selection={selection}
                        pageSlug={page.slug}
                        onSelect={onSelect}
                        onMoveSection={onMoveSection}
                        onRemoveSection={onRemoveSection}
                        onDuplicateSection={onDuplicateSection}
                        onToggleHidden={onToggleHidden}
                      />
                    ))
                  )}
                </ul>
              ) : null}
            </li>
          )
        })}
      </ul>

      <p className="nx-tree-hint">
        Add sections from <strong>Sections</strong>. Select any layer to open the inspector.
      </p>
    </div>
  )
}

function SectionLayer({
  section,
  index,
  total,
  selection,
  pageSlug,
  onSelect,
  onMoveSection,
  onRemoveSection,
  onDuplicateSection,
  onToggleHidden,
}: {
  section: Section
  index: number
  total: number
  selection: Selection
  pageSlug: string
  onSelect: (selection: Selection) => void
  onMoveSection: (id: string, direction: -1 | 1) => void
  onRemoveSection: (id: string) => void
  onDuplicateSection: (id: string) => void
  onToggleHidden: (id: string) => void
}) {
  const [open, setOpen] = useState(true)
  const selected = selection.kind === 'section' && selection.sectionId === section.id
  const children = childLayers(section)

  return (
    <li className={`nx-tree-layer ${section.hidden ? 'nx-tree-layer-hidden' : ''}`}>
      <div
        className={`nx-tree-row nx-tree-row-child ${selected ? 'nx-tree-row-active' : ''}`}
        onClick={() => onSelect({ kind: 'section', pageSlug, sectionId: section.id })}
      >
        {children.length ? (
          <button
            type="button"
            className="nx-tree-twisty"
            aria-label={open ? 'Collapse section' : 'Expand section'}
            onClick={(e) => {
              e.stopPropagation()
              setOpen(!open)
            }}
          >
            {open ? '▾' : '▸'}
          </button>
        ) : (
          <span className="nx-tree-twisty" aria-hidden />
        )}
        <span className="nx-tree-label">
          <span className="nx-tree-index">{index + 1}</span>
          {SECTION_LABELS[section.type]}
          {section.hidden ? <em className="nx-tree-badge">Hidden</em> : null}
        </span>
      </div>

      {selected ? (
        <div className="nx-tree-layer-actions">
          <button
            type="button"
            className="nx-store-icon-btn"
            aria-label="Move up"
            disabled={index === 0}
            onClick={() => onMoveSection(section.id, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="nx-store-icon-btn"
            aria-label="Move down"
            disabled={index === total - 1}
            onClick={() => onMoveSection(section.id, 1)}
          >
            ↓
          </button>
          <button
            type="button"
            className="nx-store-icon-btn"
            aria-label={section.hidden ? 'Show section' : 'Hide section'}
            onClick={() => onToggleHidden(section.id)}
          >
            {section.hidden ? '◌' : '◉'}
          </button>
          <button
            type="button"
            className="nx-store-icon-btn"
            aria-label="Duplicate section"
            onClick={() => onDuplicateSection(section.id)}
          >
            ⧉
          </button>
          <button
            type="button"
            className="nx-store-icon-btn"
            aria-label="Delete section"
            onClick={() => onRemoveSection(section.id)}
          >
            ✕
          </button>
        </div>
      ) : null}

      {open && children.length ? (
        <ul className="nx-tree-children nx-tree-children-2">
          {children.map((child) => {
            const childSelected =
              (selection.kind === 'timelineItem' && selection.itemId === child.id) ||
              (selection.kind === 'column' && selection.columnId === child.id)
            return (
              <li key={child.id}>
                <div
                  className={`nx-tree-row nx-tree-row-leaf ${
                    childSelected ? 'nx-tree-row-active' : ''
                  }`}
                  onClick={() =>
                    onSelect(
                      child.type === 'column'
                        ? { kind: 'column', pageSlug, sectionId: section.id, columnId: child.id }
                        : {
                            kind: 'timelineItem',
                            pageSlug,
                            sectionId: section.id,
                            itemId: child.id,
                          },
                    )
                  }
                >
                  <span className="nx-tree-twisty" aria-hidden />
                  <span className="nx-tree-label">{child.label}</span>
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}

function childLayers(
  section: Section,
): { id: string; label: string; type: 'column' | 'item' }[] {
  if (section.type === 'columns') {
    return section.columns.map((column: ColumnBlock, index) => ({
      id: column.id,
      label: column.heading || `Column ${index + 1}`,
      type: 'column' as const,
    }))
  }
  if (section.type === 'timeline') {
    return section.items.map((item: TimelineItem, index) => ({
      id: item.id,
      label: item.title || `Step ${index + 1}`,
      type: 'item' as const,
    }))
  }
  return []
}

function SectionLibrary({ onAdd }: { onAdd: (type: SectionType) => void }) {
  return (
    <div className="nx-tree">
      <div className="nx-tree-head">
        <span>Add a section</span>
      </div>
      <ul className="nx-library-list">
        {SECTION_TYPES.map((type) => (
          <li key={type}>
            <button
              type="button"
              className="nx-library-item"
              onClick={() => onAdd(type)}
            >
              <strong>{SECTION_LABELS[type]}</strong>
              <span>{SECTION_HINTS[type]}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
