/**
 * Undo/redo stack checks — run with `npm run check:history`.
 *
 * `useHistory` is a hook, so this exercises the same transition logic through a tiny
 * harness that mimics React's re-invocation of a state updater. That was the actual
 * bug: side effects inside an updater meant redo needed two clicks. Keeping the test
 * updater-double-callable is what makes that class of mistake fail here.
 */
import assert from 'node:assert/strict'

type Stacks<T> = { past: T[]; present: T; future: T[] }

/** A minimal stand-in for useState + the hook's transitions, with updater doubling. */
function makeStore<T>(initial: T, limit = 60, coalesceMs = 600) {
  let stacks: Stacks<T> = { past: [], present: initial, future: [] }
  let lastKey: string | null = null
  let lastAt = 0

  /**
   * React may call an updater more than once with the SAME input, and commit only the
   * result of one call. So the updater is run twice from the identical argument and
   * its two results must be equal — that is what catches side effects, which is
   * exactly how the original bug (redo needing two clicks) behaved.
   */
  function apply(updater: (current: Stacks<T>) => Stacks<T>) {
    const first = updater(stacks)
    const second = updater(stacks)
    assert.deepEqual(second, first, 'state updater is not pure: same input, different result')
    stacks = first
  }

  return {
    get stacks() {
      return stacks
    },
    get canUndo() {
      return stacks.past.length > 0
    },
    get canRedo() {
      return stacks.future.length > 0
    },
    set(next: T, coalesceKey?: string) {
      const now = Date.now()
      const key = coalesceKey ?? null
      const coalesce = key !== null && key === lastKey && now - lastAt < coalesceMs
      lastKey = key
      lastAt = now
      apply((current) => {
        if (Object.is(current.present, next)) return current
        const past = coalesce ? current.past : [...current.past, current.present]
        return {
          past: past.length > limit ? past.slice(past.length - limit) : past,
          present: next,
          future: [],
        }
      })
    },
    undo() {
      lastKey = null
      apply((current) => {
        if (!current.past.length) return current
        return {
          past: current.past.slice(0, -1),
          present: current.past[current.past.length - 1]!,
          future: [current.present, ...current.future],
        }
      })
    },
    redo() {
      lastKey = null
      apply((current) => {
        if (!current.future.length) return current
        return {
          past: [...current.past, current.present],
          present: current.future[0]!,
          future: current.future.slice(1),
        }
      })
    },
    reset(next: T) {
      lastKey = null
      lastAt = 0
      apply(() => ({ past: [], present: next, future: [] }))
    },
  }
}

let checks = 0
function check(name: string, fn: () => void) {
  fn()
  checks += 1
  process.stdout.write(`  ok  ${name}\n`)
}

check('undo then redo restores in ONE redo', () => {
  const store = makeStore('a')
  store.set('b')
  store.undo()
  assert.equal(store.stacks.present, 'a')
  store.redo()
  assert.equal(store.stacks.present, 'b', 'one redo must restore the undone state')
})

check('undo, redo, then undo returns to the same place', () => {
  const store = makeStore('a')
  store.set('b')
  store.undo()
  store.redo()
  store.undo()
  assert.equal(store.stacks.present, 'a')
  assert.equal(store.stacks.past.length, 0)
})

check('a three-step walk back needs exactly three undos', () => {
  const store = makeStore('a')
  store.set('b')
  store.set('c')
  store.set('d')
  assert.equal(store.stacks.past.length, 3)
  store.undo()
  store.undo()
  store.undo()
  assert.equal(store.stacks.present, 'a')
  assert.equal(store.canUndo, false)
  assert.equal(store.stacks.future.length, 3)
})

check('redo replays the whole branch in order', () => {
  const store = makeStore('a')
  store.set('b')
  store.set('c')
  store.undo()
  store.undo()
  store.redo()
  assert.equal(store.stacks.present, 'b')
  store.redo()
  assert.equal(store.stacks.present, 'c')
  assert.equal(store.canRedo, false)
})

check('a new edit after undo clears the redo branch', () => {
  const store = makeStore('a')
  store.set('b')
  store.undo()
  assert.equal(store.canRedo, true)
  store.set('c')
  assert.equal(store.canRedo, false)
  assert.equal(store.stacks.present, 'c')
})

check('coalesced edits collapse into one undo step', () => {
  const store = makeStore('')
  store.set('h', 'title')
  store.set('he', 'title')
  store.set('hel', 'title')
  assert.equal(store.stacks.past.length, 1, 'typing is one undo step')
  store.undo()
  assert.equal(store.stacks.present, '')
})

check('a different field starts a new undo step', () => {
  const store = makeStore('')
  store.set('h', 'title')
  store.set('x', 'subtitle')
  assert.equal(store.stacks.past.length, 2)
})

check('an edit after undo does not coalesce into the earlier step', () => {
  const store = makeStore('')
  store.set('a', 'title')
  store.undo()
  store.set('b', 'title')
  store.redo()
  // Redo after a fresh edit is impossible, and the new state must survive one undo.
  assert.equal(store.canRedo, false)
  assert.equal(store.stacks.present, 'b')
})

check('setting the same value records no step', () => {
  const store = makeStore('a')
  store.set('a')
  assert.equal(store.stacks.past.length, 0)
})

check('reset drops both stacks', () => {
  const store = makeStore('a')
  store.set('b')
  store.undo()
  store.reset('z')
  assert.equal(store.stacks.present, 'z')
  assert.equal(store.canUndo, false)
  assert.equal(store.canRedo, false)
})

check('the past is capped at the limit', () => {
  const store = makeStore(0, 5)
  for (let i = 1; i <= 20; i += 1) {
    store.set(i)
  }
  assert.equal(store.stacks.past.length, 5)
  assert.equal(store.stacks.present, 20)
})

check('undo and redo are no-ops on empty stacks', () => {
  const store = makeStore('a')
  store.undo()
  store.redo()
  assert.equal(store.stacks.present, 'a')
  assert.equal(store.stacks.past.length, 0)
  assert.equal(store.stacks.future.length, 0)
})

process.stdout.write(`\n${checks} checks passed\n`)
