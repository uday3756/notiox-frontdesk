import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openMailbox, sendMail } from '~/server/smtp'
import { header, readable, startPretendMailServer, type Answer, type Stage } from './helpers/pretend-mail-server'

const MAILBOX = 'notiohelp@notiolive.com'
const PASS = `pretend-${Math.random().toString(36).slice(2)}`
let server: Awaited<ReturnType<typeof startPretendMailServer>>
let printed: string[]

beforeEach(async () => {
  server = await startPretendMailServer({ user: MAILBOX, pass: PASS })
  vi.stubEnv('SMTP_HOST', '127.0.0.1')
  vi.stubEnv('SMTP_PORT', String(server.port))
  vi.stubEnv('SMTP_USER', MAILBOX)
  vi.stubEnv('SMTP_PASS', PASS)
  vi.stubEnv('MAIL_FROM_ACCOUNTS', '')
  vi.stubEnv('MAIL_FROM_UPDATES', '')
  printed = []
  for (const kind of ['error', 'warn', 'log', 'info'] as const) {
    vi.spyOn(console, kind).mockImplementation((...args) => void printed.push(args.join(' ')))
  }
})

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await server.stop()
})

const mail = { to: 'asha@example.com', subject: 'Hello', html: '<p>Hi Asha</p>' }

describe('who an email is from', () => {
  it.each(['help', 'accounts', 'updates'] as const)('%s falls back to the help mailbox', async (from) => {
    expect(await sendMail({ ...mail, from })).toMatchObject({ ok: true })
    expect(server.caught).toHaveLength(1)
    expect(server.caught[0]).toMatchObject({ from: MAILBOX, to: [mail.to], signedInAs: MAILBOX })
    expect(header(server.caught[0]!.raw, 'From')).toBe('NotioX <notiohelp@notiolive.com>')
    expect(readable(server.caught[0]!.raw)).toContain('Hi Asha')
  })

  it.each([
    ['accounts', 'MAIL_FROM_ACCOUNTS', 'accounts@notiolive.com', 'accounts@notiolive.com'],
    ['updates', 'MAIL_FROM_UPDATES', 'updates@notiolive.com', 'updates@notiolive.com'],
    ['updates', 'MAIL_FROM_UPDATES', '"NotioX <updates@notiolive.com>"', 'updates@notiolive.com'],
    ['updates', 'MAIL_FROM_UPDATES', 'not an address', MAILBOX],
    ['updates', 'MAIL_FROM_UPDATES', 'updates@another-company.com', MAILBOX],
    ['updates', 'MAIL_FROM_UPDATES', 'updates@sub.notiolive.com', MAILBOX],
    ['accounts', 'MAIL_FROM_UPDATES', 'updates@notiolive.com', MAILBOX],
  ] as const)('%s with %s=%s', async (from, name, value, address) => {
    vi.stubEnv(name, value)
    await sendMail({ ...mail, from })
    expect(server.caught[0]).toMatchObject({ from: address, signedInAs: MAILBOX })
    expect(header(server.caught[0]!.raw, 'From')).toBe(`NotioX <${address}>`)
  })
})

describe('a sender name that was not created yet', () => {
  const ALIAS = 'updates@notiolive.com'
  const steps = ['from', 'to', 'data'] as const
  const replies = [
    `553 5.7.1 <${ALIAS}>: Sender address rejected: not owned by user ${MAILBOX}`,
    '553 not owned by user',
    '550 5.7.1 Sender not allowed',
  ]
  const cases = steps.flatMap((step) => replies.map((reply) => [step, reply] as const))

  /** Servers differ in the step where they refuse a sender. Also counts how often each one is tried. */
  function refuseAlias(at: Stage, reply: string, person?: string) {
    const tried: string[] = []
    server.answer((stage, value) => {
      if (stage === 'from') tried.push(value)
      const refused = tried.at(-1) === ALIAS && (!person || value === person)
      return stage === at && refused ? reply : undefined
    })
    return tried
  }

  beforeEach(() => void vi.stubEnv('MAIL_FROM_UPDATES', ALIAS))

  it.each(cases)('refused at "%s" with "%s": sent once more from the mailbox', async (step, reply) => {
    const tried = refuseAlias(step, reply)
    expect(await sendMail({ ...mail, from: 'updates' })).toMatchObject({ ok: true })
    expect(tried).toEqual([ALIAS, MAILBOX])
    expect(server.caught).toHaveLength(1)
    expect(server.caught[0]).toMatchObject({ from: MAILBOX, to: [mail.to] })
    expect(header(server.caught[0]!.raw, 'From')).toBe('NotioX <notiohelp@notiolive.com>')
  })

  it.each(steps)('refused at "%s": the name is only tried once in a batch', async (step) => {
    const tried = refuseAlias(step, replies[0]!)
    const box = openMailbox({ from: 'updates' })
    const people = Array.from({ length: 5 }, (_, i) => `p${i}@example.com`)
    for (const to of people) expect(await box.send({ ...mail, to })).toMatchObject({ ok: true })
    box.close()
    expect(server.caught.map((m) => m.to[0])).toEqual(people)
    expect(tried.filter((name) => name === ALIAS)).toHaveLength(1)
  })

  it('one bad address does not cost the others the sender name', async () => {
    server.answer((stage, value) =>
      stage === 'to' && value === 'p1@example.com' ? '550 5.1.1 User unknown' : undefined,
    )
    const box = openMailbox({ from: 'updates' })
    const results = []
    for (let i = 0; i < 4; i += 1) results.push(await box.send({ ...mail, to: `p${i}@example.com` }))
    box.close()
    expect(results.map((r) => (r.ok ? 'sent' : r.why))).toEqual(['sent', 'address', 'sent', 'sent'])
    expect(server.caught.map((m) => [m.to[0], m.from])).toEqual([
      ['p0@example.com', ALIAS],
      ['p2@example.com', ALIAS],
      ['p3@example.com', ALIAS],
    ])
  })

  it.each(steps)('gives up after the second try when "%s" is refused for both', async (step) => {
    const tried: string[] = []
    server.answer((stage, value) => {
      if (stage === 'from') tried.push(value)
      return stage === step ? '550 5.7.1 Not allowed' : undefined
    })
    expect(await sendMail({ ...mail, from: 'updates' })).toMatchObject({ ok: false, why: 'mailbox' })
    expect(tried).toEqual([ALIAS, MAILBOX])
    expect(server.caught).toHaveLength(0)
  })

  it.each<[string, Stage, string, string]>([
    ['told to come back later', 'from', '451 4.7.1 Try again later', 'mailbox'],
    ['sending limit reached', 'to', '451 4.7.1 Ratelimit exceeded', 'mailbox'],
    ['the message itself is refused', 'end', '553 5.7.1 Rejected', 'mailbox'],
    ['the line is cut after the message went over', 'end', 'drop', 'unsure'],
  ])('does not try again when %s', async (_name, step, reply, why) => {
    const tried = refuseAlias(step, reply)
    expect(await sendMail({ ...mail, from: 'updates' })).toMatchObject({ ok: false, why })
    expect(tried).toEqual([ALIAS])
  })

  it('does not try again when the mailbox itself is refused', async () => {
    let tries = 0
    server.answer((stage) => {
      if (stage !== 'from') return undefined
      tries += 1
      return '553 5.7.1 Sender address rejected'
    })
    expect(await sendMail({ ...mail, from: 'help' })).toMatchObject({ ok: false, why: 'mailbox' })
    expect(tries).toBe(1)
  })
})

describe("an owner's own mailbox", () => {
  it('is named, with the way out, when it is the one that fails', async () => {
    const own = { host: '127.0.0.1', port: 1, secure: false, user: 'coach@example.org', pass: 'x', from: '' }
    const mine = await sendMail({ ...mail, from: 'updates', own })
    expect(mine).toMatchObject({ ok: false, why: 'mailbox', error: expect.stringMatching(/coach@example\.org.*Settings.*clear it/) })
    vi.stubEnv('SMTP_PORT', '1')
    const notiox = await sendMail({ ...mail, from: 'updates' })
    expect(notiox.ok ? '' : notiox.error).not.toMatch(/Settings/)
  })

  it('is used, with its own name, when it is saved', async () => {
    const theirs = await startPretendMailServer({ user: 'coach@example.org', pass: 'abcdefgh' })
    const own = {
      host: '127.0.0.1',
      port: theirs.port,
      secure: false,
      user: 'coach@example.org',
      pass: 'abcd efgh',
      from: 'Coach Ravi <coach@example.org>',
    }
    const result = await sendMail({ ...mail, from: 'updates', own })
    await theirs.stop()
    expect(result).toMatchObject({ ok: true })
    expect(server.caught).toHaveLength(0)
    expect(theirs.caught[0]).toMatchObject({ from: 'coach@example.org', signedInAs: 'coach@example.org' })
    expect(header(theirs.caught[0]!.raw, 'From')).toBe('Coach Ravi <coach@example.org>')
  })

  it('is ignored while it is only half filled in', async () => {
    const own = { host: '127.0.0.1', port: 1, secure: false, user: 'coach@example.org', pass: '', from: '' }
    const box = openMailbox({ from: 'updates', own })
    expect(box.via).toBe('notiox')
    box.close()
  })
})

describe('when an email does not go out', () => {
  const refuse =
    (at: string, reply: string): Answer =>
    (stage) =>
      stage === at ? reply : undefined

  it.each<[string, Answer, string]>([
    ['no such person', refuse('to', '550 5.1.1 <asha@example.com>: Recipient address rejected: User unknown'), 'address'],
    ['their domain does not exist', refuse('to', '450 4.1.2 <asha@example.com>: Recipient address rejected: Domain not found'), 'address'],
    ['their mailbox is full', refuse('to', '552 5.2.2 Mailbox full'), 'address'],
    ['no such person, short reply', refuse('to', '550 No such user here'), 'address'],
    ['sign-in refused', refuse('auth', '535 5.7.8 Error: authentication failed'), 'mailbox'],
    ['sending limit reached', refuse('to', '451 4.7.1 Ratelimit "out_ratelimit" exceeded'), 'mailbox'],
    ['limit reached, permanent code', refuse('to', '550 5.7.1 Daily sending limit exceeded'), 'mailbox'],
    ['mailbox itself refused as sender', refuse('from', '553 5.7.1 <notiohelp@notiolive.com>: Sender address rejected: not owned by user'), 'mailbox'],
    ['bad sender domain', refuse('to', '450 4.1.8 <updates@notiolive.com>: Sender address rejected: Domain not found'), 'mailbox'],
    ['sender refused', refuse('from', '550 5.1.0 Sender rejected'), 'mailbox'],
    ['message refused', refuse('end', '554 5.7.1 Rejected as spam'), 'mailbox'],
    ['told to come back later', refuse('to', '421 4.3.2 Service shutting down'), 'mailbox'],
    ['line cut while signing in', refuse('auth', 'drop'), 'mailbox'],
    ['line cut after the message went over', refuse('end', 'drop'), 'unsure'],
  ])('%s', async (_name, answer, why) => {
    server.answer(answer)
    const result = await sendMail({ ...mail, from: 'updates' })
    expect(result).toMatchObject({ ok: false, why })
    expect((result as { error: string }).error).not.toBe('')
  })

  it('never sends the same message again by itself after the line is cut', async () => {
    server.answer((stage) => (stage === 'end' ? 'drop' : undefined))
    const box = openMailbox({ from: 'updates' })
    const first = await box.send(mail)
    server.answer(() => undefined)
    const second = await box.send({ ...mail, to: 'ben@example.com' })
    await new Promise((done) => setTimeout(done, 1500))
    box.close()
    expect(first).toMatchObject({ ok: false, why: 'unsure' })
    expect(second).toMatchObject({ ok: true })
    expect(server.caught.map((m) => m.to[0])).toEqual(['asha@example.com', 'ben@example.com'])
  })

  it('says so when the mail server cannot be reached', async () => {
    await server.stop()
    expect(await sendMail({ ...mail, from: 'help' })).toMatchObject({ ok: false, why: 'mailbox' })
    server = await startPretendMailServer({ user: MAILBOX, pass: PASS })
  })

  it('says so when the mailbox is not set up, and never pretends it was sent', async () => {
    vi.stubEnv('SMTP_PASS', '')
    vi.stubEnv('RESEND_API_KEY', 're_something')
    const web = vi.spyOn(globalThis, 'fetch')
    expect(await sendMail({ ...mail, from: 'help' })).toMatchObject({ ok: false, why: 'setup' })
    expect(web).not.toHaveBeenCalled()
  })

  it('never shows the password', async () => {
    vi.stubEnv('SMTP_PASS', `${PASS}-wrong`)
    const refused = await sendMail({ ...mail, from: 'help' })
    server.answer(refuse('auth', `535 5.7.8 bad password ${PASS}`))
    const echoed = await sendMail({ ...mail, from: 'help' })
    expect(JSON.stringify([refused, echoed, printed])).not.toContain(PASS)
  })
})

describe('one message', () => {
  it('goes to one person only', async () => {
    await sendMail({ ...mail, to: 'a@example.com, b@example.com', from: 'updates' }).then((result) =>
      expect(result).toMatchObject({ ok: false, why: 'address' }),
    )
    expect(server.caught).toHaveLength(0)
  })

  it('keeps the same message id for the same key', async () => {
    await sendMail({ ...mail, from: 'updates', key: 'person-1' })
    await sendMail({ ...mail, from: 'updates', key: 'person-1' })
    await sendMail({ ...mail, from: 'updates', key: 'person-2' })
    const ids = server.caught.map((m) => header(m.raw, 'Message-ID'))
    expect(ids[0]).toBe(ids[1])
    expect(ids[0]).not.toBe(ids[2])
  })

  it('carries a working one-click opt-out when it has a stop link', async () => {
    const stopUrl = `https://desk.example.com/unsubscribe?t=${crypto.randomUUID()}`
    await sendMail({ ...mail, from: 'updates', stopUrl })
    expect(header(server.caught[0]!.raw, 'List-Unsubscribe')).toBe(`<${stopUrl}>`)
    expect(header(server.caught[0]!.raw, 'List-Unsubscribe-Post')).toBe('List-Unsubscribe=One-Click')
  })

  it('uses one connection for many people', async () => {
    const box = openMailbox({ from: 'updates' })
    for (let i = 0; i < 7; i += 1) await box.send({ ...mail, to: `p${i}@example.com` })
    box.close()
    expect(server.caught).toHaveLength(7)
    expect(server.connections()).toBe(1)
    expect(server.caught.every((m) => m.to.length === 1)).toBe(true)
  })
})
