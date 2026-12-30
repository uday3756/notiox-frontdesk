import { describe, expect, it } from 'vitest'
import { describeCounts, showTimes } from '~/lib/campaign-progress'
import { fillName, wrapCampaignHtml } from '~/lib/email-html'
import { productUpdate } from '~/lib/email-starters'

const none = { total: 0, waiting: 0, sending: 0, sent: 0, refused: 0, opted_out: 0, unsure: 0 }

describe('progress in words', () => {
  it.each([
    [{ total: 48, sent: 12, waiting: 36 }, '12 of 48 sent, 36 to go'],
    [{ total: 5, sent: 5 }, '5 of 5 sent'],
    [{ total: 9, sent: 4, refused: 1, opted_out: 2, unsure: 1, sending: 1 }, '4 of 9 sent, 1 to go, 2 opted out, 1 address refused, 1 may not have arrived'],
    [{ total: 3, sent: 0, refused: 3 }, '0 of 3 sent, 3 addresses refused'],
  ])('%o', (counts, words) => expect(describeCounts({ ...none, ...counts })).toBe(words))

  it('shows a time in braces in the reader’s own time zone', () => {
    const at = '2026-12-31T04:30:00.123456+00:00'
    const shown = showTimes(`Room again from {${at}}. Bye.`)
    expect(shown).toBe(`Room again from ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. Bye.`)
    expect(showTimes('No {time} here {{name}}')).toBe('No {time} here {{name}}')
  })
})

describe('the product update starter', () => {
  it('greets each person, names the brand safely and has nothing left to fill in', () => {
    const starter = productUpdate('Tom & <Co>')
    const html = wrapCampaignHtml({
      brand: 'Tom & <Co>',
      bodyHtml: fillName(starter.bodyHtml, 'Asha', 'html'),
      stopUrl: 'https://desk.example.com/unsubscribe?t=1',
    })
    expect(starter.subject).toBe("What's new at Tom & <Co>")
    expect(html).toContain('Hi Asha,')
    expect(html).toContain('Tom &amp; &lt;Co&gt;')
    expect(html).not.toMatch(/\{\{|<Co>|undefined/)
    expect(html).toContain('Stop these emails')
  })
})
