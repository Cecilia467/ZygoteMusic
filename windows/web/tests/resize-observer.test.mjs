// Functional ResizeObserver shim tests (EdgeHTML onLayout support).
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests/resize-observer.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ZygoteResizeObserver, installResizeObserver } from '../shims/native/resize-observer.ts'

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

function fakeElement(initial) {
  const el = {
    width: initial.width,
    height: initial.height,
    getBoundingClientRect() {
      return { left: 0, top: 0, right: el.width, bottom: el.height, width: el.width, height: el.height }
    },
  }
  return el
}

test('fires once on observe with the measured box, then only on size changes', async () => {
  const el = fakeElement({ width: 120, height: 40 })
  const calls = []
  const ro = new ZygoteResizeObserver((entries) => {
    for (const entry of entries) calls.push({ target: entry.target, w: entry.contentRect.width, h: entry.contentRect.height, inline: entry.borderBoxSize[0].inlineSize })
  })
  ro.observe(el)
  await sleep(30)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].target, el)
  assert.equal(calls[0].w, 120)
  assert.equal(calls[0].h, 40)
  assert.equal(calls[0].inline, 120)
  // No change -> no new callback during the next ticks.
  await sleep(260)
  assert.equal(calls.length, 1)
  // Size change is picked up by the next poll.
  el.width = 200
  el.height = 60
  await sleep(260)
  assert.ok(calls.length >= 2)
  assert.equal(calls[calls.length - 1].w, 200)
  assert.equal(calls[calls.length - 1].h, 60)
  ro.disconnect()
  await sleep(220)
  const afterDisconnect = calls.length
  el.width = 300
  await sleep(260)
  assert.equal(calls.length, afterDisconnect, 'no callbacks after disconnect')
})

test('unobserve stops notifications for that target only', async () => {
  const a = fakeElement({ width: 10, height: 10 })
  const b = fakeElement({ width: 20, height: 20 })
  const seen = []
  const ro = new ZygoteResizeObserver((entries) => {
    for (const e of entries) seen.push(e.target === a ? 'a' : 'b')
  })
  ro.observe(a)
  ro.observe(b)
  await sleep(30)
  assert.deepEqual(seen.sort(), ['a', 'b'])
  ro.unobserve(a)
  a.width = 99
  b.width = 44
  await sleep(260)
  assert.ok(seen.includes('b'))
  assert.equal(seen.filter(x => x === 'a').length, 1, 'a was unobserved')
  ro.disconnect()
})

test('tolerates targets without getBoundingClientRect / null / undefined', async () => {
  const el = fakeElement({ width: 5, height: 5 })
  let calls = 0
  const ro = new ZygoteResizeObserver(() => { calls++ })
  ro.observe({})
  ro.observe(null)
  ro.observe(undefined)
  ro.observe(el)
  await sleep(40)
  assert.equal(calls, 1, 'only the measurable element produced an entry')
  ro.disconnect()
  await sleep(200)
  assert.equal(calls, 1)
})

test('installResizeObserver replaces the inert polyfills.ts stub and is idempotent (audit S-09)', async () => {
  const originalWindow = globalThis.window
  // Same shape as the no-op stub in windows/web/polyfills.ts.
  const stub = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.window = { ResizeObserver: stub }
  try {
    installResizeObserver()
    assert.equal(globalThis.window.ResizeObserver, ZygoteResizeObserver, 'the stub is replaced by the functional implementation')
    assert.equal(globalThis.window.ResizeObserver.__zygoteReal, true)
    const first = globalThis.window.ResizeObserver
    installResizeObserver()
    assert.equal(globalThis.window.ResizeObserver, first, 'installing twice keeps the same constructor')
    // The installed constructor is the one RNW will use: initial observation fires.
    const el = fakeElement({ width: 80, height: 30 })
    const calls = []
    const ro = new globalThis.window.ResizeObserver((entries) => {
      for (const entry of entries) calls.push(entry.contentRect.width)
    })
    ro.observe(el)
    await sleep(40)
    assert.deepEqual(calls, [80])
    ro.disconnect()
  } finally {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
  }
})

test('installResizeObserver installs the functional shim when missing and keeps a real native constructor', () => {
  const originalWindow = globalThis.window
  try {
    globalThis.window = {}
    installResizeObserver()
    assert.equal(globalThis.window.ResizeObserver, ZygoteResizeObserver)

    // Chromium/Edge native implementation: non-empty methods, not the noop stub.
    class NativeResizeObserver {
      observe(target) { this.target = target }
      unobserve() { this.target = null }
      disconnect() { this.target = null }
    }
    globalThis.window = { ResizeObserver: NativeResizeObserver }
    installResizeObserver()
    assert.equal(globalThis.window.ResizeObserver, NativeResizeObserver, 'a real native implementation is kept')
  } finally {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
  }
})

test('legacy polyfills no longer define a second ResizeObserver implementation (audit S-09)', () => {
  const source = readFileSync(new URL('../legacy/polyfills-legacy.ts', import.meta.url), 'utf8')
  assert.equal(/w\.ResizeObserver\s*=/.test(source), false, 'polyfills-legacy must not assign window.ResizeObserver')
  assert.equal(/ResizeObserver\.prototype\.(observe|unobserve|disconnect)/.test(source), false, 'polyfills-legacy must not define ResizeObserver methods')
  assert.equal(/function\s+installResizeObserver/.test(source), false, 'polyfills-legacy must not define its own installer')
  // The only functional implementation is the native one installed by installEdgeHtmlCompat.
  const nativeIndex = readFileSync(new URL('../shims/native/index.ts', import.meta.url), 'utf8')
  assert.match(nativeIndex, /installResizeObserver\(\)/, 'installEdgeHtmlCompat installs the native ResizeObserver')
})
