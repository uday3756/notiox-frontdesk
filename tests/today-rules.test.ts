import { describe, expect, it } from 'vitest'
import type { Booking } from '~/lib/desk'
import { fillName } from '~/lib/email-html'
import { visitMail } from '~/lib/practice'
import {
  deskJobs, firstName, nameList, noteFacts, peopleOverdue, peopleQuiet, quietKey, readyNote, setQuiet, suggestPrice, waitingInvites, weekStory,
  type TodayRecords,
} from '~/lib/today'
import type { OwnerClient, OwnerOffering, OwnerTask, OwnerTaskAssignment } from '~/lib/types'

const NOW = Date.parse('2027-01-10T06:00:00Z')
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString()

const client = (id: string, more: Partial<OwnerClient> = {}) =>
  ({ id, owner_id: 'o', email: `${id}@example.com`, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Rao`, status: 'active', tags: [], created_at: ago(90), ...more }) as OwnerClient
const task = (id: string, due: string | null, more: object = {}) => ({ id, title: `Task ${id}`, due_at: due, status: 'open', created_at: ago(80), ...more }) as unknown as OwnerTask
const given = (task_id: string, client_id: string, status = 'pending', completed_at: string | null = null) =>
  ({ task_id, client_id, status, completed_at }) as unknown as OwnerTaskAssignment
const booking = (id: string, more: Partial<Booking> = {}) =>
  ({ id, reference: 'FD-1', offering_id: 'yoga', offering_title: 'Yoga', starts_at: null, client_id: null, client_name: 'Asha', client_email: 'a@example.com', amount: 0, currency: 'INR', created_at: ago(50), ...more }) as Booking
const records = (more: Partial<TodayRecords>): TodayRecords => ({
  clients: [], tasks: [], assignments: [], bookings: [], notes: [], intake: [], quiet: {}, day: (iso) => iso.slice(5, 10), now: NOW, ...more,
})
const offering = (id: string, more: Partial<OwnerOffering> = {}) =>
  ({ id, title: id, kind: 'group', is_one_to_one: false, visibility: 'public', term: 'monthly', updated_at: ago(1), ...more }) as unknown as OwnerOffering
const plan = (id: string, amount: number) => ({ id, owner_id: 'o', name: id, price: { amount, currency: 'INR' }, created_at: ago(9), updated_at: ago(9) })
const catalog = (offerings: OwnerOffering[], links: [string, string][] = [], plans = [plan('p1', 2500), plan('p2', 900)]) =>
  ({ offerings, sessions: [], plans, planLinks: links.map(([offering_id, plan_id]) => ({ offering_id, plan_id, created_at: ago(9) })) })

describe('invites', () => {
  it('are due after two days, with the code the person was given', () => {
    const clients = [
      client('imran', { status: 'invited', tags: ['bright10'], created_at: ago(5) }),
      client('nisha', { status: 'invited', tags: ['OLD'], created_at: ago(9) }),
      client('today', { status: 'invited', created_at: ago(1) }),
      client('here'),
      client('left', { status: 'inactive' }),
    ]
    const got = waitingInvites(records({ clients }), ['FOCUS', 'BRIGHT10'])
    expect(got.map((p) => [p.id, p.fields.code])).toEqual([['imran', 'BRIGHT10'], ['nisha', 'FOCUS']])
  })

  it('rest after an email and come back later', () => {
    const quiet = setQuiet({}, [quietKey('invite', 'imran')], 7, NOW)
    const clients = [client('imran', { status: 'invited', created_at: ago(20) })]
    expect(waitingInvites(records({ clients, quiet }), ['A'])).toEqual([])
    expect(waitingInvites(records({ clients, quiet, now: NOW + 8 * 86_400_000 }), ['A'])).toHaveLength(1)
  })
})

describe('late work', () => {
  it('lists each person’s own late work, most late first', () => {
    const got = peopleOverdue(records({
      clients: [client('asha'), client('ravi'), client('gone', { status: 'inactive' })],
      tasks: [task('a', ago(1)), task('b', ago(6)), task('later', ago(-2)), task('off', ago(9), { status: 'cancelled' })],
      assignments: [given('a', 'asha'), given('a', 'ravi'), given('b', 'ravi'), given('later', 'asha'), given('a', 'gone'), given('off', 'asha')],
    }))
    expect(got.map((p) => p.id)).toEqual(['ravi', 'asha'])
    expect(got[0]!.fields.work).toBe('Task b (due 01-04)\nTask a (due 01-09)')
    expect(got[1]!.fields.work).toBe('Task a (due 01-09)')
  })

  it('leaves out what is done', () => {
    const got = peopleOverdue(records({ clients: [client('asha')], tasks: [task('a', ago(1))], assignments: [given('a', 'asha', 'completed', ago(0))] }))
    expect(got).toEqual([])
  })
})

describe('people gone quiet', () => {
  const quiet = (more: Partial<TodayRecords>) => peopleQuiet(records(more)).map((q) => q.person.id)

  it('are active clients with nothing for a month, longest first', () => {
    expect(quiet({ clients: [client('asha', { created_at: ago(40) }), client('ravi'), client('new', { created_at: ago(10) }), client('off', { status: 'inactive' }), client('asked', { status: 'invited' })] })).toEqual(['ravi', 'asha'])
  })

  it('are not people with something recent, coming up or late', () => {
    const clients = ['visit', 'done', 'note', 'form', 'due', 'late', 'really'].map((id) => client(id))
    expect(quiet({
      clients,
      bookings: [booking('1', { client_id: 'visit', starts_at: ago(-5) }), booking('2', { client_id: 'really', starts_at: ago(3), status: 'declined' })],
      tasks: [task('old', ago(20)), task('soon', ago(-3)), task('late', ago(40))],
      assignments: [given('old', 'done', 'completed', ago(4)), given('soon', 'due'), given('late', 'late')],
      notes: [{ client_id: 'note', created_at: ago(2) }] as never,
      intake: [{ client_id: 'form', sent_at: ago(60), submitted_at: ago(8) }] as never,
    })).toEqual(['really'])
  })
})

describe('jobs from the desk itself', () => {
  const jobs = (more: object) => deskJobs({ catalog: catalog([]), bookings: [], features: { offerings: true }, now: NOW, ...more })

  it('finds requests, near visits without a reminder, and nothing else', () => {
    const soon = new Date(NOW + 20 * 3_600_000).toISOString()
    const got = jobs({
      bookings: [
        booking('ask', { status: 'requested', amount: 1200 }),
        booking('soon', { starts_at: soon }),
        booking('told', { starts_at: soon, reminder_sent_at: ago(0) }),
        booking('far', { starts_at: ago(-5) }),
        booking('past', { starts_at: ago(1) }),
        booking('nomail', { starts_at: soon, client_email: null }),
      ],
    })
    expect(got.requests.map((r) => r.id)).toEqual(['ask'])
    expect(got.requests[0]!.price).toEqual({ amount: 1200, currency: 'INR' })
    expect(got.visits.map((r) => r.id)).toEqual(['soon'])
  })

  it('is silent when offerings are turned off', () => {
    expect(jobs({ features: { offerings: false }, catalog: catalog([offering('yoga')]), bookings: [booking('ask', { status: 'requested' })] })).toEqual({ requests: [], visits: [], prices: [] })
  })

  it('asks for a price where there is none, public ones first', () => {
    const got = jobs({ catalog: catalog([offering('draft', { visibility: 'draft' }), offering('yoga'), offering('open')], [['yoga', 'p1']]) })
    expect(got.prices.map((p) => p.title)).toEqual(['open', 'draft'])
  })
})

describe('the price it suggests', () => {
  it('comes from the newest offering of the same kind', () => {
    const c = catalog([offering('new'), offering('old', { updated_at: ago(30) }), offering('last', { updated_at: ago(2) }), offering('visit', { is_one_to_one: true, updated_at: ago(0) })], [['old', 'p1'], ['last', 'p2'], ['visit', 'p1']])
    expect(suggestPrice('new', c)).toMatchObject({ price: { amount: 900 }, like: 'last', planId: null, newPlan: { name: 'new · per month' } })
  })

  it('uses a plan several offerings share, and never mixes a course with a monthly class', () => {
    const c = catalog([offering('new'), offering('a'), offering('b')], [['a', 'p1'], ['b', 'p1']])
    expect(suggestPrice('new', c)).toMatchObject({ planId: 'p1', newPlan: null })
    expect(suggestPrice('new', catalog([offering('new'), offering('course', { term: 'fixed' })], [['course', 'p1']]))).toBeNull()
  })
})

describe('words', () => {
  it('names people the short way', () => {
    expect(nameList(['Imran Sheikh'])).toBe('Imran')
    expect(nameList(['Imran Sheikh', 'Nisha Verma', 'Pooja Shah'])).toBe('Imran, Nisha and Pooja')
    expect(nameList(['Asha Rao', 'Asha Menon'])).toBe('Asha Rao and Asha Menon')
    expect(nameList(['A B', 'Nisha V', 'Pooja S', 'Ravi K', 'Tara F'])).toBe('A B, Nisha and 3 others')
    expect(firstName('Dr. Meera Iyer')).toBe('Dr. Meera Iyer')
  })

  it('fills in what belongs to one person', () => {
    const [subject, html] = [fillName('For {{name}}', 'Asha', 'text', {}), fillName('<p>{{work}}</p>', 'Asha', 'html', { work: 'A <b>\nB' })]
    expect(subject).toBe('For Asha')
    expect(html).toBe('<p>A &lt;b&gt;<br>B</p>')
  })

  it('keeps the steps and the late work out of the owner’s way', () => {
    expect(noteFacts('invite', { code: 'FOCUS' }, 'https://notiolive.com/')).toEqual([
      '1. Sign in at notiolive.com with this email address.',
      '2. Open “You” and find “Refer owner / teacher / doctor”.',
      '3. Type the code FOCUS and press Save.',
    ])
    expect(noteFacts('overdue', { work: 'a\nb' }, '')).toEqual(['a', 'b'])
    expect(noteFacts('quiet', {}, '')).toEqual([])
    expect(readyNote('invite', 'Calm Clinic').subject).toContain('Calm Clinic')
  })

  it('writes the time of a visit in the owner’s own time', () => {
    const mail = visitMail('reminder', { brand: 'Calm', offering: 'Yoga', startsAt: '2027-01-11T09:30:00Z', place: 'Studio 2', timeZone: 'Asia/Kolkata' })
    expect(mail.lines.join(' ')).toMatch(/3:00\s?pm/i)
    expect(mail.lines.join(' ')).toContain('Studio 2')
  })
})

describe('the title of the chart', () => {
  const title = (...totals: number[]) =>
    weekStory(totals.map((total, i) => ({ total, label: `W${i + 1}`, start: new Date(NOW) })))

  it.each([
    [[0, 0, 0, 0, 0, 0, 0, 0], 'Nothing is planned in the next 8 weeks'],
    [[0, 1, 0, 0, 0, 0, 0, 0], 'Only 1 date is planned in the next 8 weeks'],
    [[1, 1, 0, 1, 0, 0, 0, 0], 'Only 3 dates are planned in the next 8 weeks'],
    [[5, 5, 4, 5, 5, 5, 4, 5], 'The next 8 weeks are steady'],
    [[5, 5, 6, 9, 5, 5, 5, 5], 'The week of W4 is the busiest'],
    [[6, 6, 5, 6, 2, 1, 1, 2], 'The next 4 weeks are steady, then it thins out from W5'],
    [[6, 1, 1, 1, 2, 1, 1, 2], 'This week is busy, then it thins out from W2'],
    [[6, 6, 6, 0, 0, 0, 0, 0], 'The next 3 weeks are steady, then nothing is planned from W4'],
    [[1, 0, 1, 6, 6, 5, 6, 6], 'It is quiet now, then it picks up from W4'],
    [[6, 6, 6, 1, 6, 5, 6, 6], 'Steady, with one quiet week from W4'],
    [[6, 1, 6, 1, 6, 1, 6, 6], '3 of the next 8 weeks are quiet'],
  ])('%j', (totals, said) => expect(title(...totals)).toBe(said))
})
