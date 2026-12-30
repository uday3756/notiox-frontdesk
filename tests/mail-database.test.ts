import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startPretendSupabase } from './helpers/pretend-supabase'

const FILES = [
  'tests/helpers/base-schema.sql',
  'tests/helpers/back-office-tables.sql',
  'supabase/migrations/20261230120000_mail_campaigns.sql',
]
const TABLES = ['mail_opt_outs', 'mail_campaign_people', 'mail_turns', 'fd_email_campaigns']
let supa: Awaited<ReturnType<typeof startPretendSupabase>>
let server: SupabaseClient
let campaign: string

const client = (key: string) => createClient(supa.url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const call = async (name: string, args: Record<string, unknown>) => {
  const { data, error } = await server.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}
const queue = (people: { email: string; name?: string }[], list = 'notiox', id = campaign) =>
  call('mail_queue_people', { p_campaign: id, p_list: list, p_people: people })
const next = (cap = 1000, via = 'notiox', id = campaign) => call('mail_claim_next', { p_campaign: id, p_via: via, p_cap: cap })
const sql = async (text: string, values: unknown[] = []) => (await supa.db.query<any>(text, values)).rows
const random = (n: number) => Array.from({ length: n }, () => ({ email: `${crypto.randomUUID().slice(0, 8)}@example.com` }))

beforeAll(async () => {
  supa = await startPretendSupabase(FILES)
  server = client(supa.serviceKey)
})
afterAll(() => supa.stop())
beforeEach(async () => {
  campaign = crypto.randomUUID()
  await supa.db.exec('truncate public.mail_opt_outs, public.mail_campaign_people, public.mail_turns')
})

describe('the migration', () => {
  it('can be run a second time without harm', async () => {
    const { readFileSync } = await import('node:fs')
    await supa.db.exec(readFileSync(FILES[2]!, 'utf8'))
    expect(await sql(`select 1 from public.email_templates where name = 'Product update'`)).toHaveLength(1)
  })

  it('keeps visitors and signed-in people out of every table and function', async () => {
    const id = await supa.addUser({ email: 'someone@example.com' })
    for (const key of [supa.anonKey, await supa.tokenFor(id)]) {
      const outsider = client(key)
      for (const table of TABLES) {
        const read = await outsider.from(table).select('*').limit(1)
        expect(read.error?.code, `${table} read`).toBe('42501')
        const write = await outsider.from(table).delete().not('ctid', 'is', null)
        expect(write.error?.code, `${table} delete`).toBe('42501')
      }
      const names = (await sql(
        `select proname, proargnames from pg_proc where pronamespace = 'public'::regnamespace and proname like 'mail\\_%'`,
      )) as { proname: string; proargnames: string[] }[]
      expect(names.length).toBeGreaterThan(8)
      for (const { proname, proargnames } of names) {
        const inputs = proargnames.filter((arg) => arg.startsWith('p_'))
        const { error } = await outsider.rpc(proname, Object.fromEntries(inputs.map((arg) => [arg, null])))
        expect(error?.code, proname).toBe('42501')
      }
    }
  })

  it('remembers who an older back office campaign already reached', async () => {
    const [old] = await sql(`insert into public.email_campaigns (title, subject, html_body) values ('t','s','b') returning id`)
    await sql(
      `insert into public.email_campaign_sends (campaign_id, email, status, is_test) values
       ($1, 'Got@Example.com', 'sent', false), ($1, 'got@example.com', 'sent', false),
       ($1, 'failed@example.com', 'failed', false), ($1, 'tester@example.com', 'sent', true)`, [old.id])
    const { readFileSync } = await import('node:fs')
    await supa.db.exec(readFileSync(FILES[2]!, 'utf8'))
    await queue([{ email: 'got@example.com' }, { email: 'failed@example.com' }, { email: 'tester@example.com' }], 'notiox', old.id)
    expect((await next(9, 'notiox', old.id)).email).toBe('failed@example.com')
    expect((await next(9, 'notiox', old.id)).email).toBe('tester@example.com')
    expect((await next(9, 'notiox', old.id)).state).toBe('busy')
  })
})

describe('a campaign line-up', () => {
  it('has each person once, in the given order, however often they are added', async () => {
    expect(await queue([{ email: ' Asha@Example.com ', name: 'Asha' }, { email: 'ben@example.com' }, { email: 'asha@example.com' }])).toBe(2)
    expect(await queue([{ email: 'ben@example.com' }, { email: 'cy@example.com' }, { email: '' }])).toBe(1)
    const seen = [await next(), await next(), await next(), await next()]
    expect(seen.map((s) => s.email ?? s.state)).toEqual(['asha@example.com', 'ben@example.com', 'cy@example.com', 'busy'])
    expect(seen[0].name).toBe('Asha')
  })

  it('never hands out the same person twice, even to requests at the same moment', async () => {
    const people = random(30)
    await queue(people)
    const got = await Promise.all(Array.from({ length: 40 }, () => next()))
    const emails = got.filter((g) => g.state === 'person').map((g) => g.email)
    expect([...emails].sort()).toEqual(people.map((p) => p.email).sort())
  })

  it('puts a person back only while they are being sent', async () => {
    await queue([{ email: 'asha@example.com' }])
    const { id } = await next()
    expect(await call('mail_settle', { p_id: id, p_status: 'waiting' })).toBe(true)
    expect((await next()).id).toBe(id)
    expect(await call('mail_settle', { p_id: id, p_status: 'sent' })).toBe(true)
    expect(await call('mail_settle', { p_id: id, p_status: 'waiting' })).toBe(false)
    expect((await next()).state).toBe('done')
  })

  it('never resends to a person whose send was cut off', async () => {
    await queue([{ email: 'asha@example.com' }])
    await next()
    expect((await next()).state).toBe('busy')
    await sql(`update public.mail_campaign_people set claimed_at = now() - interval '6 minutes'`)
    expect((await next()).state).toBe('done')
    expect(await call('mail_campaign_counts', { p_campaigns: [campaign] })).toEqual([
      { campaign_id: campaign, status: 'unsure', people: 1 },
    ])
  })
})

describe('opt-outs', () => {
  it.each([
    ['this list', 'desk:1', true],
    ['everything', '*', true],
    ['another list', 'desk:2', false],
  ])('%s', async (_name, stopped, skipped) => {
    await queue([{ email: 'Asha@example.com' }, { email: 'ben@example.com' }], 'desk:1')
    await server.from('mail_opt_outs').insert({ email: 'asha@example.com', list: stopped })
    expect((await next()).email).toBe(skipped ? 'ben@example.com' : 'asha@example.com')
    const test = await call('mail_claim_test', {
      p_campaign: campaign, p_list: 'desk:1', p_email: 'ASHA@example.com', p_via: 'own', p_cap: 9,
    })
    expect(test.state).toBe(skipped ? 'opted_out' : 'person')
  })
})

describe('the daily limit', () => {
  it('counts every campaign, tests included, but not an owner’s own mailbox or people put back', async () => {
    const other = crypto.randomUUID()
    await queue(random(5))
    await queue(random(5), 'desk:1', other)
    expect((await next(3)).state).toBe('person')
    expect((await next(3, 'own', other)).state).toBe('person')
    expect((await next(3, 'notiox', other)).state).toBe('person')
    const back = await next(3)
    await call('mail_settle', { p_id: back.id, p_status: 'waiting' })
    const test = { p_campaign: campaign, p_list: 'notiox', p_email: 'me@example.com', p_via: 'notiox', p_cap: 3 }
    expect((await call('mail_claim_test', test)).state).toBe('person')
    expect((await next(3)).state).toBe('full')
    expect((await call('mail_claim_test', test)).state).toBe('full')
    expect((await next(3, 'own', other)).state).toBe('person')
    expect((await next(4)).state).toBe('person')
  })

  it('says when there is room again, and then goes on', async () => {
    await queue(random(4))
    for (let i = 0; i < 3; i += 1) await next(3)
    // The three went out 23, 22 and 21 hours ago.
    await sql(`with r as (select id, row_number() over (order by seq) as n from public.mail_campaign_people where claimed_at is not null)
               update public.mail_campaign_people p set claimed_at = now() - make_interval(hours => (24 - r.n)::int) from r where r.id = p.id`)
    const full = await next(3)
    expect(full.state).toBe('full')
    expect(Math.round((Date.parse(full.until) - Date.now()) / 3_600_000)).toBe(1)
    await sql(`update public.mail_campaign_people set claimed_at = claimed_at - interval '61 minutes' where claimed_at is not null`)
    expect((await next(3)).state).toBe('person')
  })

  it('zero stops all campaign mail', async () => {
    await queue(random(1))
    expect((await next(0)).state).toBe('full')
  })
})

describe('waiting before asking again', () => {
  const turn = (key: string, wait: number, max: number) => call('mail_take_turn', { p_key: key, p_wait_seconds: wait, p_max_per_day: max })

  it('gives one yes to many requests at the same moment', async () => {
    const answers = await Promise.all(Array.from({ length: 12 }, () => turn('a', 60, 10)))
    expect(answers.filter(Boolean)).toHaveLength(1)
    expect(await turn('b', 60, 10)).toBe(true)
  })

  it('opens again after the wait, up to a daily number', async () => {
    const answers = []
    for (let i = 0; i < 5; i += 1) {
      answers.push(await turn('a', 60, 3))
      await sql(`update public.mail_turns set last_at = last_at - interval '61 seconds'`)
    }
    expect(answers).toEqual([true, true, true, false, false])
    await sql(`update public.mail_turns set day_started_at = now() - interval '25 hours'`)
    expect(await turn('a', 60, 3)).toBe(true)
  })

  it('clears old entries', async () => {
    await turn('old', 0, 9)
    await sql(`update public.mail_turns set last_at = now() - interval '3 days'`)
    await turn('new', 0, 9)
    expect(await sql('select key from public.mail_turns')).toEqual([{ key: 'new' }])
  })
})

describe('looking up a login', () => {
  it('finds only a usable login and changes nothing', async () => {
    const id = await supa.addUser({ email: 'owner@example.com', app: { a: 1 } })
    await supa.addUser({ email: 'banned@example.com' })
    await sql(`update auth.users set banned_until = now() + interval '9 years' where email = 'banned@example.com'`)
    const before = await sql('select count(*)::int as n from auth.users')
    expect(await call('mail_find_login', { p_email: ' Owner@Example.com ' })).toEqual([{ user_id: id, app_metadata: { a: 1 } }])
    expect(await call('mail_find_login', { p_email: 'banned@example.com' })).toEqual([])
    expect(await call('mail_find_login', { p_email: 'nobody@example.com' })).toEqual([])
    expect(await sql('select count(*)::int as n from auth.users')).toEqual(before)
  })
})
