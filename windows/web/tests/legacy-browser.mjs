// EdgeHTML 15/18 compatibility browser test (Chromium simulation).
//
// There is no EdgeHTML engine on this machine, so the legacy path is exercised
// in headless Edge (Chromium) in two simulated modes and compared against the
// untouched modern path:
//
//   modern   - normal Chromium: RNW uses uniwind's layered sheet, native gap,
//              native display:contents, native ResizeObserver, color-mix via
//              derived tint variables.
//   legacy   - `CSSLayerBlockRule` is undefined before the bundle runs, so
//              RNW takes the EdgeHTML branch (plain unlayered sheet) and
//              polyfills-legacy.ts enables its EdgeHTML DOM shims. CSS is the
//              shipped legacy stylesheet (legacy CSS still parsed by Chromium;
//              gap/logical props etc. are the same declarations EdgeHTML sees
//              except gap which Chromium still honours here).
//   edgesim  - legacy + the test-only edge-sim stylesheet: `gap` declarations
//              removed and the gap fallback `@supports` block unwrapped, i.e.
//              exactly what EdgeHTML computes for flex gap (unsupported `gap`
//              ignored, margin fallback active). Also inline display:flex on
//              the theme scope overrides display:contents in Chromium, so the
//              display:contents workaround is really exercised.
//
// Checks: boot without errors in all modes; RNW branch; theme scope; computed
// styles and geometry of key elements (H1, license dialog buttons, Home header,
// bottom nav, player bar row, borders, tabular-nums); derived color-mix tints;
// gap-row fallback geometry; runtime polyfills (CSS.escape, MQL.addEventListener,
// AbortSignal, ResizeObserver callback); and parity of legacy/edgesim vs modern
// for all measured rects/colors/fonts.
//
// Usage (build first): node windows/web/tests/legacy-browser.mjs [--headed] [--keep]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { makeEdgeSimCss } from '../legacy/edgehtml-css.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.resolve(here, '../dist')
const outDir = path.join(here, '../.artifacts/legacy')
fs.mkdirSync(outDir, { recursive: true })

if (!fs.existsSync(path.join(distDir, 'index.html')) || !fs.existsSync(path.join(distDir, 'assets/style.css'))) {
  console.error(`No built bundle at ${distDir}. Run: npx vite build --config windows/web/vite.config.ts`)
  process.exit(2)
}
const edgePath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].find((p) => fs.existsSync(p))
if (!edgePath) {
  console.error('No Edge/Chrome executable found for the browser test')
  process.exit(2)
}

const legacyCss = fs.readFileSync(path.join(distDir, 'assets/style.css'), 'utf8')
const edgeSimCss = makeEdgeSimCss(legacyCss)
fs.writeFileSync(path.join(outDir, 'style.edgesim.css'), edgeSimCss)

const port = Number(process.env.LEGACY_TEST_PORT || 5219)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, pass, detail) => {
  results.push({ name, pass: !!pass, detail: detail === undefined ? '' : String(detail).slice(0, 500) })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined && detail !== '' ? `  [${String(detail).slice(0, 220)}]` : ''}`)
}
const near = (a, b, tol = 0.6) => Math.abs(Number(a) - Number(b)) <= tol

const server = spawn(process.execPath, [path.resolve(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(port) },
  stdio: 'ignore',
})
let browser
const report = { modes: {}, checks: results, logs: [] }

/** Collect everything the parity assertions need from the live page. */
async function collect(page) {
  return page.evaluate(() => {
    const round = (n) => Math.round(n * 100) / 100
    const rect = (el) => { const r = el.getBoundingClientRect(); return [round(r.x), round(r.y), round(r.width), round(r.height)] }
    const styleOf = (el, props) => { const c = getComputedStyle(el); const out = {}; for (const p of props) out[p] = c[p]; return out }
    const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    const out = {}

    // --- stylesheets / RNW branch -----------------------------------------
    const rnwEl = document.getElementById('react-native-stylesheet')
    const rnwRules = rnwEl && rnwEl.sheet ? Array.from(rnwEl.sheet.cssRules) : []
    out.rnwFirstRule = rnwRules.length ? String(rnwRules[0].cssText || '').replace(/\s+/g, ' ').slice(0, 60) : ''
    out.rnwRuleCount = rnwRules.length
    out.styleSheets = Array.from(document.styleSheets).map((s) => `${s.ownerNode ? s.ownerNode.tagName : '?'}:${s.cssRules ? s.cssRules.length : '?'}`)
    out.styleLink = (() => { const l = document.querySelector('link[rel="stylesheet"]'); return l ? l.getAttribute('href') : null })()
    out.legacyCssHeader = (() => {
      const link = Array.from(document.styleSheets).find((s) => s.ownerNode && s.ownerNode.tagName === 'LINK')
      try { return link && link.cssRules && link.cssRules[0] ? String(link.cssRules[0].cssText).slice(0, 80) : '' } catch (e) { return 'ERR' }
    })()
    out.hasLegacySupportRules = (() => {
      const link = Array.from(document.styleSheets).find((s) => s.ownerNode && s.ownerNode.tagName === 'LINK')
      try {
        const texts = Array.from(link.cssRules).map((r) => String(r.cssText || ''))
        return texts.some((t) => t.includes('.zygote-theme-scope')) && texts.some((t) => t.includes('.zygote-gap-row.gap-2')) && !texts.some((t) => t.includes('@layer'))
      } catch (e) { return false }
    })()

    // --- theme scope -------------------------------------------------------
    const scope = document.querySelector('.zygote-theme-scope') || Array.from(document.querySelectorAll('div[style]')).find((el) => el.style.getPropertyValue('--c-content-background')) || null
    out.scope = scope ? {
      hasClass: scope.classList.contains('zygote-theme-scope'),
      display: getComputedStyle(scope).display,
      flex: getComputedStyle(scope).flex,
      flexDirection: getComputedStyle(scope).flexDirection,
      tint15: scope.style.getPropertyValue('--c-font-a15'),
      tint40: scope.style.getPropertyValue('--c-font-a40'),
      tint70: scope.style.getPropertyValue('--c-font-label-a70'),
      tint75: scope.style.getPropertyValue('--c-font-label-a75'),
      rect: rect(scope),
    } : null

    // --- license dialog (before dismissal) ---------------------------------
    const buttons = Array.from(document.querySelectorAll('[role="button"]')).filter(visible)
    const accept = buttons.find((b) => (b.innerText || '').trim().startsWith('接受'))
    const reject = buttons.find((b) => (b.innerText || '').trim() === '不接受')
    const btnInfo = (b) => {
      if (!b) return null
      const label = b.querySelector('[dir="auto"]') || b
      return {
        text: (b.innerText || '').slice(0, 12),
        bg: getComputedStyle(b).backgroundColor,
        color: getComputedStyle(b).color,
        labelColor: getComputedStyle(label).color,
        labelFontSize: getComputedStyle(label).fontSize,
        radius: getComputedStyle(b).borderRadius,
        borderColor: getComputedStyle(b).borderTopColor,
        borderWidth: getComputedStyle(b).borderTopWidth,
        borderStyle: getComputedStyle(b).borderTopStyle,
        rect: rect(b),
        labelRect: rect(label),
      }
    }
    out.license = { accept: btnInfo(accept), reject: btnInfo(reject), buttonCount: buttons.length }
    // Dialog card: the floating Card (bg-popover) that contains the accept button.
    const popover = accept ? accept.closest('.bg-popover') : null
    out.dialog = popover ? { cls: popover.className.slice(0, 160), rect: rect(popover), style: styleOf(popover, ['flexShrink', 'flexDirection', 'backgroundColor', 'borderTopWidth', 'borderTopColor', 'overflow']) } : null

    // --- computed style helpers for synthetic tint probes -------------------
    if (scope) {
      const box = document.createElement('div')
      box.id = 'zygote-tint-test'
      box.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;'
      box.innerHTML = '<div class="text-muted-foreground/75">a</div><div class="text-muted-foreground/70">b</div><div class="bg-foreground/15">c</div><div class="bg-foreground/40">d</div><div class="text-foreground text-sm tabular-nums">e</div>'
      scope.appendChild(box)
      const kids = Array.from(box.children)
      out.tints = {
        muted75: getComputedStyle(kids[0]).color,
        muted70: getComputedStyle(kids[1]).color,
        fg15: getComputedStyle(kids[2]).backgroundColor,
        fg40: getComputedStyle(kids[3]).backgroundColor,
        fg: getComputedStyle(kids[3]).color,
        tabularNumeric: getComputedStyle(kids[4]).fontVariantNumeric,
        textSmFontSize: getComputedStyle(kids[4]).fontSize,
      }
      scope.removeChild(box)
    }

    // --- Home screen (after dismissal) --------------------------------------
    const h1 = document.querySelector('h1')
    out.h1 = h1 ? { text: h1.innerText, cls: h1.className, ...styleOf(h1, ['color', 'fontSize', 'fontWeight', 'lineHeight', 'fontFamily', 'display', 'textAlign', 'marginTop', 'marginLeft']), rect: rect(h1) } : null
    // Header row: parent of h1's wrapper row.
    const headerRow = h1 ? h1.parentElement : null
    out.headerRow = headerRow ? { cls: headerRow.className, dir: getComputedStyle(headerRow).flexDirection, rect: rect(headerRow) } : null
    // Top bar (h-12 flex-row items-center px-4 with border-b border-border bg-panel).
    // h1 -> gap-2 row (headerRow) -> h-12 row -> border-b border-border bg-panel bar.
    const topBar = headerRow && headerRow.parentElement ? headerRow.parentElement.parentElement : null
    out.topBar = topBar ? { cls: topBar.className, rect: rect(topBar), borderBottom: styleOf(topBar, ['borderBottomWidth', 'borderBottomStyle', 'borderBottomColor']), bg: getComputedStyle(topBar).backgroundColor } : null

    // Bottom nav: the four tab buttons (texts 首页/榜单/歌单/我的) are role="tab".
    const allButtons = Array.from(document.querySelectorAll('[role="button"]')).filter(visible)
    const tabs = Array.from(document.querySelectorAll('[role="tab"]')).filter(visible).filter((b) => ['首页', '榜单', '歌单', '我的'].includes((b.innerText || '').trim()))
    out.tabs = tabs.map((b) => ({ text: (b.innerText || '').trim(), rect: rect(b), bg: getComputedStyle(b).backgroundColor, color: getComputedStyle(b).color, labelColor: getComputedStyle(b.querySelector('[dir="auto"]') || b).color, radius: getComputedStyle(b).borderRadius, borderColor: getComputedStyle(b).borderTopColor, borderWidth: getComputedStyle(b).borderTopWidth }))
    // The tab row is the parent of the first tab (flex-row items-center gap-3 px-4 py-2).
    const tabRow = tabs.length ? tabs[0].parentElement : null
    out.tabRow = tabRow ? { cls: tabRow.className, rect: rect(tabRow), kids: Array.from(tabRow.children).map((k) => ({ tag: k.tagName, rect: rect(k), marginLeft: getComputedStyle(k).marginLeft, marginTop: getComputedStyle(k).marginTop })) } : null

    // Player bar row: a full-width row near the bottom whose direct children are
    // [play button, info, actions] (see the Home DOM: flex-row items-center gap-3 px-4 py-2).
    const playerRow = Array.from(document.querySelectorAll('div')).find((d) => {
      const r = d.getBoundingClientRect()
      if (r.y < 700 || r.width < 300 || r.height > 90) return false
      const kids = Array.from(d.children)
      return kids.length === 3 && kids[0].tagName === 'BUTTON' && kids[1].tagName === 'DIV' && kids[2].tagName === 'DIV'
    }) || null
    out.playerRow = playerRow ? { cls: playerRow.className, rect: rect(playerRow), kids: Array.from(playerRow.children).map((k) => ({ tag: k.tagName, cls: k.className.slice(0, 70), rect: rect(k), marginLeft: getComputedStyle(k).marginLeft, marginTop: getComputedStyle(k).marginTop })) } : null

    // Gap containers: rects, direction, tag class, margins of children.
    out.gaps = Array.from(document.querySelectorAll('[class*="gap-"]')).filter(visible).map((el) => ({
      cls: el.className.slice(0, 90),
      dir: getComputedStyle(el).flexDirection,
      gap: getComputedStyle(el).gap,
      tagged: el.classList.contains('zygote-gap-row'),
      rect: rect(el),
      kidRects: Array.from(el.children).slice(0, 4).map((k) => rect(k)),
      kidMargins: Array.from(el.children).slice(0, 4).map((k) => [getComputedStyle(k).marginTop, getComputedStyle(k).marginLeft]),
    }))

    // Text rows on Home with known computed styles.
    const textEls = Array.from(document.querySelectorAll('div[dir="auto"]')).filter((e) => visible(e) && (e.innerText || '').trim())
    const pick = (needle) => { const el = textEls.find((e) => (e.innerText || '').includes(needle)); return el ? { text: el.innerText.slice(0, 18), cls: el.className.slice(0, 90), ...styleOf(el, ['color', 'fontSize', 'fontWeight', 'lineHeight', 'textAlign', 'fontVariantNumeric']), rect: rect(el) } : null }
    out.texts = { nowPlaying: pick('还没有播放歌曲'), time: pick('00:00'), tabActive: pick('首页') }

    // Overflow / root geometry.
    out.root = (() => { const el = document.getElementById('zygote-nav-root'); return el ? { rect: rect(el), scrollWidth: el.scrollWidth, scrollHeight: el.scrollHeight } : null })()
    out.viewport = { w: window.innerWidth, h: window.innerHeight, docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, bodyScrollHeight: document.body.scrollHeight }

    // --- runtime polyfills / APIs -------------------------------------------
    const mql = window.matchMedia('(min-width: 1px)')
    let mqlOk = false
    try {
      const fn = function () {}
      mql.addEventListener('change', fn)
      mql.removeEventListener('change', fn)
      mqlOk = typeof mql.addEventListener === 'function' && typeof mql.removeEventListener === 'function'
    } catch (e) { mqlOk = false }
    out.apis = {
      cssEscape: typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? ['bg-foreground/15', 'p-2.5', 'first:mt-0', '-top-1', '@container', 'sm:h-9', 'gap-0.5', 'px-[0.3rem]'].map((s) => CSS.escape(s)) : null,
      mqlOk,
      abortSignal: typeof window.AbortSignal === 'function',
      abortController: typeof window.AbortController === 'function',
      promiseFinally: typeof Promise.prototype.finally === 'function',
      allSettled: typeof Promise.allSettled === 'function',
      arrayAt: [1, 2, 3].at(-1),
      stringAt: 'abc'.at(-1),
      hasOwn: Object.hasOwn({ a: 1 }, 'a'),
      shadowRoot: typeof window.ShadowRoot === 'function',
      structuredClone: typeof window.structuredClone === 'function',
      replaceChildren: typeof Element.prototype.replaceChildren === 'function',
      isConnected: (() => { try { return typeof Object.getOwnPropertyDescriptor(Node.prototype, 'isConnected') !== 'undefined' && document.body.isConnected === true } catch (e) { return false } })(),
      resizeObserverSource: String(window.ResizeObserver || '').slice(0, 90),
    }

    out.bootErrors = (window).__ZYGOTE_BOOT_ERRORS__ || []
    out.bootErrorText = (document.getElementById('boot-error') || {}).textContent || ''
    out.splashPresent = !!document.getElementById('boot-splash')
    out.bodyTextHead = (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 120)
    return out
  })
}

/** ResizeObserver must actually deliver an initial entry (not a no-op stub). */
async function probeResizeObserver(page) {
  await page.evaluate(() => {
    window.__ZYGOTE_RO_PROBE__ = { calls: 0, width: 0, height: 0 }
    const el = document.createElement('div')
    el.id = 'zygote-ro-probe'
    el.style.cssText = 'position:absolute;left:-9999px;top:0;width:50px;height:20px;'
    document.body.appendChild(el)
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect
      window.__ZYGOTE_RO_PROBE__.calls++
      window.__ZYGOTE_RO_PROBE__.width = Math.round(r.width)
      window.__ZYGOTE_RO_PROBE__.height = Math.round(r.height)
    })
    ro.observe(el)
    window.__ZYGOTE_RO_PROBE__.ro = ro
    window.__ZYGOTE_RO_PROBE__.el = el
  })
  await page.waitForTimeout(900)
  return page.evaluate(() => {
    const p = window.__ZYGOTE_RO_PROBE__
    try { p.ro.disconnect(); p.el.remove() } catch (e) {}
    return { calls: p.calls, width: p.width, height: p.height }
  })
}

try {
  await sleep(600)
  browser = await chromium.launch({ executablePath: edgePath, headless: !process.argv.includes('--headed'), args: ['--no-sandbox', '--disable-features=msEdgeFirstRunExperience'] })

  for (const mode of ['modern', 'legacy', 'edgesim']) {
    const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, locale: 'zh-CN' })
    const page = await context.newPage()
    const logs = []
    page.on('console', (msg) => { if (msg.type() === 'error') { logs.push(`[console.error] ${msg.text().slice(0, 300)}`) } })
    page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message.slice(0, 300)}`))
    if (mode !== 'modern') {
      await page.addInitScript(() => {
        try { Object.defineProperty(window, 'CSSLayerBlockRule', { value: undefined, configurable: true, writable: true }) } catch (e) {}
      })
    }
    if (mode === 'edgesim') {
      // Tells the legacy RNW wrapper to strip atomic gap declarations (and the
      // edge-sim stylesheet unwraps the fallback gate), so Chromium computes
      // the same child-margin fallback as EdgeHTML instead of native gap.
      await page.addInitScript(() => { window.__ZYGOTE_EDGE_SIM__ = true })
      // EdgeHTML has no ResizeObserver: polyfills.ts installs its no-op, then
      // installEdgeHtmlCompat() (shims/native/resize-observer.ts) replaces it
      // with the single functional implementation (audit S-09; the legacy
      // polyfills no longer install a second poller). Hiding the native
      // constructor exercises that path (and RNW onLayout).
      await page.addInitScript(() => {
        try { Object.defineProperty(window, 'ResizeObserver', { value: undefined, configurable: true, writable: true }) } catch (e) {}
      })
      await page.route('**/assets/style.css', (route) => route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: edgeSimCss }))
    }
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load', timeout: 30000 })
    await page.waitForFunction(() => !!(window).__ZYGOTE_NAV__ && !!document.querySelector('#zygote-nav-root > div'), null, { timeout: 25000 }).catch(() => {})
    await page.waitForTimeout(5200)
    await page.screenshot({ path: path.join(outDir, `legacy-${mode}-license.png`) })

    // --- license dialog snapshot (before dismissing) -----------------------
    const license = await page.evaluate(() => {
      const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
      const round = (n) => Math.round(n * 100) / 100
      const rect = (el) => { const r = el.getBoundingClientRect(); return [round(r.x), round(r.y), round(r.width), round(r.height)] }
      const buttons = Array.from(document.querySelectorAll('[role="button"]')).filter(visible)
      const accept = buttons.find((b) => (b.innerText || '').trim().startsWith('接受'))
      const reject = buttons.find((b) => (b.innerText || '').trim() === '不接受')
      const info = (b) => {
        if (!b) return null
        const label = b.querySelector('[dir="auto"]') || b
        const c = getComputedStyle(b)
        const lc = getComputedStyle(label)
        return { text: (b.innerText || '').slice(0, 12), bg: c.backgroundColor, color: c.color, labelColor: lc.color, labelFontSize: lc.fontSize, radius: c.borderRadius, borderColor: c.borderTopColor, borderWidth: c.borderTopWidth, borderStyle: c.borderTopStyle, rect: rect(b), labelRect: rect(label) }
      }
      const popover = accept ? accept.closest('.bg-popover') : null
      const dialog = popover ? { cls: popover.className.slice(0, 120), rect: rect(popover), flexShrink: getComputedStyle(popover).flexShrink, flexDirection: getComputedStyle(popover).flexDirection, bg: getComputedStyle(popover).backgroundColor, overflow: getComputedStyle(popover).overflow } : null
      // Footer button row: RN style `{ flexDirection: 'row', gap: 8 }` -> RNW atomic gap (no .gap-* class).
      const footerRow = accept && reject && accept.parentElement === reject.parentElement ? accept.parentElement : null
      const footer = footerRow ? {
        cls: footerRow.className.slice(0, 100),
        gap: getComputedStyle(footerRow).gap,
        kids: Array.from(footerRow.children).map((k) => ({ text: (k.innerText || '').slice(0, 8), marginLeft: getComputedStyle(k).marginLeft, marginTop: getComputedStyle(k).marginTop, rect: rect(k) })),
        tagged: Array.from(footerRow.classList).filter((c) => c.indexOf('zygote-') === 0),
      } : null
      return { accept: info(accept), reject: info(reject), dialog, footer, bootErrors: (window).__ZYGOTE_BOOT_ERRORS__ || [] }
    })
    report.modes[mode] = { license, logs: [] }

    // Dismiss the licence dialog (countdown allows skipping after 5 clicks).
    for (let i = 0; i < 7; i++) {
      const clicked = await page.evaluate(() => {
        const bs = Array.from(document.querySelectorAll('[role="button"]'))
        const b = bs.reverse().find((x) => (x.innerText || '').includes('接受') || (x.innerText || '').trim() === '关闭')
        if (b) { b.click(); return true }
        return false
      })
      await page.waitForTimeout(240)
      if (!clicked) break
    }
    await page.waitForTimeout(2800)
    await page.screenshot({ path: path.join(outDir, `legacy-${mode}-home.png`) })

    const home = await collect(page)
    const ro = await probeResizeObserver(page)
    report.modes[mode].home = home
    report.modes[mode].resizeObserverProbe = ro
    report.modes[mode].logs = logs
    report.logs.push(...logs.map((l) => `[${mode}] ${l}`))
    await context.close()
  }

  const modern = report.modes.modern.home
  const legacy = report.modes.legacy.home
  const sim = report.modes.edgesim.home

  // ======================= structural / EdgeHTML-path checks ================
  for (const mode of ['modern', 'legacy', 'edgesim']) {
    const m = report.modes[mode]
    const h = m.home
    check(`[${mode}] boots with no boot errors / page errors`, h.bootErrors.length === 0 && m.license.bootErrors.length === 0 && m.logs.length === 0, `bootErrors=${JSON.stringify(h.bootErrors)} logs=${m.logs.join(' | ')}`)
    check(`[${mode}] splash removed and Home rendered`, h.splashPresent === false && !!h.h1 && h.h1.text === '搜索' && h.bodyTextHead.includes('搜索'), `h1=${h.h1 && h.h1.text} body=${h.bodyTextHead}`)
    check(`[${mode}] stylesheet is the shipped legacy CSS (theme vars first, legacy support rules present)`, h.styleLink === './assets/style.css' && h.legacyCssHeader.includes('--font-sans') && h.hasLegacySupportRules === true, `href=${h.styleLink} first=${h.legacyCssHeader} support=${h.hasLegacySupportRules}`)
    check(`[${mode}] H1 搜索: 20px / 600 / 28px / rgb(244, 244, 244)`, h.h1 && h.h1.fontSize === '20px' && h.h1.fontWeight === '600' && h.h1.lineHeight === '28px' && h.h1.color === 'rgb(244, 244, 244)', JSON.stringify(h.h1 && { color: h.h1.color, fontSize: h.h1.fontSize, fontWeight: h.h1.fontWeight, lineHeight: h.h1.lineHeight }))
    check(`[${mode}] license accept button: bg rgb(244, 244, 244), label rgb(20, 20, 20)`, m.license.accept && m.license.accept.bg === 'rgb(244, 244, 244)' && m.license.accept.labelColor === 'rgb(20, 20, 20)', JSON.stringify(m.license.accept && { bg: m.license.accept.bg, labelColor: m.license.accept.labelColor }))
    check(`[${mode}] license reject button: bg rgb(20, 20, 20), label rgb(244, 244, 244)`, m.license.reject && m.license.reject.bg === 'rgb(20, 20, 20)' && m.license.reject.labelColor === 'rgb(244, 244, 244)', JSON.stringify(m.license.reject && { bg: m.license.reject.bg, labelColor: m.license.reject.labelColor }))
    check(`[${mode}] license dialog card is visible and inside the 393x852 viewport`, m.license.dialog && m.license.dialog.rect[1] >= 0 && m.license.dialog.rect[1] + m.license.dialog.rect[3] <= 852.6 && m.license.dialog.rect[2] > 200 && m.license.dialog.rect[2] <= 393, JSON.stringify(m.license.dialog && m.license.dialog.rect))
    check(`[${mode}] top bar: bg rgb(20, 20, 20), border-bottom 1px solid rgb(54, 54, 54)`, h.topBar && h.topBar.bg === 'rgb(20, 20, 20)' && h.topBar.borderBottom.borderBottomWidth === '1px' && h.topBar.borderBottom.borderBottomStyle === 'solid' && h.topBar.borderBottom.borderBottomColor === 'rgb(54, 54, 54)', JSON.stringify(h.topBar && h.topBar.borderBottom))
    check(`[${mode}] tint probes: /75 rgba(170,170,170,.75), /70 .7, fg/15 rgba(244,244,244,.15), fg/40 .4`, h.tints && h.tints.muted75 === 'rgba(170, 170, 170, 0.75)' && h.tints.muted70 === 'rgba(170, 170, 170, 0.7)' && h.tints.fg15 === 'rgba(244, 244, 244, 0.15)' && h.tints.fg40 === 'rgba(244, 244, 244, 0.4)', JSON.stringify(h.tints))
    check(`[${mode}] tabular-nums applied; text-sm is 14px`, h.tints && h.tints.tabularNumeric === 'tabular-nums' && h.tints.textSmFontSize === '14px', JSON.stringify(h.tints && { fv: h.tints.tabularNumeric, fs: h.tints.textSmFontSize }))
    check(`[${mode}] no horizontal overflow`, h.viewport.docScrollWidth <= 394 && h.root && h.root.rect[0] === 0 && h.root.rect[2] === 393 && h.root.rect[3] === 852, JSON.stringify(h.viewport))
    check(`[${mode}] active tab: 1px rgb(30, 30, 30) border, bg rgb(30, 30, 30); inactive tabs: no painted border`, h.tabs.length === 4 && h.tabs[0].borderWidth === '1px' && h.tabs[0].borderColor === 'rgb(30, 30, 30)' && h.tabs[0].bg === 'rgb(30, 30, 30)' && h.tabs.slice(1).every((t) => t.borderWidth === '0px'), JSON.stringify(h.tabs.map((t) => ({ t: t.text, w: t.borderWidth, bc: t.borderColor, bg: t.bg }))))
    check(`[${mode}] ResizeObserver delivers an initial entry (functional, not a no-op)`, m.resizeObserverProbe.calls >= 1 && m.resizeObserverProbe.width === 50 && m.resizeObserverProbe.height === 20, JSON.stringify(m.resizeObserverProbe))
    check(`[${mode}] runtime APIs: CSS.escape, MQL add/removeEventListener, AbortSignal, finally/allSettled/at/hasOwn`, !!h.apis.cssEscape && h.apis.mqlOk && h.apis.abortSignal && h.apis.abortController && h.apis.promiseFinally && h.apis.allSettled && h.apis.arrayAt === 3 && h.apis.stringAt === 'c' && h.apis.hasOwn === true && h.apis.shadowRoot === true, JSON.stringify({ esc: h.apis.cssEscape, mql: h.apis.mqlOk, abort: h.apis.abortSignal, fin: h.apis.promiseFinally, at: h.apis.arrayAt, sr: h.apis.shadowRoot }))
  }

  // CSS.escape must produce the CSSOM-compatible escapes Tailwind class names need.
  check('[all] CSS.escape output for Tailwind class tokens', JSON.stringify(modern.apis.cssEscape) === JSON.stringify(['bg-foreground\\/15', 'p-2\\.5', 'first\\:mt-0', '-top-1', '\\@container', 'sm\\:h-9', 'gap-0\\.5', 'px-\\[0\\.3rem\\]']), JSON.stringify(modern.apis.cssEscape))

  // RNW branch selection.
  check('[modern] RNW uses the layered sheet (uniwind wrapper)', modern.rnwFirstRule.startsWith('@layer rnw'), modern.rnwFirstRule)
  check('[legacy] RNW takes the EdgeHTML unlayered branch', legacy.rnwFirstRule.startsWith('[stylesheet-group="0"]') && legacy.rnwRuleCount > 200, `first=${legacy.rnwFirstRule} count=${legacy.rnwRuleCount}`)
  check('[edgesim] RNW takes the EdgeHTML unlayered branch', sim.rnwFirstRule.startsWith('[stylesheet-group="0"]') && sim.rnwRuleCount > 200, `first=${sim.rnwFirstRule} count=${sim.rnwRuleCount}`)

  // display:contents workaround.
  check('[modern] theme scope keeps native display:contents (shim leaves modern layout alone)', modern.scope && modern.scope.display === 'contents' && modern.scope.hasClass === false, JSON.stringify(modern.scope))
  check('[legacy] theme scope becomes flex column wrapper; tints derived from live vars', legacy.scope && legacy.scope.hasClass && legacy.scope.display === 'flex' && legacy.scope.flexDirection === 'column' && legacy.scope.flex === '1 1 0%' && legacy.scope.tint15 === 'rgba(244, 244, 244, 0.15)' && legacy.scope.tint70 === 'rgba(170, 170, 170, 0.7)' && legacy.scope.tint75 === 'rgba(170, 170, 170, 0.75)', JSON.stringify(legacy.scope))
  check('[edgesim] theme scope becomes flex column wrapper (inline display:contents overridden)', sim.scope && sim.scope.hasClass && sim.scope.display === 'flex' && sim.scope.flexDirection === 'column' && sim.scope.flex === '1 1 0%', JSON.stringify(sim.scope))

  // ============================== parity ====================================
  const diffs = []
  const compareRect = (label, a, b, tol = 0.6) => {
    if (!a || !b) { diffs.push(`${label}: missing (${JSON.stringify(a)} vs ${JSON.stringify(b)})`); return }
    for (let i = 0; i < 4; i++) if (!near(a[i], b[i], tol)) diffs.push(`${label}[${i}]: modern=${a[i]} ${'legacy/sim'}=${b[i]}`)
  }
  const compareVal = (label, a, b) => { if (a !== b) diffs.push(`${label}: modern=${JSON.stringify(a)} legacy/sim=${JSON.stringify(b)}`) }
  const compareMode = (name, target) => {
    const before = diffs.length
    compareVal(`[${name}] h1.fontSize`, modern.h1.fontSize, target.h1.fontSize)
    compareVal(`[${name}] h1.fontWeight`, modern.h1.fontWeight, target.h1.fontWeight)
    compareVal(`[${name}] h1.lineHeight`, modern.h1.lineHeight, target.h1.lineHeight)
    compareVal(`[${name}] h1.color`, modern.h1.color, target.h1.color)
    compareRect(`[${name}] h1.rect`, modern.h1 && modern.h1.rect, target.h1 && target.h1.rect)
    compareRect(`[${name}] topBar.rect`, modern.topBar && modern.topBar.rect, target.topBar && target.topBar.rect)
    compareVal(`[${name}] topBar.borderBottom`, JSON.stringify(modern.topBar && modern.topBar.borderBottom), JSON.stringify(target.topBar && target.topBar.borderBottom))
    compareVal(`[${name}] topBar.bg`, modern.topBar && modern.topBar.bg, target.topBar && target.topBar.bg)
    compareRect(`[${name}] headerRow.rect`, modern.headerRow && modern.headerRow.rect, target.headerRow && target.headerRow.rect)
    compareRect(`[${name}] playerRow.rect`, modern.playerRow && modern.playerRow.rect, target.playerRow && target.playerRow.rect)
    if (modern.playerRow && target.playerRow) {
      modern.playerRow.kids.forEach((k, i) => { const t = target.playerRow.kids[i]; if (!t) { diffs.push(`[${name}] playerRow kid ${i} missing`); return } compareRect(`[${name}] playerRow.kid${i}`, k.rect, t.rect) })
    }
    compareRect(`[${name}] tabRow.rect`, modern.tabRow && modern.tabRow.rect, target.tabRow && target.tabRow.rect)
    modern.tabs.forEach((t, i) => {
      const u = target.tabs[i]
      if (!u) { diffs.push(`[${name}] tab ${i} missing`); return }
      compareVal(`[${name}] tab${i}.text`, t.text, u.text)
      compareRect(`[${name}] tab${i}.rect`, t.rect, u.rect)
      compareVal(`[${name}] tab${i}.bg`, t.bg, u.bg)
      compareVal(`[${name}] tab${i}.labelColor`, t.labelColor, u.labelColor)
      compareVal(`[${name}] tab${i}.radius`, t.radius, u.radius)
      compareVal(`[${name}] tab${i}.borderWidth`, t.borderWidth, u.borderWidth)
      // Border color is only compared when a border is actually painted. Inactive
      // tabs have border-width 0; modern computes `currentColor` there (Tailwind
      // base `border: 0 solid`) while EdgeHTML computes RNW's base `black`
      // (`.css-g5y9jx { border: 0 solid black }` outranks `*` by specificity when
      // layers are gone). Both are invisible and intentional.
      if (t.borderWidth !== '0px') compareVal(`[${name}] tab${i}.borderColor`, t.borderColor, u.borderColor)
    })
    // Gap containers: same count, same direction/tag semantics, same rects and child rects.
    compareVal(`[${name}] gap container count`, modern.gaps.length, target.gaps.length)
    modern.gaps.forEach((g, i) => {
      const t = target.gaps[i]
      if (!t) { diffs.push(`[${name}] gap[${i}] missing`); return }
      compareVal(`[${name}] gap[${i}].dir (${g.cls.slice(0, 40)})`, g.dir, t.dir)
      compareRect(`[${name}] gap[${i}].rect (${g.cls.slice(0, 40)})`, g.rect, t.rect, 0.8)
      g.kidRects.forEach((r, j) => { if (t.kidRects[j]) compareRect(`[${name}] gap[${i}].kid${j}`, r, t.kidRects[j], 0.8) })
    })
    // License dialog before dismissal.
    const ml = report.modes.modern.license
    const tl = report.modes[name].license
    for (const which of ['accept', 'reject']) {
      if (!ml[which] || !tl[which]) { diffs.push(`[${name}] license.${which} missing`); continue }
      compareVal(`[${name}] license.${which}.bg`, ml[which].bg, tl[which].bg)
      compareVal(`[${name}] license.${which}.labelColor`, ml[which].labelColor, tl[which].labelColor)
      compareVal(`[${name}] license.${which}.labelFontSize`, ml[which].labelFontSize, tl[which].labelFontSize)
      compareVal(`[${name}] license.${which}.radius`, ml[which].radius, tl[which].radius)
      compareVal(`[${name}] license.${which}.borderColor`, ml[which].borderColor, tl[which].borderColor)
      compareRect(`[${name}] license.${which}.rect`, ml[which].rect, tl[which].rect)
      compareRect(`[${name}] license.${which}.labelRect`, ml[which].labelRect, tl[which].labelRect)
    }
    if (ml.dialog && tl.dialog) {
      compareRect(`[${name}] dialog.rect`, ml.dialog.rect, tl.dialog.rect)
      compareVal(`[${name}] dialog.flexShrink`, ml.dialog.flexShrink, tl.dialog.flexShrink)
      compareVal(`[${name}] dialog.flexDirection`, ml.dialog.flexDirection, tl.dialog.flexDirection)
      compareVal(`[${name}] dialog.bg`, ml.dialog.bg, tl.dialog.bg)
    } else diffs.push(`[${name}] dialog missing (${!!ml.dialog} vs ${!!tl.dialog})`)
    compareVal(`[${name}] root.rect`, JSON.stringify(modern.root && modern.root.rect), JSON.stringify(target.root && target.root.rect))
    // Text rows.
    for (const key of ['nowPlaying', 'time', 'tabActive']) {
      const a = modern.texts[key]
      const b = target.texts[key]
      if (!a || !b) { diffs.push(`[${name}] text.${key} missing (${!!a} vs ${!!b})`); continue }
      compareVal(`[${name}] text.${key}.color`, a.color, b.color)
      compareVal(`[${name}] text.${key}.fontSize`, a.fontSize, b.fontSize)
      compareVal(`[${name}] text.${key}.fontWeight`, a.fontWeight, b.fontWeight)
      compareVal(`[${name}] text.${key}.lineHeight`, a.lineHeight, b.lineHeight)
      compareRect(`[${name}] text.${key}.rect`, a.rect, b.rect)
    }
    return diffs.length - before
  }
  const legacyDiffCount = compareMode('legacy', legacy)
  const simDiffCount = compareMode('edgesim', sim)
  report.parity = { diffs, legacyDiffCount, simDiffCount }
  check('legacy mode parity with modern for all measured rects/colors/fonts', legacyDiffCount === 0, legacyDiffCount ? diffs.slice(0, 6).join(' ; ') : `${diffs.length} diffs total`)
  check('edge-sim (EdgeHTML gap/display:contents semantics) parity with modern', simDiffCount === 0, simDiffCount ? diffs.slice(0, 6).join(' ; ') : `${diffs.length} diffs total`)

  // Edge-sim specific: gap fallback margins really active and produce same geometry.
  const simPlayer = sim.playerRow
  check('[edgesim] player row children use margin fallback 0/12px/12px (gap unsupported in EdgeHTML)', simPlayer && simPlayer.kids.length === 3 && simPlayer.kids[0].marginLeft === '0px' && simPlayer.kids[1].marginLeft === '12px' && simPlayer.kids[2].marginLeft === '12px' && simPlayer.kids.every((k) => k.marginTop === '0px'), JSON.stringify(simPlayer && simPlayer.kids.map((k) => ({ ml: k.marginLeft, mt: k.marginTop, rect: k.rect }))))
  check('[edgesim] gap computes to normal (ignored) on flex containers', sim.gaps.every((g) => g.gap === 'normal'), [...new Set(sim.gaps.map((g) => g.gap))].join(','))
  check('[edgesim] every horizontal gap container is tagged zygote-gap-row', sim.gaps.filter((g) => g.dir === 'row' || g.dir === 'row-reverse').every((g) => g.tagged === true) && sim.gaps.filter((g) => g.dir === 'column').every((g) => g.tagged === false), JSON.stringify(sim.gaps.map((g) => ({ dir: g.dir, tagged: g.tagged }))))
  check('[legacy] native gap still used in Chromium legacy branch (no margin fallback active)', legacy.gaps.every((g) => g.gap !== 'normal') && legacy.playerRow.kids.every((k) => k.marginLeft === '0px'), legacy.gaps.map((g) => g.gap).join(','))
  check('[modern] gap computes natively (e.g. 8px/12px/6px)', modern.gaps.some((g) => g.gap === '8px') && modern.gaps.some((g) => g.gap === '12px') && modern.gaps.some((g) => g.gap === '6px'), [...new Set(modern.gaps.map((g) => g.gap))].join(','))
  check('[edgesim] ResizeObserver is the legacy functional fallback (native hidden; no-op replaced)', sim.apis.resizeObserverSource !== modern.apis.resizeObserverSource && !sim.apis.resizeObserverSource.includes('[native code]') && sim.apis.resizeObserverSource.length > 20, sim.apis.resizeObserverSource)

  // RNW atomic gap from RN style props (`style={{ gap: 8 }}` in PactModal footer):
  // EdgeHTML ignores the atomic `gap`; the legacy wrapper records it and the
  // JS shim turns it into margins on the footer buttons. Verify in the dialog.
  const fModern = report.modes.modern.license.footer
  const fLegacy = report.modes.legacy.license.footer
  const fSim = report.modes.edgesim.license.footer
  check('[modern] licence footer uses native gap 8px between buttons', fModern && fModern.gap === '8px' && fModern.kids.length === 2 && fModern.kids.every((k) => k.marginLeft === '0px' && k.marginTop === '0px'), JSON.stringify(fModern))
  check('[legacy] RNW atomic gap stays native in Chromium forced-legacy mode (fallback gate is off); JS still tags the row', fLegacy && fLegacy.gap === '8px' && fLegacy.kids.length === 2 && fLegacy.kids.every((k) => k.marginLeft === '0px') && fLegacy.tagged.includes('zygote-rnw-gap-row'), JSON.stringify(fLegacy))
  check('[edgesim] licence footer buttons spaced 8px by the RNW gap fallback (no gap, no native margins)', fSim && fSim.gap === 'normal' && fSim.kids.length === 2 && fSim.kids[0].marginLeft === '0px' && fSim.kids[1].marginLeft === '8px' && fSim.kids.every((k) => k.marginTop === '0px') && fSim.tagged.includes('zygote-rnw-gap-row'), JSON.stringify(fSim))
  check('[edgesim] licence footer button geometry matches modern (8px between reject and accept)', fSim && fModern && near(fSim.kids[1].rect[0] - (fSim.kids[0].rect[0] + fSim.kids[0].rect[2]), 8) && near(fModern.kids[1].rect[0] - (fModern.kids[0].rect[0] + fModern.kids[0].rect[2]), 8), `modern gap=${fModern && (fModern.kids[1].rect[0] - (fModern.kids[0].rect[0] + fModern.kids[0].rect[2]))} sim gap=${fSim && (fSim.kids[1].rect[0] - (fSim.kids[0].rect[0] + fSim.kids[0].rect[2]))}`)

  fs.writeFileSync(path.join(outDir, 'legacy-report.json'), JSON.stringify(report, null, 2))
  const failed = results.filter((r) => !r.pass)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed; parity diffs: legacy=${legacyDiffCount}, edgesim=${simDiffCount}`)
  console.log(`screenshots: ${outDir}\\legacy-{modern,legacy,edgesim}-{license,home}.png`)
  if (failed.length) process.exitCode = 1
} catch (err) {
  console.error('legacy-browser test crashed:', err)
  process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
  server.kill()
}
