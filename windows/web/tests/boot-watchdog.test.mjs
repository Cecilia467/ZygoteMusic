// Boot watchdog tests (audit S-08): a boot timeout must never hide the error
// overlay / splash and leave a blank window.
//
// Run with:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests

import test from 'node:test'
import assert from 'node:assert/strict'

import { installBootWatchdog, BOOT_TIMEOUT_MS } from '../boot-watchdog.ts'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function createFakePage() {
  let splashParent = null
  let removed = false
  const elements = {
    'zygote-nav-root': { childElementCount: 0 },
    'boot-splash': {
      style: {},
      get parentNode() { return splashParent },
      set parentNode(value) { splashParent = value },
    },
    'boot-error': { style: { display: 'none' }, textContent: '' },
  }
  const parent = {
    removeChild(node) {
      if (node === elements['boot-splash']) {
        removed = true
        splashParent = null
      }
      return node
    },
  }
  splashParent = parent
  const doc = { getElementById(id) { return elements[id] || null } }
  const win = {
    __ZYGOTE_BOOT_ERRORS__: [],
    __ZYGOTE_BOOT_ERROR__(message) {
      this.__ZYGOTE_BOOT_ERRORS__.push(String(message))
      elements['boot-error'].style.display = 'block'
      elements['boot-error'].textContent += String(message) + '\n'
    },
  }
  return {
    win,
    doc,
    elements,
    isSplashRemoved: () => removed,
    mountNavRoot() { elements['zygote-nav-root'].childElementCount = 1 },
    attachNav() { win.__ZYGOTE_NAV__ = { goBack() { return Promise.resolve(false) } } },
  }
}

test('normal boot: splash is removed and READY set only after root mounted + nav + no boot errors', async () => {
  const page = createFakePage()
  const handle = installBootWatchdog(page.win, page.doc, { timeoutMs: 40, intervalMs: 5 })
  try {
    await sleep(15)
    assert.equal(page.win.__ZYGOTE_READY__, undefined)
    assert.notEqual(page.elements['boot-splash'].style.opacity, '0')
    // Root alone (nav bridge not ready yet) is not a completed boot.
    page.mountNavRoot()
    await sleep(12)
    assert.equal(page.win.__ZYGOTE_READY__, undefined)
    assert.notEqual(page.elements['boot-splash'].style.opacity, '0')
    page.attachNav()
    await sleep(15)
    assert.equal(page.win.__ZYGOTE_READY__, true)
    assert.equal(page.win.__ZYGOTE_BOOT_TIMED_OUT__, false)
    assert.equal(page.elements['boot-splash'].style.opacity, '0')
    assert.equal(page.elements['boot-error'].style.display, 'none')
    assert.equal(page.elements['boot-error'].textContent, '')
    assert.deepEqual(page.win.__ZYGOTE_BOOT_ERRORS__, [])
    // Splash element is removed after the fade; the cleared timer never fires a timeout.
    await sleep(260)
    assert.equal(page.isSplashRemoved(), true)
    assert.deepEqual(page.win.__ZYGOTE_BOOT_ERRORS__, [])
    assert.equal(page.win.__ZYGOTE_READY__, true)
  } finally {
    handle.stop()
  }
})

test('timeout without a mounted nav root keeps the splash and shows a timeout message', async () => {
  const page = createFakePage()
  const handle = installBootWatchdog(page.win, page.doc, { timeoutMs: 35, intervalMs: 5 })
  try {
    await sleep(70)
    assert.equal(page.win.__ZYGOTE_READY__, undefined, 'a timeout must not mark the app ready')
    assert.equal(page.win.__ZYGOTE_BOOT_TIMED_OUT__, true)
    // Splash was NOT faded/removed: no blank window.
    assert.notEqual(page.elements['boot-splash'].style.opacity, '0')
    assert.equal(page.isSplashRemoved(), false)
    // Error overlay stays visible and carries the timeout text.
    assert.equal(page.elements['boot-error'].style.display, 'block')
    assert.match(page.elements['boot-error'].textContent, /启动超时/)
    assert.equal(page.win.__ZYGOTE_BOOT_ERRORS__.length, 1)
    assert.match(page.win.__ZYGOTE_BOOT_ERRORS__[0], /启动超时/)
    // Still waiting after the timeout: the watchdog keeps polling for a late boot.
    await sleep(30)
    assert.equal(page.win.__ZYGOTE_READY__, undefined)
    assert.equal(page.isSplashRemoved(), false)
  } finally {
    handle.stop()
  }
})

test('root mounted without the nav bridge is not a successful boot', async () => {
  const page = createFakePage()
  const handle = installBootWatchdog(page.win, page.doc, { timeoutMs: 30, intervalMs: 5 })
  try {
    page.mountNavRoot()
    await sleep(60)
    assert.equal(page.win.__ZYGOTE_READY__, undefined)
    assert.equal(page.win.__ZYGOTE_BOOT_TIMED_OUT__, true)
    assert.equal(page.elements['boot-error'].style.display, 'block')
    assert.match(page.elements['boot-error'].textContent, /启动超时/)
    assert.notEqual(page.elements['boot-splash'].style.opacity, '0')
  } finally {
    handle.stop()
  }
})

test('a real boot error keeps the overlay and splash visible past the timeout and lists both errors', async () => {
  const page = createFakePage()
  const timeouts = []
  page.win.__ZYGOTE_BOOT_ERROR__('Error: app boot failed\n    at import')
  const handle = installBootWatchdog(page.win, page.doc, { timeoutMs: 30, intervalMs: 5, onTimeout: (message) => timeouts.push(message) })
  try {
    // Even if the nav root mounts later, the collected error must keep the error UI up.
    page.mountNavRoot()
    page.attachNav()
    await sleep(65)
    assert.equal(page.win.__ZYGOTE_READY__, undefined, 'must not mark ready while boot errors exist')
    assert.notEqual(page.elements['boot-splash'].style.opacity, '0')
    assert.equal(page.isSplashRemoved(), false)
    assert.equal(page.elements['boot-error'].style.display, 'block')
    assert.match(page.elements['boot-error'].textContent, /app boot failed/)
    assert.match(page.elements['boot-error'].textContent, /启动超时/)
    assert.equal(page.win.__ZYGOTE_BOOT_ERRORS__.length, 2)
    assert.match(page.win.__ZYGOTE_BOOT_ERRORS__[0], /app boot failed/)
    assert.match(page.win.__ZYGOTE_BOOT_ERRORS__[1], /启动超时/)
    assert.equal(timeouts.length, 1)
    assert.match(timeouts[0], /app boot failed/)
    // The timeout is reported once, not on every tick.
    await sleep(30)
    assert.equal(timeouts.length, 1)
    assert.equal(page.win.__ZYGOTE_BOOT_ERRORS__.length, 2)
  } finally {
    handle.stop()
  }
})

test('a slow boot that completes after the timeout clears its own timeout note and hides the overlay', async () => {
  const page = createFakePage()
  const handle = installBootWatchdog(page.win, page.doc, { timeoutMs: 30, intervalMs: 5 })
  try {
    await sleep(60)
    assert.equal(page.win.__ZYGOTE_BOOT_TIMED_OUT__, true)
    assert.equal(page.win.__ZYGOTE_BOOT_ERRORS__.length, 1)
    // The app finally mounts: the synthetic timeout note is not a real error.
    page.mountNavRoot()
    page.attachNav()
    await sleep(20)
    assert.equal(page.win.__ZYGOTE_READY__, true)
    assert.equal(page.win.__ZYGOTE_BOOT_TIMED_OUT__, false)
    assert.equal(page.elements['boot-splash'].style.opacity, '0')
    assert.equal(page.elements['boot-error'].style.display, 'none')
    assert.equal(page.elements['boot-error'].textContent, '')
    assert.deepEqual(page.win.__ZYGOTE_BOOT_ERRORS__, [])
    await sleep(260)
    assert.equal(page.isSplashRemoved(), true)
  } finally {
    handle.stop()
  }
})

test('the timeout message falls back to writing the overlay when index.html showBootError is unavailable', async () => {
  const page = createFakePage()
  delete page.win.__ZYGOTE_BOOT_ERROR__
  const handle = installBootWatchdog(page.win, page.doc, { timeoutMs: 25, intervalMs: 5 })
  try {
    await sleep(55)
    assert.equal(page.elements['boot-error'].style.display, 'block')
    assert.match(page.elements['boot-error'].textContent, /启动超时/)
    assert.equal(page.win.__ZYGOTE_BOOT_ERRORS__.length, 1)
    assert.notEqual(page.elements['boot-splash'].style.opacity, '0')
  } finally {
    handle.stop()
  }
})

test('stop() cancels the watchdog (no timeout report after stop)', async () => {
  const page = createFakePage()
  const handle = installBootWatchdog(page.win, page.doc, { timeoutMs: 25, intervalMs: 5 })
  handle.stop()
  await sleep(55)
  assert.equal(page.win.__ZYGOTE_BOOT_TIMED_OUT__, undefined)
  assert.equal(page.elements['boot-error'].style.display, 'none')
  assert.deepEqual(page.win.__ZYGOTE_BOOT_ERRORS__, [])
  assert.equal(BOOT_TIMEOUT_MS, 20000)
})
