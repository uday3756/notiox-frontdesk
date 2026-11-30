#!/usr/bin/env node
/**
 * Asserts that the Google OAuth redirect URI this app computes for a given
 * deployment matches the list documented for Google Cloud Console.
 *
 *   node scripts/check-google-redirect.mjs
 *   node scripts/check-google-redirect.mjs --json
 *
 * Fails (exit 1) if production resolves to anything outside the allow-list.
 */
import {
  DOCUMENTED_REDIRECT_URIS,
  GOOGLE_CALENDAR_CALLBACK_PATH,
  resolveGoogleRedirectUri,
} from '../src/lib/google-redirect.ts'

const CASES = [
  {
    name: 'Vercel production, no override',
    env: { VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'frontdesk.notiolive.com' },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'Vercel production with protocol in env',
    env: {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'https://frontdesk.notiolive.com/',
    },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'Vercel production pinned by GOOGLE_REDIRECT_URI',
    env: {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'frontdesk.notiolive.com',
      GOOGLE_REDIRECT_URI: 'https://frontdesk.notiolive.com/auth/google-calendar',
    },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'GOOGLE_REDIRECT_URI with bare origin gets the callback path',
    env: { VERCEL_ENV: 'production', GOOGLE_REDIRECT_URI: 'frontdesk.notiolive.com' },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'Junk GOOGLE_REDIRECT_URI is ignored',
    env: {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'frontdesk.notiolive.com',
      GOOGLE_REDIRECT_URI: 'not a url at all',
    },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'Non-https GOOGLE_REDIRECT_URI is ignored',
    env: {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'frontdesk.notiolive.com',
      GOOGLE_REDIRECT_URI: 'http://frontdesk.notiolive.com/auth/google-calendar',
    },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'Local dev without env',
    env: {},
    expect: 'http://localhost:3000/auth/google-calendar',
  },
  {
    name: 'Stale localhost APP_URL does not leak into production',
    env: {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'frontdesk.notiolive.com',
      APP_URL: 'http://localhost:3000',
      VITE_APP_URL: 'http://localhost:3000',
    },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'Production without Vercel domain falls back to APP_URL',
    env: { VERCEL_ENV: 'production', APP_URL: 'https://frontdesk.notiolive.com' },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'Preview uses the branch URL',
    env: {
      VERCEL_ENV: 'preview',
      VERCEL_BRANCH_URL: 'notiox-frontdesk-git-main-uday3756s-projects.vercel.app',
    },
    expect: 'https://notiox-frontdesk-git-main-uday3756s-projects.vercel.app/auth/google-calendar',
  },
  {
    // Copied from the main notiolive.com app, which uses GOOGLE_CALENDAR_* names
    // and points its redirect at the www host. Front Desk must not inherit a
    // redirect pointing at an origin that has no /auth/google-calendar route.
    name: 'Main app GOOGLE_CALENDAR_REDIRECT_URI is overridden by Front Desk GOOGLE_REDIRECT_URI',
    env: {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'frontdesk.notiolive.com',
      GOOGLE_CALENDAR_REDIRECT_URI: 'https://www.notiolive.com/api/auth/google/callback',
      GOOGLE_REDIRECT_URI: 'https://frontdesk.notiolive.com/auth/google-calendar',
    },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
  {
    name: 'Copied GOOGLE_CALENDAR_REDIRECT_URI alone still lands on the Front Desk callback',
    env: {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'frontdesk.notiolive.com',
      GOOGLE_CALENDAR_REDIRECT_URI: 'https://frontdesk.notiolive.com/auth/google-calendar',
    },
    expect: 'https://frontdesk.notiolive.com/auth/google-calendar',
  },
]

const expectedProductionUris = [
  'https://frontdesk.notiolive.com/auth/google-calendar',
  'https://notiox-frontdesk.vercel.app/auth/google-calendar',
  'http://localhost:3000/auth/google-calendar',
]

const failures = []
const results = CASES.map((testCase) => {
  const resolution = resolveGoogleRedirectUri(testCase.env)
  const ok = resolution.redirectUri === testCase.expect
  if (!ok) failures.push(`${testCase.name}: expected ${testCase.expect}, got ${resolution.redirectUri}`)
  return { ...testCase, ...resolution, ok }
})

const documentedOk =
  DOCUMENTED_REDIRECT_URIS.length === expectedProductionUris.length &&
  expectedProductionUris.every((uri) => DOCUMENTED_REDIRECT_URIS.includes(uri))
if (!documentedOk) {
  failures.push(`DOCUMENTED_REDIRECT_URIS drifted from the expected list: ${DOCUMENTED_REDIRECT_URIS.join(', ')}`)
}

const pathOk = DOCUMENTED_REDIRECT_URIS.every((uri) => new URL(uri).pathname === GOOGLE_CALENDAR_CALLBACK_PATH)
if (!pathOk) failures.push(`Every documented URI must use the callback path ${GOOGLE_CALENDAR_CALLBACK_PATH}`)

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ ok: failures.length === 0, failures, results, documented: DOCUMENTED_REDIRECT_URIS }, null, 2))
} else {
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}\n      -> ${r.redirectUri} [${r.source}]`)
    for (const w of r.warnings) console.log(`      warn: ${w}`)
  }
  console.log('\nAuthorized redirect URIs to add in Google Cloud Console:')
  for (const uri of DOCUMENTED_REDIRECT_URIS) console.log(`  ${uri}`)
  if (failures.length) {
    console.error(`\n${failures.length} failure(s):`)
    for (const f of failures) console.error(`  - ${f}`)
  } else {
    console.log('\nAll redirect URI assertions passed.')
  }
}

process.exit(failures.length === 0 ? 0 : 1)
