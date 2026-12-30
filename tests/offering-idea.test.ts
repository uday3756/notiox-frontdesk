import { describe, expect, it } from 'vitest'
import { addDays, dayOf, fullIdea, ideaProblem, ideaToSave, readIdea, sessionDates, stillToAdd, todayIn } from '~/lib/offering-idea'
import type { OwnerOffering, OwnerPlan } from '~/lib/types'

/** A Wednesday. */
const today = '2026-12-30'
const at = (more: Partial<OwnerOffering>) => ({ title: 'Focus Sprint', mode: 'onsite', place: null, online_url: null, ...more }) as OwnerOffering
const read = (words: string, raw: object, offerings: OwnerOffering[] = [], plans: OwnerPlan[] = []) =>
  readIdea({ title: 'Sleep Reset', ...raw }, { words, today, offerings, plans })!

describe('what the AI wrote, checked against what the owner said', () => {
  const sentence = 'Sleep reset, 4 weeks, online, Tuesdays 7pm, ₹3,000'
  const answer = { mode: 'online', price: { amount: 3000, currency: 'INR' }, times: [{ day: 'tue', at: '19:00' }], weeks: 4 }

  it('fills in the example, works out the dates, and marks only what it chose', () => {
    const { idea, guessed } = read(sentence, answer)
    expect(idea).toMatchObject({ title: 'Sleep Reset', mode: 'online', onlineUrl: '', price: { amount: 3000, currency: 'INR' }, startsOn: '2027-01-05', endsOn: '2027-01-26', minutes: 60 })
    expect(sessionDates(idea).map((s) => s.on)).toEqual(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26'])
    expect(guessed).toEqual(['who', 'start', 'length'])
    expect(stillToAdd(idea)).toEqual(['the online link'])
  })

  it('never takes a price, place or link the owner did not give', () => {
    const made = { price: { amount: 0, currency: 'INR' }, mode: 'online', onlineUrl: 'https://zoom.us/j/made-up' }
    expect(read('A sleep class', made).idea).toMatchObject({ price: null, onlineUrl: '' })
    expect(read('A sleep class', { price: { amount: 500 }, guessed: ['price'] }).idea.price).toBeNull()
    expect(read('A sleep class', { place: '12 Lake Road' }).idea.place).toBe('')
    expect(readIdea({ title: ' ' }, { words: 'hello', today, offerings: [], plans: [] })).toBeNull()
    expect(readIdea('no', { words: 'hello', today, offerings: [], plans: [] })).toBeNull()
  })

  it('says so when it chose the days and times itself', () => {
    const times = [{ day: 'sat', at: '19:00' }]
    expect(read('A class for teens', { times }).guessed).toContain('times')
    expect(read('A class on Saturdays at 7', { times }).guessed).not.toContain('times')
    expect(read('A class on Saturdays, 19:00', { times }).guessed).not.toContain('times')
  })

  it('uses the place or link they use already, and says so', () => {
    const offerings = [at({ place: 'Lake Road studio' }), at({ mode: 'online', online_url: 'https://meet.example.com/room' })]
    expect(read('A sleep class', { mode: 'onsite' }, offerings)).toMatchObject({ idea: { place: 'Lake Road studio' }, guessed: expect.arrayContaining(['where']) })
    expect(read(sentence, answer, offerings)).toMatchObject({ idea: { onlineUrl: 'https://meet.example.com/room' }, guessed: expect.arrayContaining(['where']) })
    const own = read('Online at zoom.us/j/99', { mode: 'online', onlineUrl: 'https://zoom.us/j/99' }, offerings)
    expect(own.idea.onlineUrl).toBe('https://zoom.us/j/99')
    expect(own.guessed).not.toContain('where')
    expect(read('Yoga in the garden hall', { place: 'Garden hall' }, offerings).idea.place).toBe('Garden hall')
  })

  it.each([
    ['Yoga 3k rupees', { amount: 3000, currency: 'INR' }, false],
    ['Yoga for 1,20,000 INR', { amount: 120000, currency: 'inr' }, false],
    ['Yoga for $49.50', { amount: '49.50', currency: 'USD' }, false],
    ['Yoga for three thousand rupees', { amount: 3000, currency: 'INR' }, true],
    ['Yoga for 3000', { amount: 3000, currency: null }, true],
    ['Free yoga', { amount: 0, currency: 'INR' }, false],
    ['योग 1200 रुपये', { amount: 1200, currency: 'INR' }, false],
  ])('price in “%s”', (words, price, marked) => {
    const { idea, guessed } = read(words, { price })
    expect(idea.price).toEqual({ amount: Number(price.amount), currency: price.currency?.toUpperCase() ?? 'INR' })
    expect(guessed.includes('price')).toBe(marked)
  })

  it('goes by the sign the owner wrote, not by what the AI made of it', () => {
    const plans = (currency: string) => [{ price: { amount: 1, currency } }] as OwnerPlan[]
    const code = (words: string, currency: string, usual = 'INR') => read(words, { price: { amount: 250, currency } }, [], plans(usual)).idea.price!.currency
    expect(code('Retreat $250', 'INR')).toBe('USD')
    expect(code('Retreat $250', 'INR', 'CAD')).toBe('CAD')
    expect(code('Retreat $250', 'AUD')).toBe('AUD')
    expect(code('Retreat ₹250', 'USD', 'USD')).toBe('INR')
    expect(code('Retreat 250 dirhams', 'AED')).toBe('AED')
  })

  it('works out every way of saying when', () => {
    const when = (raw: object) => {
      const { startsOn, endsOn, times } = read('Yoga', raw).idea
      return [startsOn, endsOn, sessionDates({ startsOn, endsOn, times }).length]
    }
    const tue = [{ day: 'Tuesday', at: '9:00' }]
    expect(when({ times: [...tue, { day: 'thu', at: '18:30' }], sessions: 5 })).toEqual(['2026-12-31', '2027-01-14', 5])
    expect(when({ startsOn: '2027-01-09', endsOn: '2027-01-09', times: [{ day: null, at: '10:00' }] })).toEqual(['2027-01-09', '2027-01-09', 1])
    expect(when({ startsOn: '2027-01-09', repeats: false, times: [{ day: 'sat', at: '10:00' }] })).toEqual(['2027-01-09', '2027-01-09', 1])
    expect(when({ repeats: false, times: [{ day: 'sat', at: '10:00' }] })).toEqual(['2027-01-02', '2027-01-02', 1])
    expect(when({ startsOn: '2027-01-04', weeks: 6 })).toEqual(['2027-01-04', '2027-02-14', 0])
    expect(when({ times: tue })).toEqual(['2027-01-05', '', 4])
    expect(when({ startsOn: '2026-01-05', times: tue, weeks: 1 })).toEqual(['2027-01-05', '2027-01-05', 1])
    expect(when({ startsOn: '2026-12-01', endsOn: '2026-11-01' })).toEqual(['2026-12-01', '', 0])
    expect(when({ startsOn: '2027-02-31', times: [{ day: 'tue', at: '25:00' }] })).toEqual(['', '', 0])
    expect(when({ times: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => ({ day, at: '06:00' })), weeks: 104 })[2]).toBe(60)
  })
})

describe('saving it', () => {
  it('gives the price a plan, and each session its own time', () => {
    const idea = fullIdea({ title: ' Yoga ', mode: 'online', place: 'Old studio', price: { amount: 500, currency: 'INR' }, priceFor: 'month', startsOn: '2027-01-05', endsOn: '2027-01-12', times: [{ day: 'tue', at: '19:00' }], minutes: 90 })
    const saved = ideaToSave(idea)
    expect(saved).toMatchObject({ title: 'Yoga', place: '', term: 'monthly', newPlan: { name: 'Yoga · per month', price: { amount: 500, currency: 'INR' } } })
    expect(saved.sessions).toHaveLength(2)
    const [first] = saved.sessions
    expect(new Date(first!.startsAt)).toEqual(new Date(2027, 0, 5, 19, 0))
    expect(Date.parse(first!.endsAt) - Date.parse(first!.startsAt)).toBe(90 * 60_000)
    expect(ideaToSave({ ...idea, planId: 'p1' })).not.toHaveProperty('newPlan')
    // A card kept from before offerings had a price here.
    expect(ideaToSave({ title: 'Yoga', kind: 'class' })).toMatchObject({ title: 'Yoga', term: '', sessions: [], planIds: [] })
  })

  it('says in plain words what stops it', () => {
    expect(ideaProblem(fullIdea({}))).toContain('title')
    expect(ideaProblem(fullIdea({ title: 'Yoga', mode: 'online' }))).toBeNull()
    expect(ideaProblem(fullIdea({ title: 'Yoga', mode: 'online', onlineUrl: 'zoom' }))).toContain('https://')
    expect(ideaProblem(fullIdea({ title: 'Yoga', startsOn: '2027-01-05', endsOn: '2027-01-04' }))).toContain('before')
  })

  it('knows the day where the owner is', () => {
    const now = new Date('2026-12-30T20:00:00Z')
    expect(todayIn('Asia/Kolkata', now)).toBe('2026-12-31')
    expect(todayIn('America/New_York', now)).toBe('2026-12-30')
    expect(todayIn('Not/AZone', now)).toBe('2026-12-30')
    expect(dayOf(today)).toBe('wed')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})
