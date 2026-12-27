// End-to-end validation of the built Zygote Music web port (windows/web/dist).
//
// Boots the real bundle in the installed Edge (Chromium) via playwright-core,
// against the tiny static server in tests/serve.mjs, and drives the app through
// the user-facing flows:
//   boot -> pact modal (5 x 接受) -> Home tabs -> My -> Settings (all groups,
//   harmless toggle persisted) -> search 周杰伦 -> import + activate the LX
//   test source fixture -> play a real search result through the fixture's
//   audio URL -> pause / resume / next / prev -> PlayDetail push + controls +
//   back -> reload and verify persistence (pact not shown again, settings,
//   list and user API source survive; source auto-initialises).
//
// Screenshots and a machine-readable report are written to
// windows/web/.artifacts/e2e/. The process exits non-zero if any check fails.
//
// Usage (build first from the repo root):
//   npx vite build --config windows/web/vite.config.ts
//   node windows/web/tests/e2e-app.mjs [--headed]
//
// Environment:
//   E2E_PORT=<port>  force the static server port (default: 5205 when free,
//                    otherwise an ephemeral free port).
//
// Notes for maintainers:
//  * The fixture (tests/fixtures/lx-source.fixture.js) returns an audio URL on
//    http://127.0.0.1:5205/assets/Silence02s.mp3. When the test server cannot
//    use 5205, requests to that origin are transparently forwarded to the
//    test server through Playwright routing, so the fixture needs no edits.
//  * Dialogs/menus render in portal layers outside #zygote-nav-root, so modal
//    buttons are queried on the whole page. Screen content is scoped with
//    [data-zygote-screen="lxm.HomeScreen"|"lxm.PlayDetailScreen"].
//  * A few harmless console warnings are tolerated (react-native-web's
//    Animated useNativeDriver fallback). Non-fatal app logs such as
//    "[log] Error: 搜索失败" (one upstream source failing while the other
//    sources still populate the aggregated search) are recorded in the report
//    but do not fail the run; real console.error / uncaught page errors do.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')

const here = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.resolve(here, '../.artifacts/e2e')
const reportPath = path.join(outDir, 'report.json')
const distIndex = path.resolve(here, '../dist/index.html')
const serveScript = path.join(here, 'serve.mjs')
const fixturePath = path.join(here, 'fixtures/lx-source.fixture.js')
const FIXTURE_ORIGIN = 'http://127.0.0.1:5205'
const PREFERRED_PORT = 5205
const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const norm = (text) => String(text || '').replace(/\r/g, '').replace(/\n{2,}/g, '\n').trim()
const escapeRe = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const SONG_SOURCES = ['kw', 'kg', 'tx', 'wy', 'mg']
const rowSource = (text) => String(text || '').split(/\s+/).find((tok) => SONG_SOURCES.includes(tok)) || ''
const otherSong = (title) => (title === '枫' ? '晴天' : title === '晴天' ? '枫' : null)

// ---------------------------------------------------------------------------
// Shared run state (report is written even when a step throws)
// ---------------------------------------------------------------------------
const checks = []
const infos = []
const screenshots = []
const snapshots = {}
const logs = []
const consoleErrors = []
const consoleWarnings = []
const pageErrors = []
const requestFailures = []
const httpErrors = []
const nonFatalLogs = []
const KNOWN_WARNING = /useNativeDriver/

let server = null
let browser = null
let page = null
let port = 0
let baseUrl = ''
let edgePath = ''
let currentPhase = 'startup'
let fatalError = null
let startedAt = ''
let startedAtMs = Date.now()
let distAtStart = ''
let distAtEnd = ''

function distStamp() {
  try {
    return ['app.js', 'style.css'].map((name) => {
      const stat = fs.statSync(path.join(here, '../dist/assets', name))
      return `${name}:${stat.size}:${Math.round(stat.mtimeMs)}`
    }).join('|')
  } catch (err) {
    return `error:${err?.message || err}`
  }
}

function fmtDetail(detail) {
  if (detail === undefined || detail === null) return ''
  if (typeof detail === 'string') return detail
  try { return JSON.stringify(detail) } catch { return String(detail) }
}

function check(name, pass, detail = '') {
  const d = fmtDetail(detail)
  checks.push({ name, pass: !!pass, detail: d, phase: currentPhase })
  const short = d.length > 280 ? `${d.slice(0, 280)}…` : d
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${short ? `  [${short}]` : ''}`)
}

function info(name, detail = '') {
  const d = fmtDetail(detail)
  infos.push({ name, detail: d, phase: currentPhase })
  const short = d.length > 280 ? `${d.slice(0, 280)}…` : d
  console.log(`INFO  ${name}${short ? `  [${short}]` : ''}`)
}

function writeReport() {
  const passed = checks.filter((c) => c.pass).length
  const report = {
    title: 'Zygote Music web port — end-to-end validation',
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAtMs,
    url: baseUrl || null,
    port: port || null,
    portFallback: port !== 0 && port !== PREFERRED_PORT,
    edgePath: edgePath || null,
    fixture: fixturePath,
    dist: path.resolve(here, '../dist'),
    distAtStart,
    distAtEnd,
    distChangedDuringRun: distAtStart !== distAtEnd,
    summary: { total: checks.length, passed, failed: checks.length - passed, infos: infos.length, screenshots: screenshots.length },
    result: fatalError || passed !== checks.length ? 'FAIL' : 'PASS',
    fatalError: fatalError ? { message: fatalError.message || String(fatalError), stack: fatalError.stack || '' } : null,
    checks,
    infos,
    screenshots,
    snapshots,
    logs,
    consoleErrors,
    consoleWarnings,
    pageErrors,
    requestFailures,
    httpErrors,
    nonFatalLogs,
  }
  try {
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2))
  } catch (err) {
    console.error('Failed to write report:', err)
  }
  return report
}

function printSummary(report) {
  const failed = checks.filter((c) => !c.pass)
  console.log('\n================ E2E SUMMARY ================')
  console.log(`Checks: ${checks.length}  PASS: ${report.summary.passed}  FAIL: ${failed.length}  INFO: ${infos.length}`)
  if (failed.length) {
    console.log('Failed checks:')
    for (const c of failed) console.log(`  FAIL  ${c.name}  ${c.detail.slice(0, 900)}`)
  }
  if (consoleErrors.length) {
    console.log(`Console errors (${consoleErrors.length}):`)
    for (const e of consoleErrors) console.log(`  [${e.phase}] ${e.text.slice(0, 600)}`)
  }
  if (pageErrors.length) {
    console.log(`Uncaught page errors (${pageErrors.length}):`)
    for (const e of pageErrors) console.log(`  [${e.phase}] ${e.message.slice(0, 600)}`)
  }
  if (nonFatalLogs.length) {
    console.log(`Non-fatal [log] error entries (${nonFatalLogs.length}; not console.error/pageerror):`)
    for (const e of nonFatalLogs) console.log(`  [${e.phase}] ${e.text.split('\n')[0].slice(0, 300)}`)
  }
  if (fatalError) console.log(`FATAL [${currentPhase}]: ${fatalError.message || fatalError}`)
  console.log(`Report:      ${reportPath}`)
  console.log(`Screenshots: ${screenshots.length} -> ${outDir}`)
  console.log(`Result: ${report.result}`)
}

// ---------------------------------------------------------------------------
// Port / server helpers
// ---------------------------------------------------------------------------
function canListen(localPort) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.listen(localPort, '127.0.0.1', () => probe.close(() => resolve(true)))
  })
}

function ephemeralPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const assigned = probe.address().port
      probe.close(() => resolve(assigned))
    })
  })
}

async function choosePort() {
  const forced = Number(process.env.E2E_PORT || 0)
  if (forced > 0) return forced
  if (await canListen(PREFERRED_PORT)) return PREFERRED_PORT
  return ephemeralPort()
}

// ---------------------------------------------------------------------------
// Main run
// ---------------------------------------------------------------------------
async function run() {
  fs.mkdirSync(outDir, { recursive: true })
  // Remove only artifacts owned by this script from previous runs.
  for (const name of fs.readdirSync(outDir)) {
    if (/^\d\d-.*\.png$/.test(name) || name === 'failure.png' || name === 'report.json') {
      try { fs.unlinkSync(path.join(outDir, name)) } catch {}
    }
  }

  if (!fs.existsSync(distIndex)) {
    console.error(`No built bundle at ${distIndex}. Run: npx vite build --config windows/web/vite.config.ts`)
    process.exit(2)
  }
  if (!fs.existsSync(fixturePath)) {
    console.error(`Missing LX source fixture at ${fixturePath}`)
    process.exit(2)
  }
  edgePath = EDGE_CANDIDATES.find((candidate) => fs.existsSync(candidate))
  if (!edgePath) {
    console.error('No Edge/Chrome executable found for the browser test')
    process.exit(2)
  }

  port = await choosePort()
  baseUrl = `http://127.0.0.1:${port}/`
  const fixtureNeedsForward = port !== PREFERRED_PORT
  distAtStart = distStamp()

  // Spawn the static bundle server on its own port.
  const serverOutput = []
  let serverExited = false
  server = spawn(process.execPath, [serveScript], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stdout.on('data', (chunk) => serverOutput.push(String(chunk)))
  server.stderr.on('data', (chunk) => serverOutput.push(String(chunk)))
  server.on('exit', () => { serverExited = true })
  let serverReady = false
  for (let i = 0; i < 80; i++) {
    if (serverExited) throw new Error(`serve.mjs exited before listening: ${serverOutput.join('').trim()}`)
    try {
      const response = await fetch(baseUrl, { signal: AbortSignal.timeout(1000) })
      if (response.ok) { serverReady = true; break }
    } catch {}
    await sleep(100)
  }
  if (!serverReady) throw new Error(`serve.mjs did not start on ${baseUrl}: ${serverOutput.join('').trim()}`)
  console.log(`[e2e] server ${baseUrl} (port ${port}${fixtureNeedsForward ? ', forwarding fixture origin 5205' : ''})`)
  console.log(`[e2e] edge   ${edgePath}`)
  console.log(`[e2e] dist   ${path.resolve(here, '../dist')}`)
  console.log(`[e2e] output ${outDir}\n`)

  browser = await chromium.launch({
    executablePath: edgePath,
    headless: !process.argv.includes('--headed'),
    args: [
      '--no-sandbox',
      '--disable-features=msEdgeFirstRunExperience',
      '--disable-web-security',
      '--autoplay-policy=no-user-gesture-required',
    ],
  })
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, locale: 'zh-CN' })

  // The LX fixture hardcodes audio/pic URLs on 127.0.0.1:5205. If the test
  // server had to use another port, transparently forward those requests to it.
  if (fixtureNeedsForward) {
    await context.route(`${FIXTURE_ORIGIN}/**`, async (route) => {
      const target = route.request().url().replace(FIXTURE_ORIGIN, `http://127.0.0.1:${port}`)
      try {
        const response = await route.fetch({ url: target })
        await route.fulfill({ response })
      } catch {
        await route.abort('failed').catch(() => {})
      }
    })
  }

  page = await context.newPage()

  const recordLog = (entry) => {
    const capped = { ...entry, text: String(entry.text || '').slice(0, 800) }
    logs.push(capped)
  }
  page.on('console', (msg) => {
    const type = msg.type()
    const text = msg.text()
    const entry = { phase: currentPhase, type, text }
    recordLog(entry)
    if (type === 'error') consoleErrors.push({ ...entry, text: text.slice(0, 2000) })
    else if (type === 'warning') {
      if (!KNOWN_WARNING.test(text)) consoleWarnings.push({ ...entry, text: text.slice(0, 2000) })
    } else if (type === 'log' && /^Error:/.test(text)) {
      nonFatalLogs.push({ ...entry, text: text.slice(0, 2000) })
    }
  })
  page.on('pageerror', (err) => {
    const entry = { phase: currentPhase, message: err.message || String(err), stack: err.stack || '' }
    pageErrors.push(entry)
    recordLog({ phase: currentPhase, type: 'pageerror', text: err.stack || err.message || String(err) })
  })
  page.on('requestfailed', (req) => {
    const failure = req.failure()?.errorText || ''
    requestFailures.push({ phase: currentPhase, url: req.url(), failure })
  })
  page.on('response', (res) => {
    const status = res.status()
    if (status >= 400) httpErrors.push({ phase: currentPhase, url: res.url(), status })
  })

  // -------------------------------------------------------------------------
  // Helpers bound to the live page
  // -------------------------------------------------------------------------
  const home = page.locator('[data-zygote-screen="lxm.HomeScreen"]')
  const detail = page.locator('[data-zygote-screen="lxm.PlayDetailScreen"]')

  const mark = () => ({ consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, nonFatalLogs: nonFatalLogs.length })
  const errorsSince = (m) => ({
    consoleErrors: consoleErrors.slice(m.consoleErrors),
    pageErrors: pageErrors.slice(m.pageErrors),
    nonFatalLogs: nonFatalLogs.slice(m.nonFatalLogs),
  })
  const checkNoErrors = (name, m) => {
    const e = errorsSince(m)
    check(`${name}.noErrors`, e.consoleErrors.length === 0 && e.pageErrors.length === 0, e.consoleErrors.length || e.pageErrors.length ? JSON.stringify({ consoleErrors: e.consoleErrors.map((x) => x.text.split('\n')[0]), pageErrors: e.pageErrors.map((x) => x.message) }).slice(0, 500) : 'no console.error / uncaught page errors')
    return e
  }

  async function waitFor(fn, { timeout = 15000, interval = 100 } = {}) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      let value = null
      try { value = await fn() } catch { value = null }
      if (value) return value
      await sleep(interval)
    }
    return null
  }

  const bodyText = () => page.evaluate(() => document.body.innerText || '')
  const bodyNorm = async () => norm(await bodyText())

  async function waitBody(predicate, { timeout = 12000, interval = 150 } = {}) {
    const deadline = Date.now() + timeout
    let text = ''
    while (Date.now() < deadline) {
      text = await bodyNorm()
      if (predicate(text)) return text
      await sleep(interval)
    }
    return null
  }

  async function shot(name, note = '') {
    const base = String(name).replace(/\.png$/i, '')
    const file = path.join(outDir, `${base}.png`)
    await page.screenshot({ path: file })
    screenshots.push({ name: `${base}.png`, file, note, phase: currentPhase })
    return file
  }

  async function navState() {
    return page.evaluate(() => {
      const nav = window.__ZYGOTE_NAV__
      if (!nav) return null
      const s = nav.getState()
      return {
        mounted: !!s.mounted,
        stacks: s.stacks.map((st) => st.screens.map((sc) => ({ componentName: sc.componentName, status: sc.status, componentId: sc.componentId }))),
        overlays: s.overlays.map((o) => ({ componentName: o.componentName, componentId: o.componentId, status: o.status })),
        modals: (s.modals || []).map((m) => ({ componentName: m.componentName, status: m.status })),
      }
    })
  }
  const stackPath = (nav) => (nav?.stacks || []).map((st) => st.map((sc) => `${sc.componentName}:${sc.status}`))

  async function bridgeState() {
    return page.evaluate(() => {
      const p = window.__ZYGOTE_PLAYER__
      if (!p) return null
      let q = []
      try { q = p.getQueue() || [] } catch {}
      return {
        state: p.getState(),
        position: Number((p.getPosition() || 0).toFixed(3)),
        duration: Number((p.getDuration() || 0).toFixed(3)),
        currentTrack: p.getCurrentTrack(),
        queueLength: q.length,
        queue: q.map((t) => ({ title: t.title ?? null, id: String(t.id ?? ''), url: String(t.url ?? ''), duration: t.duration ?? null })),
      }
    })
  }

  async function readStorage() {
    return page.evaluate(() => {
      const keys = Object.keys(localStorage)
      let setting = null
      try { setting = JSON.parse(localStorage.getItem('@setting_v1') || 'null') } catch {}
      const listRaw = localStorage.getItem('@list__default') || ''
      const userApiRaw = localStorage.getItem('@user_api__') || ''
      const userApiIds = keys.filter((k) => k.startsWith('@user_api__user_api_')).map((k) => k.slice('@user_api__'.length))
      const playInfoRaw = localStorage.getItem('@play_info') || ''
      return { keys, setting, listRaw, userApiRaw, userApiIds, playInfoRaw }
    })
  }

  async function readHomeBar() {
    return page.evaluate(() => {
      const root = document.querySelector('[data-zygote-screen="lxm.HomeScreen"]')
      if (!root) return []
      return [...root.querySelectorAll('[role=button][aria-label]')].map((el) => {
        const r = el.getBoundingClientRect()
        return { label: el.getAttribute('aria-label'), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
      }).filter((b) => b.w > 0 && b.h > 0 && (/^(播放|暂停|下一曲|上一曲)$/.test(b.label) || / - 周杰伦$/.test(b.label) || ['枫', '晴天'].includes(b.label)))
    })
  }

  // Song rows in the Home lists: buttons with aria-selected that are on the
  // content column (x >= 0). The leaderboard's board-selector column is parked
  // off-screen at negative x in the portrait layout and is excluded that way.
  // Row widths are content-sized in some builds (e.g. 121–243px for a short
  // song title), so the filter must not assume a full-width row.
  async function readRows() {
    return page.evaluate(() => {
      const root = document.querySelector('[data-zygote-screen="lxm.HomeScreen"]')
      if (!root) return []
      return [...root.querySelectorAll('[role=button][aria-selected]')].map((el) => {
        const r = el.getBoundingClientRect()
        return { text: (el.innerText || '').replace(/\s+/g, ' ').trim(), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) }
      }).filter((r) => r.x >= 0 && r.w >= 100 && r.text)
    })
  }

  async function readSonglistRows() {
    return page.evaluate(() => {
      const root = document.querySelector('[data-zygote-screen="lxm.HomeScreen"]')
      if (!root) return []
          return [...root.querySelectorAll('[role=button]')].map((el) => {
            const r = el.getBoundingClientRect()
            return { text: (el.innerText || '').replace(/\s+/g, ' ').trim(), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
          }).filter((r) => r.x >= 0 && r.w >= 100 && r.text.includes('·'))
    })
  }

  const btnHome = (text) => home.locator('[role=button]').filter({ hasText: new RegExp(`^${escapeRe(text)}$`) }).first()
  const tab = (name) => page.locator(`[role=tab][aria-label="${name}"]`).first()

  async function clickTab(name, { expectSelected = true } = {}) {
    await tab(name).click({ timeout: 6000 })
    if (!expectSelected) return
    const ok = await waitFor(async () => (await tab(name).getAttribute('aria-selected')) === 'true', { timeout: 5000, interval: 80 })
    if (!ok) throw new Error(`tab ${name} did not become selected`)
  }

  async function waitSettingsList(timeout = 8000) {
    return waitFor(async () => {
      const t = await bodyNorm()
      const homeText = norm(await home.innerText())
      const names = ['基本设置', '播放设置', '桌面歌词', '搜索设置', '列表设置', '下载设置', '音源设置', '备份与恢复', '其他']
      return t.startsWith('设置') && names.every((n) => homeText.includes(n)) ? t : null
    }, { timeout, interval: 120 })
  }

  async function waitMyPage(timeout = 8000) {
    return waitBody((t) => t.startsWith('我的') && ['我的列表', '下载', '设置', '关于'].every((x) => t.includes(x)), { timeout, interval: 120 })
  }

  // Wait until the engine is Playing (state 3) with position > minPos and the
  // position is actually advancing, and the real (first) queue track title is
  // one of `titles`. Returns the samples so checks can show the evidence.
  async function waitAdvancing(titles, { minPos = 0.2, timeout = 15000, interval = 80 } = {}) {
    const allowed = (Array.isArray(titles) ? titles : [titles]).filter(Boolean)
    if (!allowed.length) return null
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const b = await bridgeState()
      if (b && b.state === 3 && b.duration > 1 && b.position > minPos && allowed.includes(b.queue[0]?.title)) {
        const p1 = b.position
        await sleep(280)
        const b2 = await bridgeState()
        if (b2 && b2.state === 3 && allowed.includes(b2.queue[0]?.title) && b2.position > p1 + 0.04) return { bridge: b2, p1, p2: b2.position }
      }
      await sleep(interval)
    }
    return null
  }

  // Wait for playback of one of the two songs in a mid-track window so a
  // following pause/next/prev action is deterministic (the fixture clip is
  // only ~2.19s long, so timing matters).
  async function waitMidTrack(titles, { lo = 0.35, hi = 1.1, timeout = 12000 } = {}) {
    return waitFor(async () => {
      const b = await bridgeState()
      return b && b.state === 3 && b.duration > 1 && titles.includes(b.queue[0]?.title) && b.position >= lo && b.position <= hi ? b : null
    }, { timeout, interval: 70 })
  }

  async function pauseOnHome({ expectTitle = null } = {}) {
    const mid = await waitMidTrack(expectTitle ? [expectTitle] : ['枫', '晴天'])
    if (!mid) throw new Error(`playback never entered a mid-track window${expectTitle ? ` for ${expectTitle}` : ''}`)
    await home.locator('[role=button][aria-label="暂停"]').last().click({ timeout: 5000 })
    const paused = await waitFor(async () => {
      const b = await bridgeState()
      return b && b.state === 2 && b.currentTrack === 0 && ['枫', '晴天'].includes(b.queue[0]?.title) ? b : null
    }, { timeout: 5000, interval: 80 })
    if (!paused) throw new Error(`pause did not settle; bridge=${JSON.stringify(await bridgeState())}`)
    return paused
  }

  async function pauseInDetail() {
    const mid = await waitMidTrack(['枫', '晴天'])
    if (!mid) throw new Error('PlayDetail: playback never entered a mid-track window')
    await detail.locator('[role=button][aria-label="暂停"]').first().click({ timeout: 5000 })
    const paused = await waitFor(async () => {
      const b = await bridgeState()
      return b && b.state === 2 && b.currentTrack === 0 && ['枫', '晴天'].includes(b.queue[0]?.title) ? b : null
    }, { timeout: 5000, interval: 80 })
    if (!paused) throw new Error(`PlayDetail: pause did not settle; bridge=${JSON.stringify(await bridgeState())}`)
    return paused
  }

  async function snapshot(key) {
    const [text, nav, bridge, storage] = await Promise.all([bodyNorm(), navState(), bridgeState(), readStorage()])
    snapshots[key] = {
      phase: currentPhase,
      text: text.slice(0, 1600),
      nav: { stacks: stackPath(nav), overlays: nav?.overlays?.map((o) => o.componentName) || [] },
      bridge,
      setting: storage.setting ? { dynamicBg: storage.setting['theme.dynamicBg'], isAgreePact: storage.setting['common.isAgreePact'], apiSource: storage.setting['common.apiSource'] } : null,
    }
  }

  // -------------------------------------------------------------------------
  // 1. Boot
  // -------------------------------------------------------------------------
  currentPhase = 'boot'
  const mBoot = mark()
  await page.goto(baseUrl, { waitUntil: 'load', timeout: 30000 })
  const ready = await waitFor(async () => page.evaluate(() => window.__ZYGOTE_READY__ === true), { timeout: 30000, interval: 150 })
  const splashGone = await waitFor(async () => page.evaluate(() => !document.getElementById('boot-splash')), { timeout: 8000, interval: 100 })
  await sleep(500)
  const bootInfo = await page.evaluate(() => {
    const nav = window.__ZYGOTE_NAV__
    const s = nav?.getState()
    const bootErrorEl = document.getElementById('boot-error')
    const root = document.getElementById('zygote-nav-root')
    const visibleButtons = [...document.querySelectorAll('[role=button]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }).map((el) => (el.innerText || '').replace(/\s+/g, ' ').trim())
    return {
      ready: window.__ZYGOTE_READY__ === true,
      bootErrors: window.__ZYGOTE_BOOT_ERRORS__ || [],
      bootErrorText: (bootErrorEl?.textContent || '').trim(),
      bootErrorShown: !!bootErrorEl && getComputedStyle(bootErrorEl).display !== 'none',
      splash: !!document.getElementById('boot-splash'),
      title: document.title,
      rootChildren: root ? root.childElementCount : 0,
      bodyText: (document.body.innerText || '').replace(/\n{2,}/g, '\n').trim(),
      stacks: s ? s.stacks.map((st) => st.screens.map((sc) => `${sc.componentName}:${sc.status}`)) : null,
      overlays: s ? s.overlays.map((o) => o.componentName) : null,
      acceptButtons: visibleButtons.filter((t) => /^接受/.test(t)),
      tabs: [...document.querySelectorAll('[role=tab]')].map((el) => ({ label: el.getAttribute('aria-label'), selected: el.getAttribute('aria-selected') })),
    }
  })
  check('boot.ready', ready === true && bootInfo.ready === true, `__ZYGOTE_READY__=${bootInfo.ready}; rootChildren=${bootInfo.rootChildren}`)
  check('boot.noBootErrors', bootInfo.bootErrors.length === 0 && bootInfo.bootErrorText === '' && !bootInfo.bootErrorShown, bootInfo.bootErrors.length ? JSON.stringify(bootInfo.bootErrors).slice(0, 400) : 'bootErrors=[]; #boot-error empty/hidden')
  check('boot.splashRemoved', splashGone === true && bootInfo.splash === false, `#boot-splash present=${bootInfo.splash}`)
  check('boot.homeChinese', ['搜索', '首页', '榜单', '歌单', '我的', '聚合搜索', '歌曲'].every((x) => bootInfo.bodyText.includes(x)), `title="${bootInfo.title}"; text head="${bootInfo.bodyText.slice(0, 90).replace(/\n/g, ' / ')}"`)
  check('boot.pactModal', JSON.stringify(bootInfo.stacks) === JSON.stringify([['lxm.HomeScreen:active']]) && bootInfo.overlays.includes('lxm.PactModal') && bootInfo.bodyText.includes('许可协议') && bootInfo.acceptButtons.length === 1, `stacks=${JSON.stringify(bootInfo.stacks)}; overlays=${JSON.stringify(bootInfo.overlays)}; accept="${bootInfo.acceptButtons[0] || ''}"`)
  check('boot.homeTabSelected', bootInfo.tabs.some((t) => t.label === '首页' && t.selected === 'true'), `tabs=${bootInfo.tabs.map((t) => `${t.label}:${t.selected}`).join(', ')}`)
  checkNoErrors('boot', mBoot)
  await shot('01-boot-pact-modal.png', '启动：许可协议弹窗')
  await snapshot('boot')

  // -------------------------------------------------------------------------
  // 2. Pact modal: 5 rapid clicks on 接受 bypass the countdown
  // -------------------------------------------------------------------------
  currentPhase = 'pact'
  const mPact = mark()
  const acceptLabels = []
  let acceptClicks = 0
  for (let i = 0; i < 5; i++) {
    const nav = await navState()
    if (!nav || !nav.overlays.some((o) => o.componentName === 'lxm.PactModal')) break
    const acceptBtn = page.locator('[role=button]').filter({ hasText: /^接受/ }).first()
    if (!(await acceptBtn.count())) break
    acceptLabels.push((await acceptBtn.innerText()).trim())
    await acceptBtn.click({ timeout: 5000 })
    acceptClicks++
    await sleep(140)
  }
  const navAfterPact = await waitFor(async () => {
    const n = await navState()
    return n && n.overlays.length === 0 ? n : null
  }, { timeout: 8000, interval: 100 })
  await sleep(400)
  const afterPact = await page.evaluate(() => {
    const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }
    const acceptButtons = [...document.querySelectorAll('[role=button]')].filter((el) => /^接受/.test((el.innerText || '').trim()) && visible(el)).length
    const body = (document.body.innerText || '').replace(/\n{2,}/g, '\n').trim()
    let setting = null
    try { setting = JSON.parse(localStorage.getItem('@setting_v1') || 'null') } catch {}
    const home = document.querySelector('[data-zygote-screen="lxm.HomeScreen"]')
    return {
      acceptButtons,
      hasPactTitle: body.includes('许可协议'),
      bodyHead: body.slice(0, 120),
      homeTabSelected: [...document.querySelectorAll('[role=tab]')].some((el) => el.getAttribute('aria-label') === '首页' && el.getAttribute('aria-selected') === 'true'),
      homeVisible: !!home && home.getAttribute('data-zygote-status') === 'active',
      isAgreePact: setting ? setting['common.isAgreePact'] : null,
    }
  })
  check('pact.fiveClicks', acceptClicks === 5, `${acceptClicks} clicks; labels=${acceptLabels.join(' → ')}`)
  check('pact.overlayDismissed', !!navAfterPact && afterPact.acceptButtons === 0 && !afterPact.hasPactTitle, `overlays=${JSON.stringify(navAfterPact?.overlays || null)}; visibleAcceptButtons=${afterPact.acceptButtons}; hasPactText=${afterPact.hasPactTitle}`)
  check('pact.homeActive', afterPact.homeTabSelected && afterPact.homeVisible && afterPact.bodyHead.startsWith('搜索'), `homeTabSelected=${afterPact.homeTabSelected}; homeStatus=${afterPact.homeVisible ? 'active' : 'n/a'}; text head="${afterPact.bodyHead.replace(/\n/g, ' / ')}"`)
  check('pact.settingPersisted', afterPact.isAgreePact === true, `localStorage @setting_v1 common.isAgreePact=${JSON.stringify(afterPact.isAgreePact)}`)
  checkNoErrors('pact', mPact)
  await shot('02-home.png', '首页（接受协议后）')
  await snapshot('home')

  // -------------------------------------------------------------------------
  // 3. Tabs: 榜单 / 歌单 / 我的 render, back to 首页
  // -------------------------------------------------------------------------
  currentPhase = 'tabs'
  const mTabs = mark()

  await clickTab('榜单')
  const charts = await waitFor(async () => {
    const selected = await tab('榜单').getAttribute('aria-selected')
    const text = await bodyNorm()
    const rows = await readRows()
    return selected === 'true' && text.startsWith('排行榜') && text.includes('酷我音乐') && text.includes('热歌榜') && rows.length > 0 ? { text, rows } : null
  }, { timeout: 20000, interval: 250 })
  check('tabs.charts.render', !!charts && charts.text.startsWith('排行榜') && charts.text.includes('热歌榜'), charts ? `heading 排行榜; 酷我音乐; 热歌榜; ${charts.rows.length} song rows; first="${charts.rows[0]?.text}"` : `榜单 content missing; text head="${(await bodyNorm()).slice(0, 120).replace(/\n/g, ' / ')}"`)
  check('tabs.charts.rows', !!charts && charts.rows.length > 0, charts ? `${charts.rows.length} song rows loaded from the online leaderboard` : 'no leaderboard rows loaded within 20s')
  await shot('03-tab-charts.png', '榜单 tab')
  await snapshot('tabCharts')

  await clickTab('歌单')
  const playlists = await waitFor(async () => {
    const selected = await tab('歌单').getAttribute('aria-selected')
    const text = await bodyNorm()
    const rows = await readSonglistRows()
    return selected === 'true' && text.startsWith('歌单') && text.includes('酷我音乐') && text.includes('最新') && text.includes('最热') && rows.length > 0 ? { text, rows } : null
  }, { timeout: 20000, interval: 250 })
  check('tabs.songlist.render', !!playlists && playlists.text.startsWith('歌单') && playlists.text.includes('最新') && playlists.text.includes('最热'), playlists ? `heading 歌单; 酷我音乐; 最新/最热; ${playlists.rows.length} playlist rows; first="${playlists.rows[0]?.text.slice(0, 60)}"` : `歌单 content missing; text head="${(await bodyNorm()).slice(0, 120).replace(/\n/g, ' / ')}"`)
  check('tabs.songlist.rows', !!playlists && playlists.rows.length > 0, playlists ? `${playlists.rows.length} playlist rows loaded from the online songlist` : 'no songlist rows loaded within 20s')
  // Real mouse click at the row centre: verifies hit-testing too, not just that
  // a synthetic DOM dispatch on the button reaches its onPress handler. A closed
  // drawer backdrop used to cover the whole list and swallow this click.
  const firstPlaylistRow = playlists?.rows.find((r) => r.h > 0)
  let songlistDetailOpened = null
  if (firstPlaylistRow) {
    await page.mouse.click(firstPlaylistRow.x + Math.min(firstPlaylistRow.w / 2, 240), firstPlaylistRow.y + firstPlaylistRow.h / 2)
    songlistDetailOpened = await waitFor(async () => {
      const d = await page.evaluate(() => {
        const el = document.querySelector('[data-zygote-screen="lxm.SonglistDetailScreen"]')
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { status: el.getAttribute('data-zygote-status'), text: (el.innerText || '').replace(/\s+/g, ' ').slice(0, 120), rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] }
      })
      return d && d.status === 'active' && d.text ? d : null
    }, { timeout: 15000, interval: 200 })
  }
  check('tabs.songlist.openDetail', !!songlistDetailOpened, songlistDetailOpened ? `real mouse click opened SonglistDetail (${songlistDetailOpened.text.slice(0, 60)})` : `playlist row click did not open SonglistDetail; row=${JSON.stringify(firstPlaylistRow)}`)
  if (songlistDetailOpened) {
    await page.keyboard.press('Escape')
    await waitFor(async () => (await page.locator('[data-zygote-screen="lxm.SonglistDetailScreen"]').count()) === 0, { timeout: 7000, interval: 150 })
  }
  await shot('04-tab-songlist.png', '歌单 tab')
  await snapshot('tabSonglist')

  await clickTab('我的')
  const myTab = await waitBody((t) => t.startsWith('我的') && ['我的列表', '下载', '设置', '关于'].every((x) => t.includes(x)), { timeout: 8000, interval: 120 })
  check('tabs.my.render', !!myTab, myTab ? `我的列表 / 下载 / 设置 / 关于 shown` : `我的 content missing; text head="${(await bodyNorm()).slice(0, 120).replace(/\n/g, ' / ')}"`)
  await shot('05-tab-my.png', '我的 tab')
  await snapshot('tabMy')

  await clickTab('首页')
  const backHome = await waitBody((t) => t.startsWith('搜索') && t.includes('输入关键词开始搜索') && t.includes('聚合搜索'), { timeout: 8000, interval: 120 })
  const navBackHome = await navState()
  check('tabs.backHome', !!backHome && JSON.stringify(stackPath(navBackHome)) === JSON.stringify([['lxm.HomeScreen:active']]), backHome ? `首页 active; stack=${JSON.stringify(stackPath(navBackHome))}` : `首页 content missing; text head="${(await bodyNorm()).slice(0, 120).replace(/\n/g, ' / ')}"`)
  checkNoErrors('tabs', mTabs)

  // -------------------------------------------------------------------------
  // 4. Settings: 我的 → 设置 → every group opens and renders content
  // -------------------------------------------------------------------------
  currentPhase = 'settings'
  const mSettings = mark()
  const SETTING_GROUPS = [
    { id: 'basic', name: '基本设置', shot: '07-settings-basic', markers: ['通透模式', '启动后自动播放音乐', '启动后打开播放详情页', '系统安全区额外留白', '分享方式', '语言'] },
      // Web/UWP hides Android-only player rows (audio focus/offload, Bluetooth/notification lyrics, cache size).
      { id: 'player', name: '播放设置', shot: '08-settings-player', markers: ['记住播放进度', '自动清空已播放列表', '优先播放的音质（如果可用）'] },
    { id: 'lyric-desktop', name: '桌面歌词', shot: '09-settings-lyric-desktop', markers: ['显示歌词', '锁定歌词', '歌词字体大小', '歌词水平对齐方式', '歌词垂直对齐方式'] },
    { id: 'search', name: '搜索设置', shot: '10-settings-search', markers: ['显示热门搜索', '显示历史搜索记录'] },
    { id: 'list', name: '列表设置', shot: '11-settings-list', markers: ['点击歌曲时自动切换到当前列表播放', '显示歌曲专辑名', '显示歌曲时长', '添加歌曲到列表时的位置'] },
      // MP3/FLAC tags (title/artist/album, cover, lyrics) are embedded on web/UWP too.
      { id: 'download', name: '下载设置', shot: '12-settings-download', markers: ['启用下载功能', '下载目录', '最大同时下载数', '文件命名方式', '嵌入歌曲数据'] },
    { id: 'source', name: '音源设置', shot: '13-settings-source', markers: ['自定义音源', '自定义源管理'] },
    { id: 'backup', name: '备份与恢复', shot: '14-settings-backup', markers: ['导入列表', '导出列表', '重置所有设置', '确认重置'] },
    { id: 'other', name: '其他', shot: '15-settings-other', markers: ['资源缓存管理', '清理缓存', '错误日志', '编辑规则'] },
  ]

  await clickTab('我的')
  const myForSettings = await waitMyPage()
  if (!myForSettings) throw new Error('My page did not render before opening Settings')
  await btnHome('设置').click({ timeout: 5000 })
  const settingsList = await waitSettingsList(8000)
  check('settings.list', !!settingsList, settingsList ? `设置 list with 9 groups; text head="${settingsList.slice(0, 80).replace(/\n/g, ' / ')}"` : 'settings list did not render')
  check('settings.list.backButton', (await home.locator('[role=button][aria-label="我的"]').count()) > 0, 'header back button (aria-label 我的) present on settings list')
  await shot('06-settings-list.png', '设置列表')
  await snapshot('settingsList')

  let dynamicBefore = null
  let dynamicAfter = null
  let dynamicStorage = null
  for (const group of SETTING_GROUPS) {
    const groupBtn = btnHome(group.name)
    await groupBtn.click({ timeout: 5000 })
    const readyGroup = await waitFor(async () => {
      const t = await bodyNorm()
      return t.startsWith(group.name) && group.markers.every((m) => t.includes(m)) ? t : null
    }, { timeout: 9000, interval: 120 })
    const missing = readyGroup ? [] : group.markers.filter((m) => !norm(readyGroup || '').includes(m))
    const controls = await home.locator('[role=checkbox], [role=slider], [role=button][aria-label]').count()
    check(`settings.${group.id}.render`, !!readyGroup, readyGroup ? `heading "${group.name}"; markers ${group.markers.length}/${group.markers.length}; interactive controls=${controls}` : `group content missing; missing markers=${JSON.stringify(missing)}; text head="${(await bodyNorm()).slice(0, 140).replace(/\n/g, ' / ')}"`)

    if (group.id === 'basic') {
      const dyn = home.locator('[role=checkbox]').filter({ hasText: '通透模式' }).first()
      await dyn.waitFor({ state: 'visible', timeout: 5000 })
      dynamicBefore = await dyn.getAttribute('aria-checked')
      await dyn.click()
      const toggled = await waitFor(async () => (await dyn.getAttribute('aria-checked')) === 'true', { timeout: 5000, interval: 100 })
      await sleep(500)
      dynamicAfter = await dyn.getAttribute('aria-checked')
      const storage = await readStorage()
      dynamicStorage = { dynamicBg: storage.setting?.['theme.dynamicBg'], isAgreePact: storage.setting?.['common.isAgreePact'] }
      check('settings.dynamicBg.toggle', dynamicBefore === 'false' && !!toggled && dynamicAfter === 'true', `通透模式 aria-checked ${dynamicBefore} -> ${dynamicAfter}`)
      check('settings.dynamicBg.persisted', dynamicStorage.dynamicBg === true && dynamicStorage.isAgreePact === true, `localStorage @setting_v1: theme.dynamicBg=${JSON.stringify(dynamicStorage.dynamicBg)}, common.isAgreePact=${JSON.stringify(dynamicStorage.isAgreePact)}`)
    }

    await shot(group.shot, `设置 · ${group.name}${group.id === 'basic' ? '（通透模式已开启）' : ''}`)
    if (group.id === 'basic') await snapshot('settingsBasic')

    // Back to the settings list via the header back button (aria-label 设置).
    await home.locator('[role=button][aria-label="设置"]').first().click({ timeout: 5000 })
    const backToList = await waitSettingsList(8000)
    if (!backToList) throw new Error(`did not return to the settings list after ${group.name}`)
  }
  // Back to 我的 via the header back button (aria-label 我的), then home.
  await home.locator('[role=button][aria-label="我的"]').first().click({ timeout: 5000 })
  const backToMy = await waitMyPage(8000)
  check('settings.backToMy', !!backToMy, backToMy ? 'settings list → 我的 via header back button' : 'did not return to 我的')
  await clickTab('首页')
  const homeAfterSettings = await waitBody((t) => t.startsWith('搜索') && t.includes('输入关键词开始搜索'), { timeout: 8000, interval: 120 })
  if (!homeAfterSettings) throw new Error('did not return to Home after Settings')
  checkNoErrors('settings', mSettings)

  // -------------------------------------------------------------------------
  // 5. Search: 周杰伦 -> >5 rows across sources
  // -------------------------------------------------------------------------
  currentPhase = 'search'
  const mSearch = mark()
  const searchInput = home.locator('input').first()
  await searchInput.click({ timeout: 5000 })
  await searchInput.fill('周杰伦')
  await sleep(300)
  await searchInput.press('Enter')
  const searchFirst = await waitFor(async () => {
    const rows = await readRows()
    if (rows.length > 5 && rows.some((r) => r.text.includes('枫')) && rows.some((r) => r.text.includes('周杰伦'))) return rows
    return null
  }, { timeout: 30000, interval: 400 })
  await sleep(1300) // let the remaining sources merge in
  const searchRows = await readRows()
  const searchSourceCounts = {}
  for (const row of searchRows) {
    const src = rowSource(row.text)
    if (src) searchSourceCounts[src] = (searchSourceCounts[src] || 0) + 1
  }
  const searchSources = Object.keys(searchSourceCounts)
  const kwFengIdx = searchRows.findIndex((r) => r.text.startsWith('枫') && rowSource(r.text) === 'kw')
  check('search.results', !!searchFirst && searchRows.length > 5, `${searchRows.length} song rows; sources=${JSON.stringify(searchSourceCounts)}`)
  check('search.multiSource', searchSources.length >= 2, `distinct sources: ${searchSources.join(', ') || 'none'}`)
  check('search.kwFengRow', kwFengIdx >= 0 && searchRows[kwFengIdx].text.includes('周杰伦'), kwFengIdx >= 0 ? `row[${kwFengIdx}] = "${searchRows[kwFengIdx].text}"` : `no 枫/kw row among ${searchRows.length} rows`)
  const eSearch = checkNoErrors('search', mSearch)
  if (eSearch.nonFatalLogs.length) {
    info('search.nonFatalSourceLogs', `${eSearch.nonFatalLogs.length} non-fatal [log] error entr${eSearch.nonFatalLogs.length === 1 ? 'y' : 'ies'} (an upstream source failed while the other sources still filled the aggregated list; not console.error/pageerror): ${[...new Set(eSearch.nonFatalLogs.map((l) => l.text.split('\n')[0]))].join(' | ')}`)
  }
  await shot('16-search-results.png', '搜索结果：周杰伦')
  await snapshot('search')

  // -------------------------------------------------------------------------
  // 6. Custom source: import fixture via file chooser, activate, verify init
  // -------------------------------------------------------------------------
  currentPhase = 'source'
  const mSource = mark()
  await clickTab('我的')
  if (!(await waitMyPage(8000))) throw new Error('My page did not render before source setup')
  await btnHome('设置').click({ timeout: 5000 })
  if (!(await waitSettingsList(8000))) throw new Error('settings list did not render before source setup')
  await btnHome('音源设置').click({ timeout: 5000 })
  const sourceEmpty = await waitBody((t) => t.startsWith('音源设置') && t.includes('自定义音源') && t.includes('尚未导入自定义音源'), { timeout: 8000, interval: 120 })
  check('source.emptyState', !!sourceEmpty, sourceEmpty ? '音源设置 shows 尚未导入自定义音源 empty state' : `empty state missing; text="${(await bodyNorm()).slice(0, 160).replace(/\n/g, ' / ')}"`)

  await btnHome('自定义源管理').click({ timeout: 5000 })
  const modalOpen = await waitFor(async () => {
    const t = await bodyNorm()
    const closeFooter = page.locator('[role=button]').filter({ hasText: /^关闭$/ }).first()
    const hasClose = (await closeFooter.count()) > 0 && (await closeFooter.isVisible())
    return t.includes('自定义源管理（实验性）') && t.includes('暂无自定义源') && hasClose ? t : null
  }, { timeout: 8000, interval: 120 })
  check('source.modalOpen', !!modalOpen, modalOpen ? '自定义源管理（实验性） dialog opened with 暂无自定义源 and 关闭/导入 buttons' : 'source manager dialog did not open')
  await shot('17-source-modal-empty.png', '自定义源管理（空）')

  await page.locator('[role=button]').filter({ hasText: /^导入$/ }).first().click({ timeout: 5000 })
  const importMenu = await waitFor(async () => {
    const local = page.locator('[role=button]').filter({ hasText: /^本地导入$/ }).first()
    const online = page.locator('[role=button]').filter({ hasText: /^在线导入$/ }).first()
    return (await local.count()) > 0 && (await local.isVisible()) && (await online.count()) > 0 && (await online.isVisible()) ? true : null
  }, { timeout: 6000, interval: 100 })
  check('source.importMenu', !!importMenu, '导入 dropdown shows 本地导入 / 在线导入')

  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10000 }),
    page.locator('[role=button]').filter({ hasText: /^本地导入$/ }).first().click(),
  ])
  await fileChooser.setFiles(fixturePath)
  const imported = await waitFor(async () => {
    const t = await bodyNorm()
    const homeText = norm(await home.innerText())
    return t.includes('Zygote Test Source') && t.includes('v1.0.0') && t.includes('允许显示更新弹窗') && t.includes('Local E2E fixture') && homeText.includes('Zygote Test Source') ? { t, homeText } : null
  }, { timeout: 12000, interval: 150 })
  check('source.imported', !!imported, imported ? 'dialog and 音源设置 list both show "Zygote Test Source" v1.0.0 (Zygote, Local E2E fixture)' : `imported item missing; text="${(await bodyNorm()).slice(-260).replace(/\n/g, ' / ')}"`)
  const storageAfterImport = await readStorage()
  check('source.stored', storageAfterImport.userApiRaw.includes('Zygote Test Source') && storageAfterImport.userApiIds.length === 1, `@user_api__ contains source; stored scripts=${storageAfterImport.userApiIds.length} (${storageAfterImport.userApiIds.join(', ')}); keys=${storageAfterImport.keys.filter((k) => k.startsWith('@user_api')).join(', ')}`)
  await shot('18-source-modal-imported.png', '自定义源管理（已导入 Zygote Test Source）')
  await snapshot('sourceImported')

  // Close the dialog with its footer 关闭 button.
  await page.locator('[role=button]').filter({ hasText: /^关闭$/ }).first().click({ timeout: 5000 })
  const modalClosed = await waitFor(async () => {
    const t = await bodyNorm()
    return !t.includes('自定义源管理（实验性）') && !t.includes('允许显示更新弹窗') ? t : null
  }, { timeout: 7000, interval: 120 })
  check('source.modalClosed', !!modalClosed, modalClosed ? 'dialog dismissed; back on 音源设置' : 'source manager dialog did not close')

  // Activate the imported source: click its checkbox (role=checkbox, not a button).
  const sourceCheckbox = home.locator('[role=checkbox]').filter({ hasText: 'Zygote Test Source' }).first()
  await sourceCheckbox.waitFor({ state: 'visible', timeout: 5000 })
  const sourceCheckedBefore = await sourceCheckbox.getAttribute('aria-checked')
  await sourceCheckbox.click()
  const activated = await waitFor(async () => {
    const checked = await sourceCheckbox.getAttribute('aria-checked')
    const ownText = norm(await sourceCheckbox.innerText())
    const t = await bodyNorm()
    return checked === 'true' && ownText.includes('[初始化成功]') && t.includes('初始化成功') ? { checked, ownText, t } : null
  }, { timeout: 15000, interval: 200 })
  check('source.activateUi', sourceCheckedBefore === 'false' && !!activated, activated ? `checkbox aria-checked ${sourceCheckedBefore} -> ${activated.checked}; text="${activated.ownText}"` : `checkbox did not reach 初始化成功 (before=${sourceCheckedBefore}, now=${await sourceCheckbox.getAttribute('aria-checked')}, text="${norm(await sourceCheckbox.innerText().catch(() => ''))}")`)

  const lxInfo = await page.evaluate(async () => {
    const lx = window.lx || {}
    let resolved = null
    try {
      resolved = await Promise.race([lx.apiInitPromise?.[0], new Promise((resolve) => setTimeout(() => resolve('__timeout__'), 5000))])
    } catch (err) {
      resolved = `rejected:${err?.message || err}`
    }
    let setting = null
    try { setting = JSON.parse(localStorage.getItem('@setting_v1') || 'null') } catch {}
    return {
      apis: Object.keys(lx.apis || {}),
      kwApi: Object.keys(lx.apis?.kw || {}),
      getMusicUrlType: typeof lx.apis?.kw?.getMusicUrl,
      initSettled: lx.apiInitPromise?.[1],
      resolved,
      apiSource: setting?.['common.apiSource'] || null,
      qualityList: lx.qualityList && typeof lx.qualityList === 'object' ? Object.keys(lx.qualityList) : [],
    }
  })
  const storageActive = await readStorage()
  const activeSourceId = storageActive.setting?.['common.apiSource']
  check('source.lxApis', lxInfo.getMusicUrlType === 'function' && lxInfo.apis.includes('kw'), `window.lx.apis=${JSON.stringify(lxInfo.apis)}; kw keys=${JSON.stringify(lxInfo.kwApi)}; typeof getMusicUrl=${lxInfo.getMusicUrlType}`)
  check('source.apiInitPromise', lxInfo.resolved === true && lxInfo.initSettled === true, `await window.lx.apiInitPromise[0] resolved=${JSON.stringify(lxInfo.resolved)}; settled flag=${JSON.stringify(lxInfo.initSettled)}`)
  check('source.activeSetting', /^user_api_/.test(activeSourceId || '') && storageActive.userApiIds.includes(activeSourceId) && activeSourceId === lxInfo.apiSource, `common.apiSource=${activeSourceId}; stored script ids=${JSON.stringify(storageActive.userApiIds)}; lx setting=${lxInfo.apiSource}`)
  await shot('19-source-active.png', '音源设置：Zygote Test Source 已激活 [初始化成功]')
  await snapshot('sourceActive')
  checkNoErrors('source', mSource)

  // -------------------------------------------------------------------------
  // 7. Playback: return Home, search again, play 枫 kw, pause/play, next/prev,
  //    PlayDetail push + controls + back
  // -------------------------------------------------------------------------
  currentPhase = 'playback'
  const mPlay = mark()
  await home.locator('[role=button][aria-label="设置"]').first().click({ timeout: 5000 })
  if (!(await waitSettingsList(8000))) throw new Error('settings list did not render after source activation')
  await clickTab('首页')
  const homeForPlayback = await waitFor(async () => {
    const selected = await tab('首页').getAttribute('aria-selected')
    const t = await bodyNorm()
    const inputCount = await home.locator('input').count()
    return selected === 'true' && inputCount > 0 && t.startsWith('搜索') ? true : null
  }, { timeout: 8000, interval: 120 })
  if (!homeForPlayback) throw new Error('could not return to Home search view for playback')

  // Search again: leaving Home unmounts the Search view, so repeat the query.
  const playSearchInput = home.locator('input').first()
  await playSearchInput.click({ timeout: 5000 })
  await playSearchInput.fill('周杰伦')
  await sleep(300)
  await playSearchInput.press('Enter')
  const playRowsReady = await waitFor(async () => {
    const rows = await readRows()
    const feng = rows.findIndex((r) => r.text.startsWith('枫') && rowSource(r.text) === 'kw')
    const sunny = rows.findIndex((r) => r.text.startsWith('晴天') && rowSource(r.text) === 'kw')
    return rows.length > 5 && feng >= 0 && sunny >= 0 ? { rows, feng, sunny } : null
  }, { timeout: 30000, interval: 400 })
  check('search.playbackRows', !!playRowsReady, playRowsReady ? `${playRowsReady.rows.length} rows; 枫/kw at [${playRowsReady.feng}], 晴天/kw at [${playRowsReady.sunny}]` : `results for playback missing 枫/kw or 晴天/kw; rows=${(await readRows()).length}`)
  if (!playRowsReady) throw new Error('second search did not yield the 枫/kw and 晴天/kw rows needed for playback')
  await sleep(1200)
  await shot('20-search-results-for-playback.png', '搜索结果（自定义源激活后，用于播放）')

  // Click the first kw result: 枫.
  const rowsBeforeClick = await readRows()
  let fengRow = rowsBeforeClick.findIndex((r) => r.text.startsWith('枫') && rowSource(r.text) === 'kw')
  if (fengRow < 0) fengRow = playRowsReady.feng
  await home.locator('[role=button][aria-selected]').nth(fengRow).click({ timeout: 5000 })
  const firstPlay = await waitAdvancing('枫', { minPos: 0.2, timeout: 15000 })
  check('play.first.state', !!firstPlay, firstPlay ? `state=${firstPlay.bridge.state} (Playing); position ${firstPlay.p1} -> ${firstPlay.p2} (> 0.2); duration=${firstPlay.bridge.duration}s (> 1); title=${firstPlay.bridge.queue[0]?.title}` : `player did not reach state 3 with advancing position > 0.2; bridge=${JSON.stringify(await bridgeState())}`)
  const firstBridge = await bridgeState()
  // The native queue holds the real track plus its end placeholder ("…/default").
  const isEndPlaceholder = (id) => /\/default$/.test(String(id || '')) || /__default$/.test(String(id || ''))
  const firstQueueOk = !!firstBridge && firstBridge.queue.length >= 2 && firstBridge.queue[0].title === '枫' && firstBridge.queue[0].url.endsWith('/assets/Silence02s.mp3') && firstBridge.queue[1].title === '枫' && isEndPlaceholder(firstBridge.queue[1].id)
  check('play.first.queue', firstQueueOk, firstBridge ? `queue=${firstBridge.queue.length} [${firstBridge.queue.map((t) => `${t.title}${isEndPlaceholder(t.id) ? '(end-placeholder)' : ''}`).join(', ')}]; queue[0].url=${firstBridge.queue[0]?.url}` : 'no __ZYGOTE_PLAYER__ bridge')
  const barPlaying = (await readHomeBar()).map((b) => b.label)
  check('play.first.bar', barPlaying.includes('枫 - 周杰伦') && barPlaying.includes('暂停') && barPlaying.includes('下一曲') && !barPlaying.includes('播放'), `player bar: ${barPlaying.join(' | ')}`)
  await shot('21-playback-playing.png', '播放中：枫（测试音源 2s 静音 MP3）')
  await snapshot('playing')

  // Pause: state 3 -> 2 and the position must hold still.
  await home.locator('[role=button][aria-label="暂停"]').last().click({ timeout: 5000 })
  const paused1 = await waitFor(async () => {
    const b = await bridgeState()
    return b && b.state === 2 && b.queue[0]?.title === '枫' ? b : null
  }, { timeout: 6000, interval: 80 })
  await sleep(650)
  const paused2 = await bridgeState()
  check('play.pause.state', !!paused1 && paused2?.state === 2 && paused2?.queue[0]?.title === '枫', paused2 ? `state=${paused2.state} (Paused); title=${paused2.queue[0]?.title}; position=${paused2.position}` : 'did not enter Paused state')
  check('play.pause.positionStable', !!paused1 && !!paused2 && Math.abs(paused2.position - paused1.position) <= 0.06, paused1 && paused2 ? `position ${paused1.position} -> ${paused2.position} over ~650ms while paused` : 'n/a')
  const barPaused = (await readHomeBar()).map((b) => b.label)
  check('play.pause.bar', barPaused.includes('播放') && !barPaused.includes('暂停'), `player bar: ${barPaused.join(' | ')}`)
  await shot('22-playback-paused.png', '暂停状态')
  await snapshot('paused')

  // Resume: state 2 -> 3 with advancing position.
  await home.locator('[role=button][aria-label="播放"]').last().click({ timeout: 5000 })
  const resumed = await waitAdvancing('枫', { minPos: 0.2, timeout: 10000 })
  check('play.resume', !!resumed, resumed ? `state=${resumed.bridge.state} (Playing); position ${resumed.p1} -> ${resumed.p2}; title=${resumed.bridge.queue[0]?.title}` : `did not resume; bridge=${JSON.stringify(await bridgeState())}`)

  // Play a second song (晴天 kw) so next/prev have a real neighbour to switch to.
  const rowsForSecond = await readRows()
  let sunnyRow = rowsForSecond.findIndex((r) => r.text.startsWith('晴天') && rowSource(r.text) === 'kw')
  if (sunnyRow < 0) sunnyRow = playRowsReady.sunny
  await home.locator('[role=button][aria-selected]').nth(sunnyRow).click({ timeout: 5000 })
  const secondPlay = await waitAdvancing('晴天', { minPos: 0.2, timeout: 15000 })
  check('play.secondSong', !!secondPlay && secondPlay.bridge.queue[0]?.url.endsWith('/assets/Silence02s.mp3'), secondPlay ? `state=${secondPlay.bridge.state}; position ${secondPlay.p1} -> ${secondPlay.p2}; duration=${secondPlay.bridge.duration}s; title=${secondPlay.bridge.queue[0]?.title}; url=${secondPlay.bridge.queue[0]?.url}` : `晴天 did not start playing; bridge=${JSON.stringify(await bridgeState())}`)
  const barSecond = (await readHomeBar()).map((b) => b.label)
  check('play.secondSong.bar', barSecond.includes('晴天 - 周杰伦') && barSecond.includes('暂停'), `player bar: ${barSecond.join(' | ')}`)
  const storageAfterPlay = await readStorage()
  const playInfoStored = storageAfterPlay.playInfoRaw.length > 0
  check('play.listUpdated', storageAfterPlay.listRaw.includes('枫') && storageAfterPlay.listRaw.includes('晴天') && playInfoStored, `@list__default contains 枫 & 晴天 (${storageAfterPlay.listRaw.length} bytes); @play_info stored=${playInfoStored} (${storageAfterPlay.playInfoRaw.length} bytes)`)

  // Next on the Home player bar: pause mid-track first, then 下一曲 must start the other song.
  const beforeNext = await pauseOnHome()
  const nextFrom = beforeNext.queue[0].title
  const nextExpect = otherSong(nextFrom)
  await home.locator('[role=button][aria-label="下一曲"]').last().click({ timeout: 5000 })
  const nextPlay = await waitAdvancing(nextExpect, { minPos: 0.15, timeout: 12000 })
  check('play.next', !!nextPlay, nextPlay ? `paused on ${nextFrom} -> 下一曲 started ${nextPlay.bridge.queue[0]?.title} (state=${nextPlay.bridge.state}; position ${nextPlay.p1} -> ${nextPlay.p2})` : `expected ${nextExpect} after 下一曲 from paused ${nextFrom}; bridge=${JSON.stringify(await bridgeState())}`)
  await shot('23-playback-next.png', '首页下一曲后（切到另一首）')
  await snapshot('afterNext')

  // Open PlayDetail by clicking the player bar title.
  await home.locator('[role=button][aria-label$=" - 周杰伦"]').first().click({ timeout: 5000 })
  const detailOpen = await waitFor(async () => {
    const n = await navState()
    const p = stackPath(n)
    return p.length === 1 && p[0].length === 2 && p[0][0] === 'lxm.HomeScreen:active' && p[0][1] === 'lxm.PlayDetailScreen:active' ? n : null
  }, { timeout: 7000, interval: 100 })
  await detail.waitFor({ state: 'visible', timeout: 5000 })
  await sleep(500)
  const detailInfo = await page.evaluate(() => {
    const root = document.querySelector('[data-zygote-screen="lxm.PlayDetailScreen"]')
    if (!root) return null
    const r = root.getBoundingClientRect()
    const buttons = [...root.querySelectorAll('[role=button][aria-label]')].map((el) => el.getAttribute('aria-label'))
    const tabs = [...root.querySelectorAll('[role=tab]')].map((el) => ({ label: el.getAttribute('aria-label'), selected: el.getAttribute('aria-selected') }))
    return {
      text: (root.innerText || '').replace(/\n{2,}/g, '\n').trim(),
      buttons,
      tabs,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      status: root.getAttribute('data-zygote-status'),
    }
  })
  const detailTitle = (detailInfo?.text || '').split('\n')[0]?.trim()
  check('playdetail.open', !!detailOpen && !!detailInfo && detailInfo.rect.w > 0 && detailInfo.text.includes('周杰伦') && ['枫', '晴天'].some((t) => detailInfo.text.includes(t)), detailInfo ? `stack=${JSON.stringify(stackPath(detailOpen))}; screen status=${detailInfo.status}; rect=${detailInfo.rect.w}x${detailInfo.rect.h}; title=${detailTitle}` : `PlayDetail was not pushed; stack=${JSON.stringify(stackPath(await navState()))}`)
  check('playdetail.controls', !!detailInfo && ['返回', '上一曲', '下一曲', '播放器设置'].every((l) => detailInfo.buttons.includes(l)) && ['封面', '歌词'].every((l) => detailInfo.tabs.some((t) => t.label === l)) && detailInfo.buttons.some((l) => /^「(枫|晴天)」的评论$/.test(l || '')), detailInfo ? `buttons: ${detailInfo.buttons.join(' | ')}; tabs: ${detailInfo.tabs.map((t) => `${t.label}${t.selected === 'true' ? '*' : ''}`).join(' | ')}` : 'no PlayDetail DOM')
  await shot('24-playdetail.png', '播放详情页')
  await snapshot('playdetail')

  // 上一曲 in PlayDetail: pause mid-track, then prev must start the other song.
  const beforePrev = await pauseInDetail()
  const prevFrom = beforePrev.queue[0].title
  const prevExpect = otherSong(prevFrom)
  await detail.locator('[role=button][aria-label="上一曲"]').first().click({ timeout: 5000 })
  const prevPlay = await waitAdvancing(prevExpect, { minPos: 0.15, timeout: 12000 })
  check('playdetail.prev', !!prevPlay, prevPlay ? `paused on ${prevFrom} -> 上一曲 started ${prevPlay.bridge.queue[0]?.title} (state=${prevPlay.bridge.state}; position ${prevPlay.p1} -> ${prevPlay.p2})` : `expected ${prevExpect} after 上一曲 from paused ${prevFrom}; bridge=${JSON.stringify(await bridgeState())}`)

  // 下一曲 in PlayDetail: same pattern, switches back.
  const beforeNextDetail = await pauseInDetail()
  const nextDetailFrom = beforeNextDetail.queue[0].title
  const nextDetailExpect = otherSong(nextDetailFrom)
  await detail.locator('[role=button][aria-label="下一曲"]').first().click({ timeout: 5000 })
  const nextDetailPlay = await waitAdvancing(nextDetailExpect, { minPos: 0.15, timeout: 12000 })
  check('playdetail.next', !!nextDetailPlay, nextDetailPlay ? `paused on ${nextDetailFrom} -> 下一曲 started ${nextDetailPlay.bridge.queue[0]?.title} (state=${nextDetailPlay.bridge.state}; position ${nextDetailPlay.p1} -> ${nextDetailPlay.p2})` : `expected ${nextDetailExpect} after 下一曲 from paused ${nextDetailFrom}; bridge=${JSON.stringify(await bridgeState())}`)
  await waitMidTrack(['枫', '晴天'], { lo: 0.3, hi: 1.0, timeout: 6000 })
  await shot('25-playdetail-after-controls.png', '播放详情页（上一曲/下一曲后）')
  await snapshot('playdetailAfterControls')

  // Back from PlayDetail: pop the stack, playback keeps going on Home.
  await detail.locator('[role=button][aria-label="返回"]').first().click({ timeout: 5000 })
  const detailClosed = await waitFor(async () => {
    const p = stackPath(await navState())
    return p.length === 1 && p[0].length === 1 && p[0][0] === 'lxm.HomeScreen:active' ? p : null
  }, { timeout: 7000, interval: 100 })
  const detailGone = await waitFor(async () => (await page.locator('[data-zygote-screen="lxm.PlayDetailScreen"]').count()) === 0, { timeout: 7000, interval: 100 })
  // Give the Home list a moment to restore after the pop transition: the list
  // is virtualized and may re-render a tick after the stack pops. A permanent
  // blank Home content area is a real regression (it used to restore instantly).
  const rowsAfterBack = await waitFor(async () => {
    const rows = await readRows()
    return rows.length > 5 ? rows : null
  }, { timeout: 3500, interval: 150 })
  const playbackAfterBack = await waitAdvancing(['枫', '晴天'], { minPos: 0.15, timeout: 12000 })
  const homeTextAfterBack = (await bodyNorm()).slice(0, 160).replace(/\n/g, ' / ')
  check('playdetail.back', !!detailClosed && !!detailGone && !!rowsAfterBack && !!playbackAfterBack, `stack=${JSON.stringify(detailClosed || stackPath(await navState()))}; PlayDetail unmounted=${!!detailGone}; home rows=${rowsAfterBack?.length ?? 0} (searched list expected >5 after back); playback state=${playbackAfterBack?.bridge.state} title=${playbackAfterBack?.bridge.queue[0]?.title}; home text="${homeTextAfterBack}"`)
  await shot('26-after-detail-back.png', '从播放详情返回首页（播放继续）')
  await snapshot('afterDetailBack')
  checkNoErrors('playback', mPlay)

  // -------------------------------------------------------------------------
  // 8. Persistence across reload
  // -------------------------------------------------------------------------
  currentPhase = 'persistence'
  const preReload = await readStorage()
  const preReloadOk = preReload.setting?.['theme.dynamicBg'] === true && preReload.setting?.['common.isAgreePact'] === true && /^user_api_/.test(preReload.setting?.['common.apiSource'] || '') && preReload.userApiRaw.includes('Zygote Test Source') && preReload.listRaw.includes('枫') && preReload.listRaw.includes('晴天') && preReload.playInfoRaw.length > 0
  check('persist.beforeReload', preReloadOk, `dynamicBg=${preReload.setting?.['theme.dynamicBg']}; isAgreePact=${preReload.setting?.['common.isAgreePact']}; apiSource=${preReload.setting?.['common.apiSource']}; listLen=${preReload.listRaw.length}; userApiLen=${preReload.userApiRaw.length}; playInfoLen=${preReload.playInfoRaw.length}`)
  await snapshot('beforeReload')

  const mReload = mark()
  await page.reload({ waitUntil: 'load', timeout: 30000 })
  const reloadReady = await waitFor(async () => page.evaluate(() => window.__ZYGOTE_READY__ === true), { timeout: 30000, interval: 150 })
  const reloadSplashGone = await waitFor(async () => page.evaluate(() => !document.getElementById('boot-splash')), { timeout: 8000, interval: 100 })
  // Wait for the restored player bridge and the active user API to come back.
  const reloadPlayerReady = await waitFor(async () => page.evaluate(() => {
    const p = window.__ZYGOTE_PLAYER__
    if (!p) return false
    try {
      const title = p.getQueue()[0]?.title
      return ['枫', '晴天'].includes(title)
    } catch { return false }
  }), { timeout: 10000, interval: 200 })
  const reloadLxReady = await waitFor(async () => page.evaluate(() => typeof window.lx?.apis?.kw?.getMusicUrl === 'function' && window.lx?.apiInitPromise?.[1] === true), { timeout: 15000, interval: 250 })
  await sleep(1200)
  const reloadInfo = await page.evaluate(async () => {
    const nav = window.__ZYGOTE_NAV__
    const s = nav?.getState()
    const bootErrors = window.__ZYGOTE_BOOT_ERRORS__ || []
    const bootErrorEl = document.getElementById('boot-error')
    const visibleAccept = [...document.querySelectorAll('[role=button]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && /^接受/.test((el.innerText || '').trim()) }).length
    const bodyText = (document.body.innerText || '').replace(/\n{2,}/g, '\n').trim()
    const lx = window.lx || {}
    let resolved = null
    try {
      resolved = await Promise.race([lx.apiInitPromise?.[0], new Promise((resolve) => setTimeout(() => resolve('__timeout__'), 5000))])
    } catch (err) {
      resolved = `rejected:${err?.message || err}`
    }
    let setting = null
    try { setting = JSON.parse(localStorage.getItem('@setting_v1') || 'null') } catch {}
    const keys = Object.keys(localStorage)
    const listRaw = localStorage.getItem('@list__default') || ''
    const userApiRaw = localStorage.getItem('@user_api__') || ''
    const p = window.__ZYGOTE_PLAYER__
    let bridge = null
    if (p) {
      const q = p.getQueue()
      bridge = { state: p.getState(), position: Number((p.getPosition() || 0).toFixed(3)), duration: Number((p.getDuration() || 0).toFixed(3)), currentTrack: p.getCurrentTrack(), queueLength: q.length, title: q[0]?.title ?? null, url: String(q[0]?.url ?? '') }
    }
    const barLabels = [...document.querySelectorAll('[data-zygote-screen="lxm.HomeScreen"] [role=button][aria-label]')].map((el) => { const r = el.getBoundingClientRect(); return { label: el.getAttribute('aria-label'), w: r.width, h: r.height } }).filter((b) => b.w > 0 && b.h > 0 && (/^(播放|暂停|下一曲|上一曲)$/.test(b.label) || / - 周杰伦$/.test(b.label) || ['枫', '晴天'].includes(b.label))).map((b) => b.label)
    return {
      ready: window.__ZYGOTE_READY__ === true,
      bootErrors,
      bootErrorText: (bootErrorEl?.textContent || '').trim(),
      splash: !!document.getElementById('boot-splash'),
      nav: s ? { stacks: s.stacks.map((st) => st.screens.map((sc) => `${sc.componentName}:${sc.status}`)), overlays: s.overlays.map((o) => o.componentName), modals: (s.modals || []).map((m) => m.componentName) } : null,
      bodyText: bodyText.slice(0, 1500),
      visibleAccept,
      hasPactText: bodyText.includes('许可协议'),
      lx: { apis: Object.keys(lx.apis || {}), kwApi: Object.keys(lx.apis?.kw || {}), getMusicUrlType: typeof lx.apis?.kw?.getMusicUrl, settled: lx.apiInitPromise?.[1], resolved },
      setting,
      keys,
      listRaw,
      userApiRaw,
      bridge,
      barLabels,
    }
  })
  const preActive = preReload.setting?.['common.apiSource']
  const barTitle = reloadInfo.barLabels.find((l) => / - 周杰伦$/.test(l || '')) || null
  check('reload.ready', reloadReady === true && reloadSplashGone === true && reloadInfo.ready === true && reloadInfo.splash === false, `__ZYGOTE_READY__=${reloadInfo.ready}; splash removed=${reloadSplashGone === true && reloadInfo.splash === false}`)
  check('reload.noBootErrors', reloadInfo.bootErrors.length === 0 && reloadInfo.bootErrorText === '', reloadInfo.bootErrors.length ? JSON.stringify(reloadInfo.bootErrors).slice(0, 400) : 'bootErrors=[]; #boot-error empty')
  check('reload.noPact', reloadInfo.nav?.overlays.length === 0 && reloadInfo.visibleAccept === 0 && !reloadInfo.hasPactText, `overlays=${JSON.stringify(reloadInfo.nav?.overlays)}; visibleAcceptButtons=${reloadInfo.visibleAccept}; hasPactText=${reloadInfo.hasPactText}`)
  check('reload.home', JSON.stringify(reloadInfo.nav?.stacks) === JSON.stringify([['lxm.HomeScreen:active']]) && ['搜索', '首页', '聚合搜索', '榜单', '歌单', '我的'].every((x) => reloadInfo.bodyText.includes(x)), `stacks=${JSON.stringify(reloadInfo.nav?.stacks)}; text head="${reloadInfo.bodyText.slice(0, 100).replace(/\n/g, ' / ')}"`)
  check('reload.playerBar', !!barTitle && ['枫 - 周杰伦', '晴天 - 周杰伦'].includes(barTitle), `restored bar title="${barTitle}"; labels=${reloadInfo.barLabels.join(' | ')}`)
  check('reload.playerRestored', !!reloadPlayerReady && !!reloadInfo.bridge && reloadInfo.bridge.state === 2 && reloadInfo.bridge.duration > 1 && ['枫', '晴天'].includes(reloadInfo.bridge.title), reloadInfo.bridge ? `bridge restored: state=${reloadInfo.bridge.state} (Paused); position=${reloadInfo.bridge.position}; duration=${reloadInfo.bridge.duration}s; title=${reloadInfo.bridge.title}; queue=${reloadInfo.bridge.queueLength}` : 'no player bridge after reload')
  check('reload.lxApis', reloadLxReady === true && reloadInfo.lx.getMusicUrlType === 'function' && reloadInfo.lx.apis.includes('kw'), `window.lx.apis=${JSON.stringify(reloadInfo.lx.apis)}; kw keys=${JSON.stringify(reloadInfo.lx.kwApi)}; typeof getMusicUrl=${reloadInfo.lx.getMusicUrlType}`)
  check('reload.apiInitPromise', reloadInfo.lx.resolved === true && reloadInfo.lx.settled === true, `await window.lx.apiInitPromise[0] resolved=${JSON.stringify(reloadInfo.lx.resolved)}; settled flag=${JSON.stringify(reloadInfo.lx.settled)}`)
  check('reload.settingPersisted', reloadInfo.setting?.['theme.dynamicBg'] === true && reloadInfo.setting?.['common.isAgreePact'] === true && reloadInfo.setting?.['common.apiSource'] === preActive && /^user_api_/.test(preActive || ''), `dynamicBg=${reloadInfo.setting?.['theme.dynamicBg']}; isAgreePact=${reloadInfo.setting?.['common.isAgreePact']}; apiSource=${reloadInfo.setting?.['common.apiSource']} (before reload: ${preActive})`)
  check('reload.sourceStorage', reloadInfo.userApiRaw.includes('Zygote Test Source') && reloadInfo.keys.includes('@user_api__' + preActive), `@user_api__ still contains Zygote Test Source; script blob key @user_api__${preActive} present=${reloadInfo.keys.includes('@user_api__' + preActive)}`)
  check('reload.listStorage', reloadInfo.listRaw.includes('枫') && reloadInfo.listRaw.includes('晴天') && reloadInfo.keys.includes('@play_info'), `@list__default contains 枫 & 晴天; @play_info present=${reloadInfo.keys.includes('@play_info')}; keys=${reloadInfo.keys.filter((k) => /^@(list__|play_info|setting|user_api)/.test(k)).join(', ')}`)
  await shot('27-after-reload-home.png', '重载后的首页（无协议弹窗；播放栏恢复；自定义源自动初始化）')
  snapshots.afterReload = { phase: currentPhase, text: reloadInfo.bodyText, nav: reloadInfo.nav, bridge: reloadInfo.bridge, lx: reloadInfo.lx, setting: reloadInfo.setting ? { dynamicBg: reloadInfo.setting['theme.dynamicBg'], isAgreePact: reloadInfo.setting['common.isAgreePact'], apiSource: reloadInfo.setting['common.apiSource'] } : null, barLabels: reloadInfo.barLabels }

  // 我的 → 我的列表: the persisted 试听列表 still contains both played songs.
  await clickTab('我的')
  if (!(await waitMyPage(8000))) throw new Error('My page did not render after reload')
  await btnHome('我的列表').click({ timeout: 5000 })
  const myListReload = await waitFor(async () => {
    const t = await bodyNorm()
    const rows = await readRows()
    return t.includes('试听列表') && t.includes('晴天') && t.includes('枫') && t.includes('周杰伦') ? { t, rows } : null
  }, { timeout: 9000, interval: 150 })
  const songEntries = myListReload ? (myListReload.t.match(/周杰伦/g) || []).length : 0
  check('reload.mylist', !!myListReload && songEntries >= 2, myListReload ? `试听列表 shows 晴天 & 枫 (${songEntries} 周杰伦 entries; ${myListReload.rows.length} aria-selected rows): ${myListReload.rows.map((r) => r.text).join(' / ') || 'rows via text'}` : `我的列表 missing persisted songs; text="${(await bodyNorm()).slice(0, 260).replace(/\n/g, ' / ')}"`)
  await shot('28-after-reload-mylist.png', '重载后的我的列表（试听列表：晴天、枫）')
  snapshots.afterReloadMyList = { text: (await bodyNorm()).slice(0, 900) }

  // Back to 我的 → 设置 → 基本设置: 通透模式 is still checked.
  await home.locator('[role=button][aria-label="我的"]').first().click({ timeout: 5000 })
  if (!(await waitMyPage(8000))) throw new Error('did not return to 我的 from 我的列表')
  await btnHome('设置').click({ timeout: 5000 })
  if (!(await waitSettingsList(8000))) throw new Error('settings list did not render after reload')
  await btnHome('基本设置').click({ timeout: 5000 })
  const basicReload = await waitBody((t) => t.startsWith('基本设置') && t.includes('通透模式'), { timeout: 8000, interval: 120 })
  const dynReload = home.locator('[role=checkbox]').filter({ hasText: '通透模式' }).first()
  await dynReload.waitFor({ state: 'visible', timeout: 5000 })
  const dynReloadChecked = await dynReload.getAttribute('aria-checked')
  check('reload.settingUi', !!basicReload && dynReloadChecked === 'true', `基本设置 → 通透模式 aria-checked=${dynReloadChecked} (expected true)`)
  await shot('29-after-reload-settings-basic.png', '重载后的基本设置（通透模式仍开启）')
  snapshots.afterReloadBasic = { text: (await bodyNorm()).slice(0, 700), dynamicBgChecked: dynReloadChecked }

  // Back to settings list → 音源设置: the imported source is still listed, active and 初始化成功.
  await home.locator('[role=button][aria-label="设置"]').first().click({ timeout: 5000 })
  if (!(await waitSettingsList(8000))) throw new Error('did not return to settings list from 基本设置')
  await btnHome('音源设置').click({ timeout: 5000 })
  const sourceReload = await waitFor(async () => {
    const t = await bodyNorm()
    const cb = home.locator('[role=checkbox]').filter({ hasText: 'Zygote Test Source' }).first()
    if (!(await cb.count())) return null
    const checked = await cb.getAttribute('aria-checked').catch(() => null)
    const ownText = norm(await cb.innerText().catch(() => ''))
    return t.startsWith('音源设置') && t.includes('Zygote Test Source') && t.includes('[初始化成功]') && checked === 'true' ? { t, checked, ownText } : null
  }, { timeout: 15000, interval: 200 })
  check('reload.sourceListedActive', !!sourceReload, sourceReload ? `音源设置 checkbox aria-checked=${sourceReload.checked}; text="${sourceReload.ownText}"` : `source not listed/active/初始化成功 after reload; text="${(await bodyNorm()).slice(0, 260).replace(/\n/g, ' / ')}"`)
  await shot('30-after-reload-source.png', '重载后的音源设置（Zygote Test Source 仍激活并初始化成功）')
  snapshots.afterReloadSource = { text: (await bodyNorm()).slice(0, 700) }

  // -------------------------------------------------------------------------
  // Global error / network accounting
  // -------------------------------------------------------------------------
  currentPhase = 'summary'
  const eReload = checkNoErrors('reload', mReload)
  if (eReload.nonFatalLogs.length) info('reload.nonFatalSourceLogs', [...new Set(eReload.nonFatalLogs.map((l) => l.text.split('\n')[0]))].join(' | '))

  check('console.noErrors', consoleErrors.length === 0, consoleErrors.length ? JSON.stringify(consoleErrors.map((e) => `[${e.phase}] ${e.text.split('\n')[0]}`)).slice(0, 600) : 'no console.error messages during the whole run')
  check('page.noErrors', pageErrors.length === 0, pageErrors.length ? JSON.stringify(pageErrors.map((e) => `[${e.phase}] ${e.message}`)).slice(0, 600) : 'no uncaught page errors during the whole run')

  const isAppUrl = (url) => url.startsWith(baseUrl) || (fixtureNeedsForward && url.startsWith(`${FIXTURE_ORIGIN}/`))
  const appRequestFailures = requestFailures.filter((r) => isAppUrl(r.url) && !/ERR_ABORTED/.test(r.failure))
  check('network.noAppRequestFailures', appRequestFailures.length === 0, appRequestFailures.length ? JSON.stringify(appRequestFailures).slice(0, 600) : `${requestFailures.length} request failure(s) total, none for app assets (external/aborted ignored${requestFailures.length ? `: ${[...new Set(requestFailures.map((r) => r.url.replace(/\?.*$/, '').slice(0, 80)))].slice(0, 4).join(', ')}` : ''})`)
  const appHttpErrors = httpErrors.filter((h) => isAppUrl(h.url) && !/favicon\.ico/.test(h.url))
  check('network.noAppHttpErrors', appHttpErrors.length === 0, appHttpErrors.length ? JSON.stringify(appHttpErrors).slice(0, 600) : `no 4xx/5xx for app assets (${httpErrors.length} external/ignored response(s))`)

  const knownWarnings = logs.filter((l) => l.type === 'warning' && KNOWN_WARNING.test(l.text))
  info('console.toleratedWarnings', `${knownWarnings.length} tolerated react-native-web warning(s) (Animated useNativeDriver fallback); unexpected warnings=${consoleWarnings.length}`)
  if (consoleWarnings.length) info('console.unexpectedWarnings', [...new Set(consoleWarnings.map((w) => w.text.split('\n')[0].slice(0, 140)))].join(' | '))
  if (nonFatalLogs.length) info('console.nonFatalLogs', `${nonFatalLogs.length} non-fatal [log] error entr${nonFatalLogs.length === 1 ? 'y' : 'ies'} (not console.error/pageerror): ${[...new Set(nonFatalLogs.map((l) => l.text.split('\n')[0]))].join(' | ')}`)

  // Guard against reporting on a half-written bundle: if dist was rebuilt while
  // the test was running, 404s/behaviour can be inconsistent. Re-run when the
  // build is quiet.
  distAtEnd = distStamp()
  check('run.distStable', distAtStart === distAtEnd, distAtStart === distAtEnd ? `dist unchanged during run (${distAtStart})` : `dist changed during run — results unreliable, re-run after the build settles: start=${distAtStart}; end=${distAtEnd}`)
  await snapshot('final')
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
startedAt = new Date().toISOString()
startedAtMs = Date.now()
try {
  await run()
} catch (err) {
  fatalError = err instanceof Error ? err : new Error(String(err))
  console.error(`\nFATAL  [${currentPhase}] ${fatalError.stack || fatalError}`)
  if (page) {
    try {
      const file = path.join(outDir, 'failure.png')
      await page.screenshot({ path: file })
      screenshots.push({ name: 'failure.png', file, note: `failure screenshot (${currentPhase})`, phase: currentPhase })
    } catch {}
  }
  checks.push({ name: 'run.completed', pass: false, detail: `${currentPhase}: ${fatalError.message}`, phase: currentPhase })
} finally {
  try { if (browser) await browser.close() } catch {}
  try { if (server && !server.killed) server.kill() } catch {}
  await sleep(150)
  const report = writeReport()
  printSummary(report)
  const exitCode = report.result === 'PASS' ? 0 : 1
  process.exitCode = exitCode
  // Make sure lingering sockets/keep-alive handles cannot keep the test process alive.
  setTimeout(() => process.exit(exitCode), 400)
}
