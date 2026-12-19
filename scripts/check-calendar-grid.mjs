import assert from 'node:assert/strict'

function startOfDay(d) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

function addDays(d, n) {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

function startOfWeek(d) {
  const x = startOfDay(d)
  x.setDate(x.getDate() - x.getDay())
  return x
}

function startOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

function monthCells(anchor) {
  const gridStart = startOfWeek(startOfMonth(anchor))
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
}

function weekDays(anchor) {
  const start = startOfWeek(anchor)
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

function eventsOnDay(events, day) {
  const start = startOfDay(day).getTime()
  const end = new Date(day)
  end.setHours(23, 59, 59, 999)
  return events.filter((e) => {
    const t = e.startsAt.getTime()
    return t >= start && t <= end.getTime()
  })
}

const anchor = new Date(2026, 2, 15) // Mar 15 2026
const cells = monthCells(anchor)
assert.equal(cells.length, 42)
assert.equal(cells[0].getDay(), 0)
assert.equal(weekDays(anchor).length, 7)

const day = new Date(2026, 2, 15, 10, 0)
const events = [
  { id: '1', startsAt: new Date(2026, 2, 15, 9, 0), title: '1:1' },
  { id: '2', startsAt: new Date(2026, 2, 16, 9, 0), title: 'Class' },
]
assert.equal(eventsOnDay(events, day).length, 1)
assert.equal(eventsOnDay(events, day)[0].id, '1')

console.log('check-calendar-grid: ok')
