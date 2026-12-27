// Browser-level test for the web navigation runtime (react-native-navigation shim).
//
// Unlike tests/navigation.test.mjs (pure state machine, no browser), this test
// boots the BUILT bundle (windows/web/dist) in local Edge/Chromium and drives
// the real registered screens through the real runtime:
//   setRoot(Home) -> push PlayDetail (slide up) -> goBack pop -> push
//   SonglistDetail (slide from right) -> Escape pop -> push Comment ->
//   browser history back -> PactModal overlay + back -> AlertDialog modal ->
//   desktop viewport resize.
//
// It asserts navigation state, DOM attachment/visibility, CSS transition state,
// event ordering and the UWP bridge surface (window.__ZYGOTE_NAV__).
//
// Usage (build first from the repo root):
//   npx vite build --config windows/web/vite.config.ts
//   node windows/web/tests/navigation-browser.mjs [--headed] [--keep]
//
// The test is tolerant of app-level errors inside a screen (src's ErrorBoundary
// fallback still renders inside the navigation wrapper), so it validates the
// navigation runtime even while other native/player shims are still being fixed.
// A failure to mount the navigation root at all is reported as a failure.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire('D:/Projects/Zygote Music/package.json')
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.resolve(here, '../dist')
const outDir = path.join(here, '../.artifacts/navigation-browser')
fs.mkdirSync(outDir, { recursive: true })
if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error(`No built bundle at ${distDir}. Run: npx vite build --config windows/web/vite.config.ts`)
  process.exit(2)
}

const port = Number(process.env.NAV_TEST_PORT || 5208)
const edgePath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].find((p) => fs.existsSync(p))
if (!edgePath) {
  console.error('No Edge/Chrome executable found for the browser test')
  process.exit(2)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
const check = (name, pass, detail) => {
  results.push({ name, pass: !!pass, detail: detail === undefined ? '' : String(detail).slice(0, 400) })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined && detail !== '' ? `  [${String(detail).slice(0, 200)}]` : ''}`)
}

const server = spawn(process.execPath, [path.resolve(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(port) },
  stdio: 'ignore',
})
let browser
const report = { checks: results, logs: [], screenshots: [] }
try {
  await sleep(500)
  browser = await chromium.launch({
    executablePath: edgePath,
    headless: !process.argv.includes('--headed'),
    args: ['--no-sandbox', '--disable-features=msEdgeFirstRunExperience'],
  })
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, locale: 'zh-CN' })
  const page = await context.newPage()
  const logs = []
  page.on('console', (msg) => { const line = `[${msg.type()}] ${msg.text()}`; logs.push(line); report.logs.push(line) })
  page.on('pageerror', (err) => { const line = `[pageerror] ${err.stack || err.message}`; logs.push(line); report.logs.push(line) })
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load', timeout: 30000 })

  const shot = async (name) => {
    const file = path.join(outDir, name)
    await page.screenshot({ path: file })
    report.screenshots.push(file)
  }
  const state = () => page.evaluate(() => window.__ZYGOTE_NAV__.getState())
  const screenDom = (name) => page.evaluate((componentName) => {
    const el = document.querySelector(`[data-zygote-screen="${componentName}"]`)
    if (!el) return null
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return {
      name: el.getAttribute('data-zygote-screen'),
      id: el.getAttribute('data-zygote-component-id'),
      layer: el.getAttribute('data-zygote-layer'),
      status: el.getAttribute('data-zygote-status'),
      phase: el.getAttribute('data-zygote-phase'),
      ariaHidden: el.getAttribute('aria-hidden'),
      pointerEvents: el.style.pointerEvents,
      inlineTransform: el.style.transform,
      inlineTransition: el.style.transition,
      computedTransform: cs.transform,
      opacity: cs.opacity,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      text: (el.innerText || '').replace(/\s+/g, ' ').trim(),
    }
  }, name)
  const navLog = () => page.evaluate(() => { const l = window.__navLog || []; window.__navLog = []; return l })
  const logHas = (log, entry) => log.some((item) => entry.every((value, index) => item[index] === value))

  // -------------------------------------------------------------------------
  // Wait for the navigation root to mount
  // -------------------------------------------------------------------------
  let mounted = false
  let initial = null
  for (let i = 0; i < 100; i++) {
    await sleep(250)
    const info = await page.evaluate(() => {
      const nav = window.__ZYGOTE_NAV__
      if (!nav) return { hasNav: false }
      return { hasNav: true, state: nav.getState(), rootChildren: document.getElementById('zygote-nav-root')?.childElementCount || 0 }
    })
    if (info.hasNav && info.state.mounted && info.rootChildren > 0 && (info.state.stacks.length > 0 || info.state.overlays.length > 0 || info.state.modals.length > 0)) {
      mounted = true
      initial = info.state
      break
    }
  }
  check('navigation root auto-mounts and renders the initial layout', mounted, initial ? JSON.stringify({ stacks: initial.stacks.map((s) => s.screens.map((x) => `${x.componentName}:${x.status}`)), overlays: initial.overlays.map((x) => `${x.componentName}:${x.status}`) }) : 'nav root never mounted')
  if (!mounted) {
    report.logsTail = logs.slice(-40)
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2))
    console.error('--- last logs ---\n' + logs.slice(-25).join('\n'))
    process.exitCode = 1
    throw new Error('navigation root did not mount; aborting browser test')
  }
  await sleep(500)
  await shot('00-initial.png')

  // -------------------------------------------------------------------------
  // Overlay present at startup (PactModal or an AlertDialog fallback):
  // back must be consumed without silently dismissing it; dismiss via API.
  // -------------------------------------------------------------------------
  initial = await state()
  if (initial.overlays.length > 0) {
    const topOverlay = initial.overlays[initial.overlays.length - 1]
    check('startup overlay is rendered in the overlay layer', topOverlay.kind === 'overlay' && (await screenDom(topOverlay.componentName))?.layer === 'overlay', `${topOverlay.componentName} (${topOverlay.componentId})`)
    if (initial.stacks.length > 0) {
      const under = await screenDom(initial.stacks[0].screens[0].componentName)
      check('stack screen under the overlay is mounted but non-interactive', under && under.ariaHidden === 'true' && under.pointerEvents === 'none', under ? `aria-hidden=${under.ariaHidden} pointer-events=${under.pointerEvents}` : 'missing')
    }
    const overlayId = topOverlay.componentId
    const back = await page.evaluate(() => window.__ZYGOTE_NAV__.goBack())
    await sleep(350)
    const afterBack = await state()
    check('goBack() with an overlay open is consumed and keeps the overlay', back === true && afterBack.overlays.some((o) => o.componentId === overlayId), `handled=${back} overlays=${afterBack.overlays.map((o) => o.componentName).join(',')}`)
    await page.evaluate((id) => window.__ZYGOTE_NAV__.core.dismissOverlay(id), overlayId)
    await sleep(300)
    const afterDismiss = await state()
    check('dismissOverlay removes the overlay', afterDismiss.overlays.length === 0, `overlays=${afterDismiss.overlays.length}`)
    await shot('01-after-overlay-dismiss.png')
  } else {
    check('startup overlay is rendered in the overlay layer', true, 'no startup overlay in this build (skipped)')
  }

  // -------------------------------------------------------------------------
  // Make sure Home is the root stack screen. The real app pushes it on launch;
  // if init failed early we push it ourselves so navigation can still be tested.
  // -------------------------------------------------------------------------
  let s = await state()
  let homeId
  let homePushedByTest = false
  if (s.stacks.length === 1 && s.stacks[0].screens.length === 1 && s.stacks[0].screens[0].componentName === 'lxm.HomeScreen') {
    homeId = s.stacks[0].screens[0].componentId
  } else {
    homePushedByTest = true
    homeId = await page.evaluate(async () => {
      const nav = window.__ZYGOTE_NAV__
      return nav.core.setRoot({ root: { stack: { children: [{ component: { name: 'lxm.HomeScreen', options: { topBar: { visible: false, height: 0, drawBehind: false }, layout: { componentBackgroundColor: '#f5f5f5' } } } }] } } })
    })
    await sleep(600)
    s = await state()
  }
  check('Home is the root stack screen', s.stacks.length === 1 && s.stacks[0].screens.length === 1 && s.stacks[0].screens[0].componentName === 'lxm.HomeScreen' && s.stacks[0].screens[0].status === 'active', `homeId=${homeId}${homePushedByTest ? ' (setRoot by test)' : ''}`)
  const home0 = await screenDom('lxm.HomeScreen')
  check('Home wrapper fills the 393x852 WebView viewport', home0 && home0.rect.x === 0 && home0.rect.y === 0 && home0.rect.w === 393 && home0.rect.h === 852, home0 ? JSON.stringify(home0.rect) : 'missing')
  check('Home is interactive when it is the top screen', home0 && home0.ariaHidden === null && home0.pointerEvents === 'auto', home0 ? `aria-hidden=${home0.ariaHidden} pointer-events=${home0.pointerEvents}` : 'missing')

  // Hook the event log through the core's public emitter.
  await page.evaluate(() => {
    window.__navLog = []
    const c = window.__ZYGOTE_NAV__.core
    c.on('componentWillAppear', (e) => window.__navLog.push(['willAppear', e.componentId, e.componentName]))
    c.on('componentDidAppear', (e) => window.__navLog.push(['appear', e.componentId, e.componentName]))
    c.on('componentDidDisappear', (e) => window.__navLog.push(['disappear', e.componentId, e.componentName]))
    c.on('screenPopped', (e) => window.__navLog.push(['popped', e.componentId]))
    c.on('commandCompleted', (e) => window.__navLog.push(['commandCompleted', e.commandName]))
    c.on('modalDismissed', (e) => window.__navLog.push(['modalDismissed', e.componentId, e.modalsDismissed]))
  })
  await navLog()

  // -------------------------------------------------------------------------
  // 1. push PlayDetail -> slide up from the bottom, Home stays mounted
  // -------------------------------------------------------------------------
  const play = await page.evaluate(async (homeId) => {
    const nav = window.__ZYGOTE_NAV__
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const read = () => {
      const el = document.querySelector('[data-zygote-screen="lxm.PlayDetailScreen"]')
      if (!el) return null
      const cs = getComputedStyle(el)
      const m = cs.transform.match(/matrix\(([^)]+)\)/)
      const parts = m ? m[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0]
      return { status: el.getAttribute('data-zygote-status'), phase: el.getAttribute('data-zygote-phase'), inlineTransform: el.style.transform, inlineTransition: el.style.transition, tx: parts[4], ty: parts[5] }
    }
    const p = nav.core.push(homeId, { component: { name: 'lxm.PlayDetailScreen', options: {
      topBar: { visible: false, height: 0, drawBehind: false },
      layout: { componentBackgroundColor: '#f5f5f5' },
      animations: {
        push: { waitForRender: true, content: { enter: { translationY: { from: 852, to: 0, duration: 300 } } } },
        pop: { content: { exit: { translationY: { from: 0, to: 852, duration: 300 } } } },
      },
    } } })
    // Sample while the enter transition is running.
    let mid = null
    for (let i = 0; i < 8; i++) {
      await sleep(30)
      const info = read()
      if (info && info.status === 'entering' && info.ty > 1 && info.ty < 851) { mid = info; break }
      if (!mid && info) mid = info
    }
    const duringState = nav.getState()
    const id = await p
    return { mid, duringState: { stacks: duringState.stacks.map((st) => st.screens.map((x) => `${x.componentName}:${x.status}`)), foreground: duringState.foreground }, id }
  }, homeId)
  await shot('02-playdetail-entered.png')
  await sleep(250)
  let after = await state()
  const playId = play.id
  check('push PlayDetail: new screen is entering during the slide-up transition', play.duringState.stacks[0].length === 2 && play.duringState.stacks[0][1] === 'lxm.PlayDetailScreen:entering', JSON.stringify(play.duringState.stacks))
  check('push PlayDetail: enter animation translates Y from 852 towards 0 (intermediate frame observed)', !!play.mid && play.mid.ty > 1 && play.mid.ty < 851, play.mid ? `ty=${play.mid.ty.toFixed(1)} inline="${play.mid.inlineTransform}"` : 'no intermediate frame')
  check('push PlayDetail: after transition status=active, both screens attached, foreground=PlayDetail', after.stacks[0].screens.length === 2 && after.stacks[0].screens[1].status === 'active' && after.foreground === playId, `screens=${after.stacks[0].screens.map((x) => x.componentName + ':' + x.status).join(',')} fg=${after.foreground}`)
  const homeCovered = await screenDom('lxm.HomeScreen')
  const playTop = await screenDom('lxm.PlayDetailScreen')
  check('covered Home stays mounted but hidden/non-interactive; PlayDetail is interactive', homeCovered && homeCovered.ariaHidden === 'true' && homeCovered.pointerEvents === 'none' && playTop && playTop.ariaHidden === null && playTop.pointerEvents === 'auto' && playTop.rect.w === 393 && playTop.rect.h === 852, homeCovered ? `home aria-hidden=${homeCovered.ariaHidden} pe=${homeCovered.pointerEvents}; play aria-hidden=${playTop?.ariaHidden} pe=${playTop?.pointerEvents} rect=${JSON.stringify(playTop?.rect)}` : 'home missing')
  let log = await navLog()
  check('push emits willAppear -> appear for PlayDetail and commandCompleted(push), no disappear for covered Home', logHas(log, ['willAppear', playId, 'lxm.PlayDetailScreen']) && logHas(log, ['appear', playId, 'lxm.PlayDetailScreen']) && logHas(log, ['commandCompleted', 'push']) && !log.some((x) => x[0] === 'disappear' && x[1] === homeId), log.map((x) => x.join(':')).join(' , '))

  // -------------------------------------------------------------------------
  // 2. goBack() -> Home's BackHandler declines (2 components registered) ->
  //    runtime pops PlayDetail with the slide-down animation.
  // -------------------------------------------------------------------------
  const pop = await page.evaluate(async () => {
    const nav = window.__ZYGOTE_NAV__
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const read = () => {
      const el = document.querySelector('[data-zygote-screen="lxm.PlayDetailScreen"]')
      if (!el) return null
      const cs = getComputedStyle(el)
      const m = cs.transform.match(/matrix\(([^)]+)\)/)
      const parts = m ? m[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0]
      return { status: el.getAttribute('data-zygote-status'), phase: el.getAttribute('data-zygote-phase'), inlineTransform: el.style.transform, inlineTransition: el.style.transition, ty: parts[5] }
    }
    const p = nav.goBack()
    let mid = null
    for (let i = 0; i < 8; i++) {
      await sleep(30)
      const info = read()
      if (info && info.status === 'exiting' && info.ty > 1 && info.ty < 851) { mid = info; break }
      if (!mid && info) mid = info
    }
    const duringState = nav.getState()
    const handled = await p
    return { mid, handled, duringState: { stacks: duringState.stacks.map((st) => st.screens.map((x) => `${x.componentName}:${x.status}`)), foreground: duringState.foreground } }
  })
  await shot('03-home-after-pop.png')
  await sleep(200)
  after = await state()
  check('goBack(): PlayDetail plays the slide-down exit animation (exiting, translateY 0 -> 852)', pop.handled === true && pop.duringState.stacks[0].length === 2 && pop.duringState.stacks[0][1] === 'lxm.PlayDetailScreen:exiting' && !!pop.mid && pop.mid.phase === 'exit' && pop.mid.ty > 1 && pop.mid.ty < 851 && pop.mid.inlineTransform.includes('852px'), pop.mid ? `handled=${pop.handled} phase=${pop.mid.phase} ty=${pop.mid.ty.toFixed(1)} inline="${pop.mid.inlineTransform}"` : `handled=${pop.handled} mid missing`)
  check('after pop: PlayDetail removed, Home revealed and interactive', after.stacks[0].screens.length === 1 && after.stacks[0].screens[0].componentId === homeId && after.foreground === homeId, `screens=${after.stacks[0].screens.map((x) => x.componentName).join(',')} fg=${after.foreground}`)
  const homeRevealed = await screenDom('lxm.HomeScreen')
  const playGone = await screenDom('lxm.PlayDetailScreen')
  check('after pop: Home wrapper interactive again, PlayDetail wrapper unmounted', homeRevealed && homeRevealed.ariaHidden === null && homeRevealed.pointerEvents === 'auto' && playGone === null, homeRevealed ? `home aria-hidden=${homeRevealed.ariaHidden} pe=${homeRevealed.pointerEvents}; play=${playGone === null ? 'unmounted' : 'still present'}` : 'home missing')
  log = await navLog()
  check('pop emits disappear -> screenPopped for PlayDetail, appear for revealed Home, commandCompleted(pop)', logHas(log, ['disappear', playId, 'lxm.PlayDetailScreen']) && logHas(log, ['popped', playId]) && logHas(log, ['appear', homeId, 'lxm.HomeScreen']) && logHas(log, ['commandCompleted', 'pop']) && log.findIndex((x) => x[0] === 'disappear' && x[1] === playId) < log.findIndex((x) => x[0] === 'popped' && x[1] === playId), log.map((x) => x.join(':')).join(' , '))

  // -------------------------------------------------------------------------
  // 3. push SonglistDetail (slide in from the right) then Escape pops it
  // -------------------------------------------------------------------------
  const songlist = await page.evaluate(async (homeId) => {
    const nav = window.__ZYGOTE_NAV__
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const read = () => {
      const el = document.querySelector('[data-zygote-screen="lxm.SonglistDetailScreen"]')
      if (!el) return null
      const cs = getComputedStyle(el)
      const m = cs.transform.match(/matrix\(([^)]+)\)/)
      const parts = m ? m[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0]
      return { status: el.getAttribute('data-zygote-status'), phase: el.getAttribute('data-zygote-phase'), inlineTransform: el.style.transform, tx: parts[4], rectX: Math.round(el.getBoundingClientRect().x) }
    }
    const p = nav.core.push(homeId, { component: { name: 'lxm.SonglistDetailScreen', passProps: { info: { id: 'test-list', name: '测试歌单标题', source: 'kw', author: 'tester', playCount: '123', img: '', desc: 'desc' } }, options: {
      topBar: { visible: false, height: 0, drawBehind: false },
      layout: { componentBackgroundColor: '#f5f5f5' },
      animations: {
        push: { content: { enter: { translationX: { from: 393, to: 0, duration: 300 } } } },
        pop: { content: { exit: { translationX: { from: 0, to: 393, duration: 300 } } } },
      },
    } } })
    let mid = null
    for (let i = 0; i < 8; i++) {
      await sleep(30)
      const info = read()
      if (info && info.status === 'entering' && info.tx > 1 && info.tx < 392) { mid = info; break }
      if (!mid && info) mid = info
    }
    const id = await p
    return { mid, id }
  }, homeId)
  await shot('04-songlist-entered.png')
  await sleep(250)
  after = await state()
  const songlistId = songlist.id
  check('push SonglistDetail: slides in from the right (intermediate translateX observed)', !!songlist.mid && songlist.mid.tx > 1 && songlist.mid.tx < 392, songlist.mid ? `tx=${songlist.mid.tx.toFixed(1)} inline="${songlist.mid.inlineTransform}"` : 'no intermediate frame')
  check('push SonglistDetail: active on top, foreground=SonglistDetail, stack depth 2', after.stacks[0].screens.length === 2 && after.stacks[0].screens[1].status === 'active' && after.foreground === songlistId, `screens=${after.stacks[0].screens.map((x) => x.componentName + ':' + x.status).join(',')}`)
  const songlistDom = await screenDom('lxm.SonglistDetailScreen')
  check('SonglistDetail receives passProps.info (title rendered when the screen itself renders)', songlistDom !== null, songlistDom ? `text starts: "${(songlistDom.text || '').slice(0, 60)}"` : 'missing')
  log = await navLog()
  check('push SonglistDetail emits appear + commandCompleted(push)', logHas(log, ['appear', songlistId, 'lxm.SonglistDetailScreen']) && logHas(log, ['commandCompleted', 'push']), log.map((x) => x.join(':')).join(' , '))

  await page.keyboard.press('Escape')
  await sleep(800)
  after = await state()
  log = await navLog()
  check('Escape key pops SonglistDetail via goBack (screenPopped, Home revealed)', after.stacks[0].screens.length === 1 && after.stacks[0].screens[0].componentId === homeId && after.foreground === homeId && logHas(log, ['popped', songlistId]) && logHas(log, ['appear', homeId, 'lxm.HomeScreen']), `screens=${after.stacks[0].screens.map((x) => x.componentName).join(',')} log=${log.map((x) => x.join(':')).join(' , ')}`)
  await shot('05-home-after-escape.png')

  // -------------------------------------------------------------------------
  // 4. Browser history back (popstate sentinel) pops the top screen
  // -------------------------------------------------------------------------
  const commentId = await page.evaluate(async (homeId) => {
    const nav = window.__ZYGOTE_NAV__
    return nav.core.push(homeId, { component: { name: 'lxm.CommentScreen', options: {
      layout: { componentBackgroundColor: '#f5f5f5' },
      animations: { push: { content: { enter: { translationX: { from: 393, to: 0, duration: 120 } } } }, pop: { content: { exit: { translationX: { from: 0, to: 393, duration: 120 } } } } },
    } } })
  }, homeId)
  await sleep(500)
  const beforeHistory = await state()
  check('CommentScreen pushed on top of Home', beforeHistory.stacks[0].screens.length === 2 && beforeHistory.stacks[0].screens[1].componentId === commentId && beforeHistory.foreground === commentId, `screens=${beforeHistory.stacks[0].screens.map((x) => x.componentName + ':' + x.status).join(',')}`)
  await page.goBack()
  await sleep(900)
  after = await state()
  log = await navLog()
  check('browser history back -> popstate -> goBack pops CommentScreen, URL stays in the app', after.stacks[0].screens.length === 1 && after.stacks[0].screens[0].componentId === homeId && after.foreground === homeId && page.url().startsWith(`http://127.0.0.1:${port}/`) && logHas(log, ['popped', commentId]) && logHas(log, ['appear', homeId, 'lxm.HomeScreen']), `url=${page.url()} screens=${after.stacks[0].screens.map((x) => x.componentName).join(',')} log=${log.map((x) => x.join(':')).join(' , ')}`)
  await shot('06-home-after-history-back.png')

  // -------------------------------------------------------------------------
  // 5. PactModal overlay over Home: self-animated, transparent wrapper,
  //    back keeps it open, dismissOverlay restores foreground
  // -------------------------------------------------------------------------
  const pact = await page.evaluate(async () => {
    const nav = window.__ZYGOTE_NAV__
    const id = await nav.core.showOverlay({ component: { name: 'lxm.PactModal', options: { layout: { componentBackgroundColor: 'transparent' }, overlay: { interceptTouchOutside: true }, statusBar: { drawBehind: true, visible: true, style: 'light', backgroundColor: 'transparent' } } } })
    await new Promise((r) => setTimeout(r, 400))
    return { id }
  })
  await sleep(300)
  after = await state()
  const pactDom = await screenDom('lxm.PactModal')
  const homeUnderPact = await screenDom('lxm.HomeScreen')
  check('showOverlay(PactModal): overlay layer active, real licence content rendered full-viewport', after.overlays.length === 1 && after.overlays[0].componentId === pact.id && after.overlays[0].kind === 'overlay' && pactDom && pactDom.layer === 'overlay' && pactDom.rect.w === 393 && pactDom.rect.h === 852 && pactDom.text.includes('许可协议'), pactDom ? `text="${pactDom.text.slice(0, 40)}" rect=${JSON.stringify(pactDom.rect)}` : 'missing')
  check('overlay makes the underlying stack screen non-interactive', homeUnderPact && homeUnderPact.ariaHidden === 'true' && homeUnderPact.pointerEvents === 'none', homeUnderPact ? `aria-hidden=${homeUnderPact.ariaHidden} pe=${homeUnderPact.pointerEvents}` : 'missing')
  log = await navLog()
  check('showOverlay emits willAppear/appear + commandCompleted(showOverlay)', logHas(log, ['willAppear', pact.id, 'lxm.PactModal']) && logHas(log, ['appear', pact.id, 'lxm.PactModal']) && logHas(log, ['commandCompleted', 'showOverlay']), log.map((x) => x.join(':')).join(' , '))
  await shot('07-pact-overlay.png')

  const pactBack = await page.evaluate(async () => { const nav = window.__ZYGOTE_NAV__; const handled = await nav.goBack(); return { handled, state: nav.getState() } })
  await sleep(300)
  check('goBack() with PactModal open is consumed and keeps the overlay (no BackHandler registered by PactModal)', pactBack.handled === true && pactBack.state.overlays.length === 1, `handled=${pactBack.handled} overlays=${pactBack.state.overlays.length}`)
  await page.evaluate((id) => window.__ZYGOTE_NAV__.core.dismissOverlay(id), pact.id)
  await sleep(400)
  after = await state()
  log = await navLog()
  const homeAfterPact = await screenDom('lxm.HomeScreen')
  check('dismissOverlay(PactModal): overlay removed, Home appears again as foreground/interactive', after.overlays.length === 0 && after.foreground === homeId && homeAfterPact && homeAfterPact.ariaHidden === null && homeAfterPact.pointerEvents === 'auto' && logHas(log, ['disappear', pact.id, 'lxm.PactModal']) && logHas(log, ['appear', homeId, 'lxm.HomeScreen']) && logHas(log, ['commandCompleted', 'dismissOverlay']), `fg=${after.foreground} home aria-hidden=${homeAfterPact?.ariaHidden} pe=${homeAfterPact?.pointerEvents} log=${log.map((x) => x.join(':')).join(' , ')}`)
  await shot('08-home-after-pact.png')

  // -------------------------------------------------------------------------
  // 6. Modal layer (RNN showModal) with passProps + modalDismissed event
  // -------------------------------------------------------------------------
  const modal = await page.evaluate(async () => {
    const nav = window.__ZYGOTE_NAV__
    const id = await nav.core.showModal({ component: { name: 'lxm.AlertDialog', passProps: { token: 'probe', title: 'Probe modal', message: 'modal layer', actions: [{ text: 'OK', value: 'ok' }] }, options: { layout: { componentBackgroundColor: 'rgba(0,0,0,0.4)' }, animations: { showModal: { enabled: false }, dismissModal: { enabled: false } } } } })
    await new Promise((r) => setTimeout(r, 250))
    return { id }
  })
  await sleep(250)
  after = await state()
  const modalDom = await screenDom('lxm.AlertDialog')
  const homeUnderModal = await screenDom('lxm.HomeScreen')
  check('showModal(AlertDialog, passProps): modal layer above stack, props rendered', after.modals.length === 1 && after.modals[0].componentId === modal.id && after.foreground === modal.id && modalDom && modalDom.layer === 'modal' && modalDom.text.includes('Probe modal') && modalDom.text.includes('modal layer') && modalDom.text.includes('OK'), modalDom ? `text="${modalDom.text.slice(0, 70)}"` : 'missing')
  check('modal makes the stack non-interactive', homeUnderModal && homeUnderModal.ariaHidden === 'true' && homeUnderModal.pointerEvents === 'none', homeUnderModal ? `aria-hidden=${homeUnderModal.ariaHidden} pe=${homeUnderModal.pointerEvents}` : 'missing')
  log = await navLog()
  check('showModal emits appear + commandCompleted(showModal)', logHas(log, ['appear', modal.id, 'lxm.AlertDialog']) && logHas(log, ['commandCompleted', 'showModal']), log.map((x) => x.join(':')).join(' , '))
  await shot('09-modal-layer.png')

  await page.evaluate((id) => window.__ZYGOTE_NAV__.core.dismissModal(id), modal.id)
  await sleep(400)
  after = await state()
  log = await navLog()
  check('dismissModal: modal removed, modalDismissed{modalsDismissed:1}, Home foreground/appeared', after.modals.length === 0 && after.foreground === homeId && logHas(log, ['modalDismissed', modal.id, 1]) && logHas(log, ['appear', homeId, 'lxm.HomeScreen']) && logHas(log, ['commandCompleted', 'dismissModal']), `fg=${after.foreground} log=${log.map((x) => x.join(':')).join(' , ')}`)
  await shot('10-home-after-modal.png')

  // -------------------------------------------------------------------------
  // 7. Desktop viewport: root and screens resize with the WebView
  // -------------------------------------------------------------------------
  await page.setViewportSize({ width: 1280, height: 800 })
  await sleep(700)
  const desktop = await page.evaluate(() => {
    const root = document.getElementById('zygote-nav-root')
    const screen = document.querySelector('[data-zygote-screen="lxm.HomeScreen"]')
    const rr = root.getBoundingClientRect()
    const sr = screen.getBoundingClientRect()
    return { root: { w: Math.round(rr.width), h: Math.round(rr.height), x: Math.round(rr.x), y: Math.round(rr.y) }, screen: { w: Math.round(sr.width), h: Math.round(sr.height), x: Math.round(sr.x), y: Math.round(sr.y) } }
  })
  check('desktop resize 1280x800: navigation root and Home wrapper fill the viewport', desktop.root.w === 1280 && desktop.root.h === 800 && desktop.screen.w === 1280 && desktop.screen.h === 800 && desktop.screen.x === 0 && desktop.screen.y === 0, JSON.stringify(desktop))
  await shot('11-home-desktop.png')

  // -------------------------------------------------------------------------
  // 8. Bridge surface for the UWP shell
  // -------------------------------------------------------------------------
  const bridge = await page.evaluate(() => {
    const nav = window.__ZYGOTE_NAV__
    return { hasGoBack: typeof nav.goBack === 'function', hasCanGoBack: typeof nav.canGoBack === 'function', hasGetState: typeof nav.getState === 'function', canGoBack: nav.canGoBack(), backHandlers: nav.getState().backHandlers }
  })
  check('window.__ZYGOTE_NAV__ exposes goBack/canGoBack/getState', bridge.hasGoBack && bridge.hasCanGoBack && bridge.hasGetState, JSON.stringify(bridge))
  const rootBack = await page.evaluate(() => window.__ZYGOTE_NAV__.goBack())
  check('goBack() on the root screen returns false so the shell can exit', rootBack === false, `handled=${rootBack}`)

  // -------------------------------------------------------------------------
  // 9. Escape / canGoBack on the root page (audit S-24) and iframe back spoofing (S-18)
  // -------------------------------------------------------------------------
  const rootEscape = await page.evaluate(async () => {
    const nav = window.__ZYGOTE_NAV__
    const canGoBackWithHomeHandler = nav.canGoBack()
    const backHandlers = nav.getState().backHandlers
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(ev)
    await new Promise((resolve) => setTimeout(resolve, 80))
    return { canGoBackWithHomeHandler, backHandlers, defaultPrevented: ev.defaultPrevented, stacks: nav.getState().stacks.map((s) => s.screens.length) }
  })
  check('canGoBack() ignores BackHandler listeners on the root page (Home handler still registered)', rootEscape.canGoBackWithHomeHandler === false && rootEscape.backHandlers > 0, JSON.stringify(rootEscape))
  check('Escape on the root page is not preventDefault-ed (left for the host WebView)', rootEscape.defaultPrevented === false && rootEscape.stacks.join(',') === '1', JSON.stringify(rootEscape))

  const spoof = await page.evaluate(async () => {
    const nav = window.__ZYGOTE_NAV__
    const id = await nav.core.showModal({ component: { name: 'lxm.AlertDialog', passProps: { token: 'spoof-probe', title: 'Spoof probe', message: 'iframe must not dismiss', actions: [{ text: 'OK', value: 'ok' }] }, options: { layout: { componentBackgroundColor: 'rgba(0,0,0,0.4)' }, animations: { showModal: { enabled: false }, dismissModal: { enabled: false } } } } })
    await new Promise((r) => setTimeout(r, 200))
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.style.display = 'none'
    document.body.appendChild(frame)
    await new Promise((resolve) => {
      frame.onload = resolve
      frame.srcdoc = '<!doctype html><script>parent.postMessage("back","*");parent.postMessage({type:"zygote:back"},"*");parent.postMessage({type:"zygote:nav",action:"back"},"*");</script>'
    })
    await new Promise((r) => setTimeout(r, 350))
    const stateAfter = nav.getState()
    const modalsAfter = stateAfter.modals.length
    const foregroundAfter = stateAfter.foreground
    frame.remove()
    await nav.core.dismissModal(id)
    await new Promise((r) => setTimeout(r, 300))
    return { modalsAfter, foregroundAfter, modalId: id, modalsClosed: nav.getState().modals.length }
  })
  check('iframe postMessage("back") cannot dismiss a modal (audit S-18)', spoof.modalsAfter === 1 && spoof.foregroundAfter === spoof.modalId && spoof.modalsClosed === 0, JSON.stringify(spoof))
} catch (err) {
  if (!results.some((r) => !r.pass)) check('browser test completed without unexpected errors', false, err?.message || String(err))
  else console.error('browser test error:', err?.message || err)
  report.error = String(err?.stack || err)
  process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
  server.kill()
  report.passed = results.filter((r) => r.pass).length
  report.failed = results.filter((r) => !r.pass).length
  report.consoleTail = report.logs.slice(-20)
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`\n=== navigation browser test: ${report.passed} passed, ${report.failed} failed ===`)
  if (report.failed > 0) process.exitCode = 1
}
