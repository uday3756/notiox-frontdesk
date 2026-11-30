/**
 * Storefront builder checks — run with `npx tsx scripts/check-storefront.ts`.
 *
 * Covers the pure logic the builder leans on: the change diff that drives the
 * "N unpublished changes" pill and the Site History summary, plus the v2
 * normaliser holding still for documents the builder did not touch.
 *
 * There is no test runner in this repo; this is a plain script with assertions so
 * it can run in CI or by hand without adding a dependency.
 */
import assert from 'node:assert/strict'
import { deepEqual, diffSiteConfig, sectionLabel, summariseChanges } from '../src/lib/site-diff.ts'
import {
  defaultSection,
  defaultSiteConfig,
  sanitizeSiteConfig,
  type SiteConfig,
} from '../src/lib/site-config.ts'

let checks = 0

function check(name: string, fn: () => void) {
  fn()
  checks += 1
  process.stdout.write(`  ok  ${name}\n`)
}

const options = {
  ownerSlug: 'verde-studio',
  businessName: 'Verde Studio',
  contactEmail: 'hi@verde.test',
}

function freshSite(): SiteConfig {
  return sanitizeSiteConfig(defaultSiteConfig(options), options)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/* ------------------------------------------------------------------ */
/* deepEqual                                                           */
/* ------------------------------------------------------------------ */

check('deepEqual: key order does not matter', () => {
  assert.equal(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 }), true)
})

check('deepEqual: nested arrays compare element-wise', () => {
  assert.equal(deepEqual({ a: [{ x: 1 }] }, { a: [{ x: 1 }] }), true)
  assert.equal(deepEqual({ a: [{ x: 1 }] }, { a: [{ x: 2 }] }), false)
})

check('deepEqual: undefined keys are ignored on both sides', () => {
  assert.equal(deepEqual({ a: 1, b: undefined }, { a: 1 }), true)
  assert.equal(deepEqual({ a: 1 }, { a: 1, b: undefined }), true)
})

check('deepEqual: null and a missing key are different', () => {
  assert.equal(deepEqual({ a: null }, { a: 1 }), false)
  assert.equal(deepEqual({ a: null }, {}), false)
})

check('deepEqual: array length is part of equality', () => {
  assert.equal(deepEqual([1, 2], [1, 2, 3]), false)
})

/* ------------------------------------------------------------------ */
/* Diffing                                                             */
/* ------------------------------------------------------------------ */

check('diff: an unchanged document produces no changes', () => {
  const site = freshSite()
  assert.deepEqual(diffSiteConfig(site, clone(site)), [])
})

check('diff: no baseline reports the site as created', () => {
  const changes = diffSiteConfig(null, freshSite())
  assert.equal(changes.length, 1)
  assert.equal(changes[0]!.kind, 'added')
  assert.equal(changes[0]!.scope, 'site')
})

check('diff: editing one hero title is exactly one section change', () => {
  const before = freshSite()
  const after = clone(before)
  const hero = after.pages[0]!.sections.find((s) => s.type === 'hero')
  assert.ok(hero && hero.type === 'hero')
  hero.title = 'A brand new headline'

  const changes = diffSiteConfig(before, after)
  assert.equal(changes.length, 1, JSON.stringify(changes, null, 2))
  assert.equal(changes[0]!.scope, 'section')
  assert.equal(changes[0]!.kind, 'edited')
  assert.equal(changes[0]!.sectionId, hero.id)
  assert.equal(changes[0]!.pageSlug, before.pages[0]!.slug)
})

check('diff: adding a section reports it against its page', () => {
  const before = freshSite()
  const after = clone(before)
  after.pages[0]!.sections.push(defaultSection('cta', 'cta-test'))

  const added = diffSiteConfig(before, after).filter((c) => c.kind === 'added')
  assert.equal(added.length, 1)
  assert.equal(added[0]!.sectionId, 'cta-test')
  assert.equal(added[0]!.pageTitle, before.pages[0]!.title)
})

check('diff: hiding a section is reported as hidden, not edited', () => {
  const before = freshSite()
  const after = clone(before)
  const hero = after.pages[0]!.sections.find((s) => s.type === 'hero')!
  hero.hidden = true

  const changes = diffSiteConfig(before, after)
  assert.equal(changes.length, 1)
  assert.equal(changes[0]!.kind, 'hidden')
})

check('diff: reordering sections is one change, not N edits', () => {
  const before = freshSite()
  const after = clone(before)
  after.pages[0]!.sections.reverse()

  const changes = diffSiteConfig(before, after)
  assert.equal(changes.length, 1, JSON.stringify(changes, null, 2))
  assert.equal(changes[0]!.kind, 'reordered')
  assert.equal(changes[0]!.detail, 'Section order')
})

check('diff: a page rename reports the new title and the old one', () => {
  const before = freshSite()
  const after = clone(before)
  const contact = { ...after.pages[0]!, slug: 'contact', title: 'Contact', isHome: false, order: 1 }
  after.pages.push(contact)
  const base = diffSiteConfig(before, after)
  assert.equal(base.filter((c) => c.kind === 'added').length, 1)

  const renamed = clone(after)
  renamed.pages[1]!.title = 'Talk to us'
  const changes = diffSiteConfig(after, renamed)
  assert.equal(changes.length, 1)
  assert.equal(changes[0]!.kind, 'renamed')
  assert.match(changes[0]!.detail!, /Contact/)
})

check('diff: deleting a page reports removal', () => {
  const before = freshSite()
  const after = clone(before)
  const extra = { ...after.pages[0]!, slug: 'about', title: 'About', isHome: false, order: 1 }
  after.pages.push(extra)

  const changes = diffSiteConfig(after, before)
  assert.equal(changes.filter((c) => c.kind === 'removed' && c.scope === 'page').length, 1)
})

check('diff: changing the theme is a site-level change', () => {
  const before = freshSite()
  const after = clone(before)
  after.theme = { id: 'clinic' }

  const changes = diffSiteConfig(before, after)
  assert.equal(changes.length, 1)
  assert.equal(changes[0]!.scope, 'site')
  assert.equal(changes[0]!.label, 'Site design')
})

check('diff: moving the home page is a landing-page change', () => {
  const before = freshSite()
  const after = clone(before)
  after.pages.push({
    slug: 'about',
    title: 'About',
    order: 1,
    isHome: false,
    showInNav: true,
    sections: [],
  })
  const withAbout = after
  const moved = clone(withAbout)
  moved.pages = moved.pages.map((page) => ({ ...page, isHome: page.slug === 'about' }))

  const changes = diffSiteConfig(withAbout, moved)
  const landing = changes.find((c) => c.label === 'Landing page')
  assert.ok(landing, JSON.stringify(changes, null, 2))
})

check('diff: the popup is a site-level change', () => {
  const before = freshSite()
  const after = clone(before)
  after.popup = { ...after.popup!, enabled: true, title: 'Come back soon' }

  const changes = diffSiteConfig(before, after)
  assert.equal(changes.length, 1)
  assert.equal(changes[0]!.label, 'Popup')
})

/* ------------------------------------------------------------------ */
/* Labels + summary                                                    */
/* ------------------------------------------------------------------ */

check('label: a section uses its heading, then its type', () => {
  const cta = defaultSection('cta', 'cta-1') as Extract<
    ReturnType<typeof defaultSection>,
    { type: 'cta' }
  >
  assert.equal(sectionLabel(cta), cta.heading.slice(0, 40))

  const blank = { ...cta, heading: '' }
  assert.equal(sectionLabel(blank as typeof cta), 'Call to action')
})

check('label: a long heading is truncated, not wrapped', () => {
  const cta = defaultSection('cta', 'cta-2') as Extract<
    ReturnType<typeof defaultSection>,
    { type: 'cta' }
  >
  const long = { ...cta, heading: 'x'.repeat(120) }
  const label = sectionLabel(long as typeof cta)
  assert.ok(label.length <= 41, label)
  assert.ok(label.endsWith('…'))
})

check('summary: reads like the Omnify save-point line', () => {
  const summary = summariseChanges([
    { key: 'a', scope: 'section', kind: 'edited', label: 'Hero' },
    { key: 'b', scope: 'site', kind: 'edited', label: 'Footer' },
  ])
  assert.equal(summary, '2 changes · Hero, Footer')
})

check('summary: one change is singular', () => {
  const summary = summariseChanges([
    { key: 'a', scope: 'section', kind: 'edited', label: 'Hero' },
  ])
  assert.equal(summary, '1 change · Hero')
})

check('summary: no changes says so', () => {
  assert.equal(summariseChanges([]), 'No changes')
})

/* ------------------------------------------------------------------ */
/* Normaliser stability                                                */
/* ------------------------------------------------------------------ */

check('normalise: a fresh site survives a round trip unchanged', () => {
  const site = freshSite()
  const again = sanitizeSiteConfig(clone(site), options)
  assert.deepEqual(again, site)
})

check('normalise: every section type round-trips', () => {
  const base = freshSite()
  const site = clone(base)
  site.pages[0]!.sections = [
    'hero',
    'offerings',
    'category',
    'timeline',
    'cta',
    'columns',
    'imageText',
    'contact',
  ].map((type) => defaultSection(type as never))

  const clean = sanitizeSiteConfig(site, options)
  assert.equal(clean.pages[0]!.sections.length, 8)
  assert.deepEqual(sanitizeSiteConfig(clone(clean), options), clean)
})

check('normalise: garbage in does not throw and yields a valid site', () => {
  const clean = sanitizeSiteConfig({ pages: 'nope', offerings: [null] }, options)
  assert.equal(clean.version, 2)
  assert.ok(clean.pages.length >= 1)
  assert.equal(clean.pages.filter((page) => page.isHome).length, 1)
})

process.stdout.write(`\n${checks} checks passed\n`)
