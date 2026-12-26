// Tests for the react-native-background-timer replacement
// (windows/web/shims/player/background-timer.mjs).
//
// A manual fake scheduler makes drift correction, interval cancellation and
// visibility catch-up deterministic; a final group exercises real timers.
//
// Run with: node --test windows/web/tests/player*.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import BackgroundTimer, { createBackgroundTimer } from '../shims/player/background-timer.mjs'

function createFakeEnv() {
  let clock = 10000
  let nextHandle = 1
  const handles = new Map()
  const docListeners = new Map()
  const doc = {
    hidden: false,
    addEventListener: function (type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, [])
      docListeners.get(type).push(fn)
    },
    removeEventListener: function (type, fn) {
      const list = docListeners.get(type) || []
      const index = list.indexOf(fn)
      if (index >= 0) list.splice(index, 1)
    },
    dispatch: function (type) {
      for (const fn of (docListeners.get(type) || []).slice()) fn({ type: type })
    },
  }
  const env = {
    Date: {
      now: function () {
        return clock
      },
    },
    document: doc,
    setTimeout: function (fn, ms) {
      const handle = nextHandle++
      handles.set(handle, { fn: fn, at: clock + Math.max(0, Number(ms) || 0) })
      return handle
    },
    clearTimeout: function (handle) {
      handles.delete(handle)
    },
    // Fire every timer that is due within `ms`, in due order, letting callbacks
    // schedule more timers (as the real event loop does).
    advance: function (ms) {
      const target = clock + ms
      for (;;) {
        let bestHandle = null
        let best = null
        for (const entry of handles) {
          if (entry[1].at > target) continue
          if (best === null || entry[1].at < best.at || (entry[1].at === best.at && entry[0] < bestHandle)) {
            bestHandle = entry[0]
            best = entry[1]
          }
        }
        if (best === null) break
        handles.delete(bestHandle)
        if (best.at > clock) clock = best.at
        best.fn()
      }
      clock = target
    },
    // Move the clock without firing timers: simulates a throttled/suspended page
    // whose timer callback is delivered late.
    jump: function (ms) {
      clock += ms
    },
    pending: function () {
      return handles.size
    },
    now: function () {
      return clock
    },
    doc: doc,
  }
  return env
}

test('setTimeout / clearTimeout return numeric, truthy ids and fire once', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  const calls = []
  const first = timer.setTimeout(function () {
    calls.push('first')
  }, 50)
  const second = timer.setTimeout(function () {
    calls.push('second')
  }, 100)
  assert.equal(typeof first, 'number')
  assert.ok(first > 0)
  assert.notEqual(first, second)
  env.advance(49)
  assert.deepEqual(calls, [])
  env.advance(1)
  assert.deepEqual(calls, ['first'])
  // A fired id is harmless to clear.
  timer.clearTimeout(first)
  env.advance(50)
  assert.deepEqual(calls, ['first', 'second'])
  env.advance(1000)
  assert.deepEqual(calls, ['first', 'second'], 'timeouts never repeat')
  assert.equal(env.pending(), 0)
})

test('clearTimeout cancels a pending timeout before it fires', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  let fired = false
  const id = timer.setTimeout(function () {
    fired = true
  }, 20)
  timer.clearTimeout(id)
  timer.clearTimeout(id)
  timer.clearTimeout(9999)
  env.advance(100)
  assert.equal(fired, false)
  assert.equal(env.pending(), 0)
})

test('setInterval repeats until cleared, with numeric ids distinct from timeouts', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  let ticks = 0
  const interval = timer.setInterval(function () {
    ticks++
  }, 100)
  const timeout = timer.setTimeout(function () {}, 100)
  assert.equal(typeof interval, 'number')
  assert.notEqual(interval, timeout)
  env.advance(100)
  assert.equal(ticks, 1)
  env.advance(250)
  assert.equal(ticks, 3)
  timer.clearInterval(interval)
  env.advance(1000)
  assert.equal(ticks, 3)
  assert.equal(env.pending(), 0)
})

test('clearTimeout and clearInterval share one registry like the native module', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  let ticks = 0
  const interval = timer.setInterval(function () {
    ticks++
  }, 10)
  const timeout = timer.setTimeout(function () {}, 10)
  timer.clearTimeout(interval)
  timer.clearInterval(timeout)
  env.advance(100)
  assert.equal(ticks, 0)
  assert.equal(env.pending(), 0)
})

test('intervals keep a fixed cadence and skip missed ticks instead of bursting', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  let ticks = 0
  timer.setInterval(function () {
    ticks++
  }, 1000)
  env.advance(1000)
  assert.equal(ticks, 1)
  // The page was frozen for 1.5s while the next tick (due at +1000) was pending.
  env.jump(1500)
  env.advance(0)
  assert.equal(ticks, 2, 'the overdue tick fires once when the timer callback is finally delivered')
  // Missed ticks were skipped instead of replayed in a burst: the cadence snaps
  // back to the original schedule, so the next tick is due at +13000, not now.
  env.advance(499)
  assert.equal(ticks, 2)
  env.advance(1)
  assert.equal(ticks, 3)
  env.advance(1000)
  assert.equal(ticks, 4, 'regular cadence resumes afterwards')
})

test('overdue timers are flushed immediately when the page becomes visible again', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  const fired = []
  env.doc.hidden = true
  // A 25s load timeout and a 1s progress interval are pending while hidden.
  timer.setTimeout(function () {
    fired.push('load-timeout')
  }, 25000)
  const intervalId = timer.setInterval(function () {
    fired.push('progress')
  }, 1000)
  // The hidden page is throttled: the clock advances but callbacks do not run.
  env.jump(30000)
  env.doc.hidden = false
  env.doc.dispatch('visibilitychange')
  assert.deepEqual(fired, ['load-timeout', 'progress'], 'each overdue timer fires once, on catch-up')
  assert.equal(env.pending(), 1, 'only the interval is still scheduled')
  // The interval resumes at the normal delay from the catch-up.
  env.advance(999)
  assert.deepEqual(fired, ['load-timeout', 'progress'])
  env.advance(1)
  assert.deepEqual(fired, ['load-timeout', 'progress', 'progress'])
  // While hidden, flushOverdue() does nothing.
  env.doc.hidden = true
  env.jump(5000)
  timer.flushOverdue()
  assert.equal(fired.length, 3)
  timer.clearInterval(intervalId)
  assert.equal(env.pending(), 0)
})

test('runBackgroundTimer / stopBackgroundTimer run a repeating background clock', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  let ticks = 0
  timer.runBackgroundTimer(function () {
    ticks++
  }, 250)
  env.advance(1000)
  assert.equal(ticks, 4)
  timer.stopBackgroundTimer()
  env.advance(1000)
  assert.equal(ticks, 4)
  assert.equal(env.pending(), 0)
  // Calling runBackgroundTimer again replaces the previous clock.
  timer.runBackgroundTimer(function () {
    ticks += 10
  }, 100)
  timer.runBackgroundTimer(function () {
    ticks += 100
  }, 100)
  env.advance(100)
  assert.equal(ticks, 104)
  timer.stopBackgroundTimer()
  timer.stopBackgroundTimer()
  env.advance(500)
  assert.equal(ticks, 104)
  // start()/stop() exist for API parity and are harmless.
  assert.equal(timer.start(0), undefined)
  assert.equal(timer.stop(), undefined)
})

test('invalid callbacks are rejected like the native timer bridge would fail', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  assert.throws(() => timer.setTimeout(null, 10), TypeError)
  assert.throws(() => timer.setInterval('nope', 10), TypeError)
  assert.throws(() => timer.runBackgroundTimer(undefined, 10), TypeError)
})

test('a throwing timeout callback does not break other timers', () => {
  const env = createFakeEnv()
  const timer = createBackgroundTimer(env)
  const calls = []
  const originalError = console.error
  timer.setTimeout(function () {
    calls.push('throws')
    throw new Error('timer boom')
  }, 10)
  timer.setTimeout(function () {
    calls.push('after')
  }, 10)
  // The throw is re-queued as a new task; the fake scheduler will deliver it on
  // the next advance, so capture it there.
  let thrown = null
  try {
    env.advance(10)
  } catch (err) {
    thrown = err
  }
  // The first timer's exception surfaces when its re-queued task runs.
  if (!thrown) {
    try {
      env.advance(0)
    } catch (err) {
      thrown = err
    }
  }
  console.error = originalError
  assert.ok(thrown, 'the callback error surfaces like an uncaught timer exception')
  assert.equal(thrown.message, 'timer boom')
  assert.deepEqual(calls, ['throws', 'after'], 'the sibling timer still ran')
})

test('the default BackgroundTimer singleton maps onto real page timers', async () => {
  const wait = (ms) =>
    new Promise(function (resolve) {
      setTimeout(resolve, ms)
    })
  const order = []
  const timeoutId = BackgroundTimer.setTimeout(function () {
    order.push('timeout')
  }, 5)
  const cancelled = BackgroundTimer.setTimeout(function () {
    order.push('cancelled')
  }, 5)
  assert.equal(typeof timeoutId, 'number')
  assert.ok(timeoutId > 0)
  BackgroundTimer.clearTimeout(cancelled)
  await wait(30)
  assert.deepEqual(order, ['timeout'])

  let ticks = 0
  const intervalId = BackgroundTimer.setInterval(function () {
    ticks++
  }, 5)
  assert.equal(typeof intervalId, 'number')
  await wait(40)
  BackgroundTimer.clearInterval(intervalId)
  const seen = ticks
  assert.ok(seen >= 2, 'interval fired at least twice (got ' + seen + ')')
  await wait(30)
  assert.equal(ticks, seen, 'interval stopped after clearInterval')
})
