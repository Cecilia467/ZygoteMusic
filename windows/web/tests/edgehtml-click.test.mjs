// Regression test for EdgeHTML 15/18 interaction gaps that Chromium does not expose:
//   - Event.prototype.composedPath is missing; RNW's responder system calls it on
//     every mouse/touch event, so without the polyfill every Pressable click throws
//     "Object doesn't support property or method 'composedPath'" and onPress never runs.
//   - The red boot-error overlay must not appear for runtime errors after boot.
//
// The test deletes Event.prototype.composedPath before the bundle runs, then drives
// the app with real Playwright mouse clicks.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const dist = path.resolve(here, '../dist')
const edgePath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find(p => fs.existsSync(p))
const port = 5241
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

test('buttons work without Event.composedPath and runtime errors do not show the boot overlay', { timeout: 120000 }, async (t) => {
  if (!fs.existsSync(path.join(dist, 'assets/app.js'))) { t.skip('dist not built'); return }
  if (!edgePath) { t.skip('Edge not installed'); return }
  const server = spawn(process.execPath, [path.resolve(here, 'serve.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' })
  let browser
  try {
    await sleep(500)
    browser = await chromium.launch({ executablePath: edgePath, headless: true, args: ['--no-sandbox', '--disable-web-security', '--autoplay-policy=no-user-gesture-required'] })
    const page = await browser.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, locale: 'zh-CN' })
    const errors = []
    page.on('pageerror', err => errors.push(String(err)))
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
    await page.addInitScript(() => {
      try { delete Event.prototype.composedPath } catch {}
      if (Event.prototype.composedPath) {
        try { Object.defineProperty(Event.prototype, 'composedPath', { value: undefined, configurable: true, writable: true }) } catch {}
      }
    })
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load', timeout: 30000 })
    await page.waitForFunction(() => window.__ZYGOTE_READY__ === true, null, { timeout: 30000 })
    await sleep(500)
    assert.equal(await page.evaluate(() => typeof Event.prototype.composedPath), 'function', 'composedPath polyfill installed')

    // Accept the licence dialog with real mouse clicks (5 clicks bypass the countdown).
    const accept = page.locator('#zygote-nav-root button').filter({ hasText: /^接受/ })
    assert.equal(await accept.count(), 1, 'exactly one licence overlay / accept button')
    for (let i = 0; i < 5; i++) {
      await accept.first().click()
      await sleep(160)
    }
    await sleep(900)
    assert.equal(await page.locator('#zygote-nav-root button').filter({ hasText: /^接受/ }).count(), 0, 'licence overlay dismissed by real clicks')
    const navState = await page.evaluate(() => window.__ZYGOTE_NAV__.getState())
    assert.equal(navState.overlays.length, 0, 'no overlay left')
    assert.equal(navState.stacks[0].screens[0].componentName, 'lxm.HomeScreen')

    // Navigate: My → Settings → General → toggle a checkbox.
    await page.locator('#zygote-nav-root [role=tab]').filter({ hasText: /^(我的|My)$/ }).click()
    await sleep(450)
    await page.locator('#zygote-nav-root button').filter({ hasText: /^(设置|Settings)$/ }).click()
    await sleep(450)
    await page.locator('#zygote-nav-root button').filter({ hasText: /^(基本设置|General)$/ }).click()
    await sleep(550)
    const checkbox = page.locator('#zygote-nav-root [role=checkbox]').filter({ hasText: /^(通透模式|Translucent mode)$/ }).first()
    const before = await checkbox.getAttribute('aria-checked')
    await checkbox.click()
    await sleep(500)
    const after = await checkbox.getAttribute('aria-checked')
    assert.notEqual(after, before, 'checkbox click toggles state')
    assert.equal(await page.evaluate(() => window.__ZYGOTE_NAV__.getState().overlays.length), 0)

    // A runtime error after boot must not bring back the red debug overlay.
    await page.evaluate(() => {
      const event = new ErrorEvent('error', { message: 'simulated runtime error', error: new Error('simulated runtime error') })
      window.dispatchEvent(event)
    })
    await sleep(250)
    const boot = await page.evaluate(() => {
      const el = document.getElementById('boot-error')
      return { exists: !!el, display: el ? el.style.display : '', text: el ? el.textContent : '', bootErrors: window.__ZYGOTE_BOOT_ERRORS__ || [] }
    })
    assert.equal(boot.text, '', 'boot-error overlay stays empty after boot')
    assert.equal(boot.display === 'block', false, 'boot-error overlay stays hidden after boot')
    assert.equal(boot.bootErrors.length, 0, 'post-boot errors are not recorded as boot errors')
    // The simulated error itself is an expected page error; ignore it and check for anything else.
    const unexpected = errors.filter(e => !e.includes('simulated runtime error'))
    assert.deepEqual(unexpected, [], 'no unexpected console/page errors')
  } finally {
    if (browser) await browser.close().catch(() => {})
    server.kill()
  }
})
