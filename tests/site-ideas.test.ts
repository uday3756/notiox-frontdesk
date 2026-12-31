import { describe, expect, it } from 'vitest'
import { defaultSiteConfig, SECTION_TYPES, type SiteConfig } from '../src/lib/site-config'
import { matchSections, nearSections, readChoices, readSection, rewritePrompt, sectionPrompt } from '../src/lib/site-ideas'

const site = {
  ...defaultSiteConfig({ ownerSlug: 'a', businessName: 'Bright Path', contactEmail: 'a@b.test' }),
  offerings: [{ id: 'o1', kind: 'class', title: 'Yoga', summary: 'Slow yoga', price: { amount: 1, currency: 'INR', unit: 'class' }, bullets: [], featured: false, action: 'book' }],
} as SiteConfig

describe('finding a section', () => {
  it('shows all of them before anything is typed', () => expect(matchSections('  ')).toEqual(SECTION_TYPES))
  it.each([
    ['about', 'imageText'],
    ['how it', 'timeline'],
    ['testimonials', 'columns'],
    ['discount', 'imageCode'],
    ['phone', 'contact'],
    ['pictu', 'imageText'],
  ])('%s', (typed, type) => expect(matchSections(typed)[0]).toBe(type))
  it.each([
    ['How the first visit works, in 4 steps', 'timeline'],
    ['Three reasons parents choose us', 'columns'],
    ['A short “About me” with space for my photo', 'imageText'],
  ])('knows what is near “%s”', (typed, type) => expect(nearSections(typed)[0]).toBe(type))
  it('says so when nothing is near', () => expect(nearSections('zzz qqq in it')).toEqual([]))
  it('leaves a sentence to the AI', () => expect(matchSections('three reasons parents pick us in winter')).toEqual([]))
})

describe('a section from a sentence', () => {
  it('reads one, with ids of its own', () => {
    const got = readSection({ type: 'timeline', section: { heading: 'How it works', items: [{ id: 'x', title: 'Say hello' }, { title: 'Meet' }] }, note: ' One plan only. ' }, 'steps', site)!
    expect(got.note).toBe('One plan only.')
    expect(got.section).toMatchObject({ type: 'timeline', heading: 'How it works', items: [{ title: 'Say hello' }, { title: 'Meet' }] })
    expect(JSON.stringify(got.section)).not.toContain('"x"')
  })

  it('leaves out what only the owner can give', () => {
    const contact = readSection({ type: 'contact', section: { heading: 'Find us', details: { phone: '+91 1' }, media: { type: 'image', url: 'https://x.test/a.jpg' }, typography: { textColor: '#fff' } } }, 'contact', site)!
    expect(contact.section).toMatchObject({ heading: 'Find us' })
    expect(JSON.stringify(contact.section)).not.toMatch(/\+91|x\.test|#fff/)
    const code = (asked: string) => (readSection({ type: 'imageCode', section: { heading: 'Save', code: 'CALM20' } }, asked, site)!.section as { code: string }).code
    expect(code('a discount code')).toBe('')
    expect(code('discount code CALM20')).toBe('CALM20')
  })

  it('only points at pages and offerings that are there', () => {
    const button = (primaryButton: object) => (readSection({ type: 'cta', section: { heading: 'Go', primaryButton } }, 'x', site)!.section as { primaryButton?: object }).primaryButton
    expect(button({ label: 'Go', kind: 'offering', offeringId: 'o1' })).toEqual({ label: 'Go', kind: 'offering', offeringId: 'o1' })
    expect(button({ label: 'Go', kind: 'offering', offeringId: 'nope' })).toEqual({ label: 'Go', kind: 'contact' })
    expect(button({ label: 'Go', kind: 'url', href: 'javascript:alert(1)' })).toEqual({ label: 'Go', kind: 'contact' })
    expect(readSection({ type: 'offerings', section: { selection: { mode: 'selected', ids: ['nope'] } } }, 'x', site)!.section).toMatchObject({ selection: { mode: 'all', ids: [] } })
  })

  it('has no section for an empty or strange reply', () => {
    for (const reply of [null, {}, { type: '' }, { type: 'map' }, { type: 'timeline', section: {} }, { type: 'columns', section: { columns: [{}] } }]) expect(readSection(reply, 'x', site)).toBeNull()
  })

  it('tells the AI what is there and what was turned down', () => {
    const text = sectionPrompt('Bright Path', site, 'home', { id: 'c', type: 'cta', heading: 'Old one' })
    expect(text).toContain('Yoga (id o1)')
    expect(text).toContain('Top banner')
    expect(text).toContain('Old one')
    expect(sectionPrompt('Bright Path', site, 'home', null)).not.toContain('did not want')
  })
})

describe('other words', () => {
  it('gives up to three that differ from the text', () => {
    expect(readChoices({ choices: ['“Calm minds”', 'Sleep well', 'sleep well now', 'Sleep well', 'x', 'y'] }, 'Sleep well now')).toEqual(['Calm minds', 'Sleep well', 'x'])
    expect(readChoices({ choices: 'no' }, '')).toEqual([])
  })
  it('asks for short ones for a headline, and writes one where there is none', () => {
    const ask = { text: 'Hi', section: 'Top banner', around: '' }
    expect(rewritePrompt('b', { ...ask, field: 'Headline' })).toContain('under 9 words')
    expect(rewritePrompt('b', { ...ask, field: 'Text' })).not.toContain('under 9 words')
    expect(rewritePrompt('b', { ...ask, text: ' ', field: 'Text' })).toContain('There is no text yet')
  })
})
