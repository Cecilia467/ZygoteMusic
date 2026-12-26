// Browser smoke test for the web port. Boots the built bundle in the local
// Edge (Chromium) with a mobile-sized and desktop-sized viewport, captures
// console errors and screenshots, and runs a few structural assertions.
//
// Usage: node windows/web/tests/smoke.mjs [--headed] [--keep]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const outDir = path.resolve(here, '../.artifacts')
fs.mkdirSync(outDir, { recursive: true })

const port = 5205
const edgePath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find(p => fs.existsSync(p))

const server = spawn(process.execPath, [path.resolve(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(port) },
  stdio: 'ignore',
})

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
let browser
try {
  await sleep(500)
  const headed = process.argv.includes('--headed')
  browser = await chromium.launch({
    executablePath: edgePath,
    headless: !headed,
    args: ['--no-sandbox', '--disable-features=msEdgeFirstRunExperience'],
  })
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, locale: 'zh-CN' })
  const page = await context.newPage()
  const logs = []
  page.on('console', msg => logs.push(`[${msg.type()}] ${msg.text()}`))
  page.on('pageerror', err => logs.push(`[pageerror] ${err.stack || err.message}`))
  page.on('requestfailed', req => logs.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText || ''}`))
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load', timeout: 30000 })
  await page.waitForTimeout(6000)
  const state = await page.evaluate(() => {
    const root = document.getElementById('zygote-nav-root')
    return {
      title: document.title,
      ready: !!(window).__ZYGOTE_READY__,
      rootChildren: root ? root.childElementCount : 0,
      rootHTMLLength: root ? root.innerHTML.length : 0,
      bodyText: (document.body.innerText || '').slice(0, 1200),
      bootErrors: (window).__ZYGOTE_BOOT_ERRORS__ || [],
      bootErrorText: document.getElementById('boot-error')?.textContent || '',
      nav: !!(window).__ZYGOTE_NAV__,
      userApi: !!document.getElementById('zygote-nav-root'),
      splash: !!document.getElementById('boot-splash'),
    }
  })
  await page.screenshot({ path: path.join(outDir, 'smoke-mobile.png') })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForTimeout(1200)
  await page.screenshot({ path: path.join(outDir, 'smoke-desktop.png') })
  const report = { state, logs, url: page.url() }
  fs.writeFileSync(path.join(outDir, 'smoke-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(state, null, 2))
  console.log('--- console/errors (last 40) ---')
  console.log(logs.slice(-40).join('\n'))
  if (state.bootErrors.length > 0) process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
  server.kill()
}
