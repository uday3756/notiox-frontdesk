import { describe, expect, it } from 'vitest'
import { change, redo, settle, startHistory, undo, type SiteHistory } from '../src/lib/site-history'
import { changeWords, same, siteChanges, siteWarnings, typedPath } from '../src/lib/site-changes'
import { defaultSection, defaultSiteConfig, normalizeSection, sanitizeSiteConfig, sectionName, type SiteConfig } from '../src/lib/site-config'
import {
  addPage,
  addPart,
  copySection,
  findSection,
  insertSection,
  makeHome,
  movePage,
  movePart,
  moveSection,
  patchSection,
  removePage,
  removePart,
  removeSection,
  setHidden,
  setPageAddress,
  setWords,
} from '../src/lib/site-edit'

const start = (): SiteConfig => defaultSiteConfig({ ownerSlug: 'bright-path', businessName: 'Bright Path', contactEmail: 'hello@example.com' })
const withSteps = () => insertSection(start(), 'home', defaultSection('timeline', 'steps'), 2)
const words = (before: SiteConfig, after: SiteConfig) => siteChanges(before, after).map((c) => c.text)
const title = (site: SiteConfig, text: string) => patchSection(site, 'home', 'hero-1', { title: text })

describe('undo and redo', () => {
  const type = (h: SiteHistory, letters: string, from: number) =>
    [...letters].reduce((now, _, i) => change(now, title(now.now, letters.slice(0, i + 1)), from + i * 100), h)

  it('joins letters typed in one go into one step', () => {
    const site = start()
    const h = type(startHistory(site), 'Calm minds', 1000)
    expect(h.past).toHaveLength(1)
    expect(h.past[0]!.what).toBe('“Top banner” on Home: words')
    expect(undo(h).now).toBe(site)
    expect(redo(undo(h)).now).toBe(h.now)
  })

  it('starts a new step after a pause, and in another field', () => {
    let h = type(startHistory(start()), 'Calm', 1000)
    h = change(h, title(h.now, 'Calm minds'), 9000)
    expect(h.past).toHaveLength(2)
    h = change(h, patchSection(h.now, 'home', 'hero-1', { subtitle: 'x' }), 9100)
    expect(h.past).toHaveLength(3)
  })

  it('never joins clicks', () => {
    let h = change(startHistory(start()), setHidden(start(), 'home', 'hero-1', true), 1000)
    h = change(h, setHidden(h.now, 'home', 'hero-1', false), 1100)
    expect(h.past).toHaveLength(2)
  })

  it('drops a step that was typed back to what it was', () => {
    const site = start()
    const was = (findSection(site, 'home', 'hero-1') as { title: string }).title
    let h = change(startHistory(site), title(site, `${was}!`), 1000)
    h = change(h, title(h.now, was), 1200)
    expect(h.past).toHaveLength(0)
  })

  it('forgets redo after a new change', () => {
    const h = change(startHistory(start()), title(start(), 'A'), 1000)
    expect(change(undo(h), title(start(), 'B'), 9000).future).toHaveLength(0)
  })

  it('still goes back after saving', () => {
    const site = start()
    const h = change(startHistory(site), title(site, '  Calm  '), 1000)
    const tidy = title(site, 'Calm')
    const saved = settle(h, h.now, tidy)
    expect(saved.now).toBe(tidy)
    expect(undo(saved).now).toBe(site)
  })

  it('keeps what was typed while a save was on its way', () => {
    const h = change(startHistory(start()), title(start(), 'Calm'), 1000)
    const sent = h.now
    const later = change(h, title(h.now, 'Calm minds'), 1100)
    expect(settle(later, sent, title(start(), 'Calm')).now).toBe(later.now)
  })
})

describe('what is different', () => {
  it('sees no difference between empty and never set', () => {
    expect(same({ a: 1, b: '' }, { a: 1 })).toBe(true)
    expect(same({ a: 1, b: undefined }, { b: null, a: 1 })).toBe(true)
    expect(same({ a: [] }, {})).toBe(true)
    expect(same({ showPrice: false }, {})).toBe(false)
    expect(words(start(), start())).toEqual([])
  })

  it('names the section, the page and what changed in it', () => {
    const site = withSteps()
    let next = title(site, 'Calm minds')
    next = patchSection(next, 'home', 'hero-1', { media: { type: 'image', url: 'https://x.test/a.jpg', alt: '' } })
    next = patchSection(next, 'home', 'offerings-1', { columns: 2 } as never)
    next = patchSection(next, 'home', 'steps', { label: 'Our way', typography: { align: 'center' } })
    expect(words(site, next)).toEqual([
      '“Top banner” on Home: words and picture or video',
      '“Offerings” on Home: layout',
      '“Our way” on Home: text style and colours',
    ])
  })

  it('tells about sections that came, went, hid or moved', () => {
    const site = withSteps()
    expect(words(site, insertSection(site, 'home', defaultSection('cta', 'cta-1'), 0))).toEqual(['New on Home: “Call to action”'])
    expect(words(site, removeSection(site, 'home', 'steps'))).toEqual(['“Steps or timeline” is gone from Home'])
    expect(words(site, setHidden(site, 'home', 'steps', true))).toEqual(['“Steps or timeline” on Home is hidden'])
    expect(words(site, moveSection(site, 'home', 'steps', 0))).toEqual(['Sections on Home are in a new order'])
  })

  it('tells about pages', () => {
    const { site, slug } = addPage(start(), 'About me')
    expect(slug).toBe('about-me')
    expect(words(start(), site)).toEqual(['New page “About me”'])
    expect(words(site, removePage(site, slug))).toEqual(['Page “About me” is gone'])
    expect(words(site, makeHome(site, slug))).toEqual(['“About me” is the home page now'])
    expect(words(site, movePage(site, slug, -1))).toEqual(['The menu is in a new order'])
    expect(words(site, setPageAddress(site, slug, 'me').site)).toEqual(['Page “About me”: address'])
  })

  it('leaves the names only the owner sees out of what goes live', () => {
    const next = patchSection(start(), 'home', 'hero-1', { label: 'Welcome' })
    expect(words(start(), next)).toEqual([])
    expect(changeWords(start(), next)).toBe('“Welcome” on Home: its name')
  })

  it('tells about offerings, colours and the pop-up', () => {
    const offering = { id: 'o1', kind: 'class', title: 'Yoga', summary: 'x', price: { amount: 1, currency: 'INR', unit: 'class' }, bullets: [], featured: false, action: 'book' } as const
    const site = start()
    const next = { ...site, offerings: [offering], theme: { id: 'clinic' }, popup: { ...site.popup!, enabled: true } } as unknown as SiteConfig
    expect(words(site, next)).toEqual(['Colours, fonts or theme', 'The pop-up is on', 'Offerings: “Yoga” added'])
  })

  it('finds the one typed thing', () => {
    expect(typedPath(start(), title(start(), 'x'))).toBe('.pages.0.sections.0.title')
    expect(typedPath(start(), setHidden(start(), 'home', 'hero-1', true))).toBe('')
    expect(typedPath(start(), { ...title(start(), 'x'), faviconUrl: 'y' })).toBe('')
  })
})

describe('worth a look before it goes live', () => {
  it('is quiet when all is well', () => expect(siteWarnings(start())).toEqual([]))

  it('finds an empty headline and buttons that go nowhere', () => {
    let site = title(start(), ' ')
    site = patchSection(site, 'home', 'hero-1', {
      primaryButton: { label: 'More', kind: 'page', pageSlug: 'gone' },
      secondaryButton: { label: 'Shop', kind: 'url', href: 'https://' },
    } as never)
    expect(siteWarnings(site).map((w) => w.text)).toEqual([
      'The headline in “Top banner” on Home is empty. It will say “Welcome”.',
      'The button “More” in “Top banner” on Home goes to a page that is gone, so it will open the home page.',
      'The button “Shop” in “Top banner” on Home has no web address yet.',
    ])
    expect(siteWarnings(setHidden(site, 'home', 'hero-1', true))).toEqual([])
  })

  it('finds what the AI left to fill in', () => {
    const made = { id: 'c', type: 'columns', heading: 'Why us', columns: [{ id: 'c1', heading: '[Reason one]', media: { type: 'image', url: 'https://x.test/[a].jpg' } }, { id: 'c2', heading: 'Open 7 days [2]', body: '[One or two short sentences on why people choose you.]' }] } as never
    const site = insertSection(start(), 'home', made, 1)
    expect(siteWarnings(site).map((w) => w.text)).toEqual(['“Columns” on Home still has a gap to fill: [Reason one], and 1 more.'])
    expect(siteWarnings(setHidden(site, 'home', 'c', true))).toEqual([])
  })
})

describe('edits', () => {
  it('changes the address of a page and every button that goes there', () => {
    let { site } = addPage(start(), 'Prices')
    site = patchSection(site, 'home', 'hero-1', { primaryButton: { label: 'See', kind: 'page', pageSlug: 'prices' } } as never)
    site = insertSection(site, 'home', { id: 'c', type: 'columns', columns: [{ id: 'c1', button: { label: 'See', kind: 'page', pageSlug: 'prices' } }] }, 1)
    const { site: next, slug } = setPageAddress(site, 'prices', 'What it costs')
    expect(slug).toBe('what-it-costs')
    expect(JSON.stringify(next)).not.toContain('"prices"')
    expect(siteWarnings(next)).toEqual([])
    expect(setPageAddress(next, 'what-it-costs', 'home').slug).toBe('home-2')
  })

  it('copies a section with ids of its own', () => {
    const { site, id } = copySection(withSteps(), 'home', 'steps')!
    const page = site.pages[0]!
    expect(page.sections.map((s) => s.id)).toEqual(['hero-1', 'offerings-1', 'steps', id])
    const [a, b] = [findSection(site, 'home', 'steps'), findSection(site, 'home', id)] as [{ items: { id: string }[] }, { items: { id: string }[] }]
    expect(a.items.some((i) => b.items.some((j) => j.id === i.id))).toBe(false)
  })

  it('adds, moves and takes out steps, but never the last one', () => {
    const { site, part } = addPart(withSteps(), 'home', 'steps')!
    const items = (s: SiteConfig) => (findSection(s, 'home', 'steps') as { items: { id: string }[] }).items.map((i) => i.id)
    expect(items(site).at(-1)).toBe(part)
    expect(items(movePart(site, 'home', 'steps', part, -1))[1]).toBe(part)
    const one = items(site).slice(0, 2).reduce((s, id) => removePart(s, 'home', 'steps', id), site)
    expect(items(one)).toEqual([part])
    expect(removePart(one, 'home', 'steps', part)).toBe(one)
  })

  it('stops at three columns', () => {
    const site = insertSection(start(), 'home', defaultSection('columns', 'c'), 0)
    const three = addPart(site, 'home', 'c')!.site
    expect(addPart(three, 'home', 'c')).toBeNull()
  })

  it('makes the first page home when home goes, and keeps the last page', () => {
    const { site } = addPage(start(), 'About')
    expect(removePage(site, 'home').pages).toMatchObject([{ slug: 'about', isHome: true, order: 0 }])
    expect(removePage(start(), 'home').pages).toHaveLength(1)
  })

  it('takes words typed in the preview, and nothing else', () => {
    const site = withSteps()
    const hero = (s: SiteConfig) => findSection(s, 'home', 'hero-1') as unknown as Record<string, unknown>
    expect(hero(setWords(site, 'home', { id: 'hero-1' }, 'title', undefined, 'Hi'))).toMatchObject({ title: 'Hi' })
    expect(hero(setWords(site, 'home', { id: 'hero-1' }, 'primaryButton.label', undefined, 'Join'))).toMatchObject({ primaryButton: { label: 'Join', kind: 'contact' } })
    for (const field of ['id', 'type', 'primaryButton.href', 'media', 'secondaryButton.label', '__proto__']) {
      expect(setWords(site, 'home', { id: 'hero-1' }, field, undefined, 'x')).toBe(site)
    }
    const step = (findSection(site, 'home', 'steps') as { items: { id: string }[] }).items[0]!.id
    expect(findSection(setWords(site, 'home', { id: 'steps', part: step }, 'title', undefined, 'Say hello'), 'home', 'steps')).toMatchObject({ items: [{ title: 'Say hello' }, {}] })
    const listed = patchSection(site, 'home', 'hero-1', { highlights: ['a', 'b'] } as never)
    expect(hero(setWords(listed, 'home', { id: 'hero-1' }, 'highlights', 1, 'c')).highlights).toEqual(['a', 'c'])
    expect(setWords(listed, 'home', { id: 'hero-1' }, 'highlights', 5, 'c')).toBe(listed)
  })

  it('keeps the name the owner gave a section', () => {
    const site = patchSection(start(), 'home', 'hero-1', { label: ' Welcome ' })
    const clean = sanitizeSiteConfig(site, { ownerSlug: 'bright-path', businessName: 'x', contactEmail: '' })
    expect(sectionName(findSection(clean, 'home', 'hero-1')!)).toBe('Welcome')
    expect(sectionName(normalizeSection({ type: 'cta' }, 'a'))).toBe('Call to action')
  })
})
