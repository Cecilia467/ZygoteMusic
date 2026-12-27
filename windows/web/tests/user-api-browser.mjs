// Real-browser test for the LX user-script runtime.
//
// Node tests (user-api-*.test.mjs) host the sandbox in worker_threads / vm. This
// script runs the SAME controller + generated sandbox in the installed Edge
// (Chromium) through Playwright, exercising the real browser transports:
//   - Blob-URL Web Worker (primary)
//   - sandbox="allow-scripts" opaque-origin iframe (fallback)
//   - auto fallback when Worker construction throws / the Worker handshake times out
//   - isolation probes and postMessage-forgery attempts from inside the iframe
//
// It cannot execute EdgeHTML 15 (not installed on this machine); the EdgeHTML
// syntax guarantees are covered by acorn ES2017 parsing in user-api-preload.test.mjs.
//
// Usage: node windows/web/tests/user-api-browser.mjs [--headed]
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const runtimeDir = path.resolve(here, '../runtime/user-api')
const port = Number(process.env.PORT || 5211)

const mime = { '.html': 'text/html; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' }

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)
    let file = null
    if (url.pathname === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }
    if (url.pathname === '/' || url.pathname === '/page.html') file = path.join(here, 'user-api-browser-page.html')
    else if (url.pathname.startsWith('/runtime/')) {
      const rel = decodeURIComponent(url.pathname.slice('/runtime/'.length))
      const candidate = path.resolve(runtimeDir, rel)
      if (candidate.startsWith(runtimeDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) file = candidate
    }
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('Not found')
      return
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' })
    fs.createReadStream(file).pipe(res)
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' })
    res.end(String(err))
  }
})

const edgePath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p))
if (!edgePath) {
  console.error('Microsoft Edge not found; skipping browser runtime test')
  process.exit(0)
}

let browser = null
let failed = 0
const passed = []
const pageErrors = []
const consoleErrors = []

function check(name, fn) {
  try {
    fn()
    passed.push(name)
    console.log('  ok   ' + name)
  } catch (err) {
    failed++
    console.error('  FAIL ' + name + ': ' + (err && err.message ? err.message : err))
  }
}

async function scenario(page, name) {
  const result = await page.evaluate((scenarioName) => window.__lxScenario(scenarioName), name)
  if (result && result.scenarioError) throw new Error(`scenario ${name} threw: ${result.scenarioError}`)
  return result
}

try {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  browser = await chromium.launch({ executablePath: edgePath, headless: !process.argv.includes('--headed'), args: ['--no-sandbox', '--disable-features=msEdgeFirstRunExperience'] })
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } })
  page.on('pageerror', (err) => pageErrors.push(err && err.stack ? err.stack : String(err)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  await page.goto(`http://127.0.0.1:${port}/page.html`, { waitUntil: 'load', timeout: 30000 })
  await page.waitForFunction(() => window.__lxReady === true, null, { timeout: 15000 })

  console.log('\n[1] worker-flow: Blob-URL Web Worker transport, full musicUrl round trip')
  {
    const r = await scenario(page, 'worker-flow')
    check('transport is worker during and after the flow', () => {
      assert.equal(r.transportDuringFlow, 'worker')
      assert.equal(r.transportAfterFlow, 'worker')
    })
    check('init event is the genuine preload init', () => {
      assert.equal(r.initData.status, true)
      assert.deepEqual(r.initData.info.sources, { kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } })
    })
    check('lx.request reached the parent with the URL and options', () => {
      assert.equal(r.requestUrl, 'https://api.example.com/browser?name=Browser%20Song')
      assert.deepEqual(r.requestOptions, { method: 'get', binary: false, timeout: 4000 })
    })
    check('script resolved the music URL from the app response', () => {
      assert.deepEqual(r.response, { requestKey: 'browser__1', status: true, result: { source: 'kw', action: 'musicUrl', data: { type: '128k', url: 'https://cdn.example.com/browser.mp3' } } })
    })
    check('logs include the preload line and the setTimeout callback; no errors', () => {
      assert.ok(r.logs.includes('Preload finished.'))
      assert.ok(r.logs.includes('TIMER_OK'))
      assert.deepEqual(r.errorLogs, [])
    })
    check('destroy() releases the transport', () => assert.equal(r.transportAfterDestroy, null))
  }

  console.log('\n[2] iframe-flow: sandbox="allow-scripts" opaque-origin iframe fallback, full round trip')
  {
    const r = await scenario(page, 'iframe-flow')
    check('transport is iframe during and after the flow', () => {
      assert.equal(r.transportDuringFlow, 'iframe')
      assert.equal(r.transportAfterFlow, 'iframe')
    })
    check('init event is the genuine preload init', () => {
      assert.equal(r.initData.status, true)
      assert.deepEqual(r.initData.info.sources, { kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } })
    })
    check('lx.request reached the parent with the URL and options', () => {
      assert.equal(r.requestUrl, 'https://api.example.com/browser?name=Browser%20Song')
      assert.deepEqual(r.requestOptions, { method: 'get', binary: false, timeout: 4000 })
    })
    check('script resolved the music URL from the app response', () => {
      assert.deepEqual(r.response, { requestKey: 'browser__1', status: true, result: { source: 'kw', action: 'musicUrl', data: { type: '128k', url: 'https://cdn.example.com/browser.mp3' } } })
    })
    check('logs include the preload line and the setTimeout callback; no errors', () => {
      assert.ok(r.logs.includes('Preload finished.'))
      assert.ok(r.logs.includes('TIMER_OK'))
      assert.deepEqual(r.errorLogs, [])
    })
  }

  console.log('\n[3] auto-worker: default transport is the Worker')
  {
    const r = await scenario(page, 'auto-worker')
    check('auto selected worker', () => assert.equal(r.transportDuringFlow, 'worker'))
    check('flow completed', () => assert.equal(r.response.status, true))
  }

  console.log('\n[4] auto-fallback-throw: Worker constructor throws -> iframe fallback')
  {
    const r = await scenario(page, 'auto-fallback-throw')
    check('fell back to iframe', () => assert.equal(r.transportDuringFlow, 'iframe'))
    check('flow completed on the fallback', () => {
      assert.equal(r.response.status, true)
      assert.equal(r.response.result.data.url, 'https://cdn.example.com/browser.mp3')
      assert.ok(r.logs.includes('TIMER_OK'))
      assert.deepEqual(r.errorLogs, [])
    })
    check('no spurious init-failed event was emitted before the fallback', () => {
      const inits = r.events.filter((e) => e.action === 'init')
      assert.equal(inits.length, 1)
      assert.equal(inits[0].errorMessage, undefined)
      assert.equal(JSON.parse(inits[0].data).status, true)
    })
  }

  console.log('\n[5] auto-fallback-silent: Worker never handshakes -> timeout -> iframe fallback')
  {
    const r = await scenario(page, 'auto-fallback-silent')
    check('fell back to iframe after the worker handshake timeout', () => assert.equal(r.transportDuringFlow, 'iframe'))
    check('flow completed on the fallback', () => {
      assert.equal(r.response.status, true)
      assert.equal(r.response.result.data.url, 'https://cdn.example.com/browser.mp3')
      assert.ok(r.logs.includes('TIMER_OK'))
      assert.deepEqual(r.errorLogs, [])
    })
    check('only the genuine init event reached the app', () => {
      const inits = r.events.filter((e) => e.action === 'init')
      assert.equal(inits.length, 1)
      assert.equal(inits[0].errorMessage, undefined)
      assert.equal(JSON.parse(inits[0].data).status, true)
    })
  }

  console.log('\n[6] worker-isolation: no DOM/storage/network/app globals, no eval/Function, no raw postMessage')
  {
    const r = await scenario(page, 'worker-isolation')
    const p = r.probes
    check('transport is worker', () => assert.equal(r.transport, 'worker'))
    check('DOM/storage/network globals are absent', () => {
      for (const key of ['document', 'window', 'parent', 'localStorage', 'gtDocument', 'gtLocalStorage', 'fetch', 'XMLHttpRequest', 'WebSocket', 'indexedDB', 'importScripts', 'parentDocument', 'parentLx', 'parentRuntime', 'parentEmit']) {
        assert.equal(p[key], 'undefined', `${key} should be undefined in a worker, got ${p[key]}`)
      }
    })
    check('prototype-chain capabilities are unreachable (S-05)', () => {
      // On a WebAssembly host the user script runs inside QuickJS, which has no
      // host WorkerGlobalScope at all. The eval fallback scrubs the prototype
      // chain (covered by user-api-fallback.test.mjs).
      for (const key of ['protoFetch', 'protoImportScripts', 'protoPostMessage', 'workerGlobalScopeFetch', 'workerGlobalScopeImportScripts']) {
        assert.equal(p[key], 'undefined', `${key} should be undefined, got ${p[key]}`)
      }
    })
    check('lx is reachable via self, globalThis and bare identifier', () => {
      assert.equal(p.selfLx, 'object')
      assert.equal(p.gtLx, 'object')
      assert.equal(p.bareLx, 'object')
      assert.equal(p.lxVersion, '2.0.0')
    })
    check('eval, Function and raw postMessage are blocked', () => {
      assert.equal(p.eval, 'THREW:eval is not available')
      assert.equal(p.functionCtor, 'THREW:Dynamic code execution is not allowed.')
      assert.equal(p.functionProtoCtor, 'THREW:Dynamic code execution is not allowed.')
      assert.equal(p.postMessage, 'THREW:postMessage is not available to user scripts')
      assert.equal(p.gtPostMessage, 'THREW:postMessage is not available to user scripts')
    })
    check('only the genuine init reached the app; forgery attempts failed', () => {
      const inits = r.events.filter((e) => e.action === 'init')
      assert.equal(inits.length, 1)
      assert.equal(JSON.parse(inits[0].data).status, true)
      assert.equal(JSON.stringify(r.events).includes('FORGED_LOG'), false)
      assert.equal(JSON.stringify(r.events).includes('iframe-spoof'), false)
      assert.equal(JSON.stringify(r.events).includes('forged'), false)
      // Object.prototype accessors planted by the script never saw the envelope/token.
      assert.ok(r.events.some((e) => e.action === 'log' && e.log === 'LEAK none'))
      assert.equal(JSON.stringify(r.events).includes('leaked-token'), false)
    })
  }

  console.log('\n[7] iframe-isolation: opaque-origin sandbox; forged parent.postMessage is rejected; app DOM/storage unreachable')
  {
    const r = await scenario(page, 'iframe-isolation')
    const p = r.probes
    check('transport is iframe', () => assert.equal(r.transport, 'iframe'))
    check('opaque origin: app DOM, app globals and localStorage are unreachable', () => {
      // The lockdown shadows localStorage with an inert undefined property before the preload runs, so it is not even readable.
      assert.equal(p.localStorage, 'undefined')
      if (p.parent === 'undefined') {
        // WebAssembly host: the iframe fallback runs the QuickJS engine, so the
        // interpreter realm has no DOM, no parent and no WindowProxy at all.
        assert.equal(p.parentDocument, 'undefined')
        assert.equal(p.parentLx, 'undefined')
        assert.equal(p.parentRuntime, 'undefined')
        assert.equal(p.parentEmit, 'undefined')
      } else {
        assert.equal(p.parentDocument.startsWith('THREW:'), true, 'parent.document should throw: ' + p.parentDocument)
        // Cross-origin WindowProxy: every named property read on `parent` throws SecurityError.
        assert.equal(p.parentLx.startsWith('THREW:'), true, 'parent.lx should throw: ' + p.parentLx)
        assert.equal(p.parentRuntime.startsWith('THREW:'), true, 'parent.__ZYGOTE_USER_API_RUNTIME__ should throw: ' + p.parentRuntime)
        assert.equal(p.parentEmit.startsWith('THREW:'), true, 'parent.__ZYGOTE_EMIT_API_ACTION__ should throw: ' + p.parentEmit)
      }
    })
    check('globalThis hides the DOM; legacy eval iframe only owns a throwaway document', () => {
      assert.equal(p.gtDocument, 'undefined')
      assert.equal(p.gtLocalStorage, 'undefined')
      if (p.parent === 'undefined') {
        // QuickJS engine (WebAssembly host): no DOM in the interpreter realm.
        assert.equal(p.document, 'undefined')
        assert.equal(p.window, 'undefined')
      } else {
        // Documented limitation of the EdgeHTML-15 eval fallback: bare
        // `document` is the iframe's own empty DOM (network blocked by CSP),
        // never the app DOM.
        assert.equal(p.document, 'object')
        assert.equal(p.window, 'object')
      }
    })
    check('network APIs are removed', () => {
      for (const key of ['fetch', 'XMLHttpRequest', 'WebSocket', 'indexedDB', 'importScripts']) assert.equal(p[key], 'undefined', `${key} should be undefined, got ${p[key]}`)
    })
    check('lx is reachable via globalThis and bare identifier; eval/Function/postMessage blocked', () => {
      assert.equal(p.gtLx, 'object')
      assert.equal(p.bareLx, 'object')
      assert.equal(p.selfLx, 'object')
      assert.equal(p.lxVersion, '2.0.0')
      assert.equal(p.eval, 'THREW:eval is not available')
      assert.equal(p.functionCtor, 'THREW:Dynamic code execution is not allowed.')
      assert.equal(p.functionProtoCtor, 'THREW:Dynamic code execution is not allowed.')
      assert.equal(p.postMessage, 'THREW:postMessage is not available to user scripts')
      // globalThis is the plain sandbox object in the iframe fallback and has no postMessage at all.
      assert.equal(p.gtPostMessage.startsWith('THREW:'), true)
    })
    check('forged parent.postMessage events (fake token / no token / no envelope) were ignored', () => {
      const inits = r.events.filter((e) => e.action === 'init')
      assert.equal(inits.length, 1)
      assert.equal(inits[0].errorMessage, undefined)
      assert.equal(JSON.parse(inits[0].data).status, true)
      const text = JSON.stringify(r.events)
      assert.equal(text.includes('FORGED_LOG'), false)
      assert.equal(text.includes('iframe-spoof'), false)
      assert.equal(text.includes('no-envelope'), false)
      assert.equal(text.includes('forged'), false)
      assert.equal(text.includes('leaked-token'), false)
      // The Object.prototype token-theft attempt did not capture the sandbox token.
      assert.ok(r.events.some((e) => e.action === 'log' && e.log === 'LEAK none'))
    })
  }

  console.log('\n[8] worker-blocked: explicit worker transport failure surfaces the Android init-failed pair')
  {
    const r = await scenario(page, 'worker-blocked')
    check('transport released', () => assert.equal(r.transport, null))
    check('init-failed shape and error log', () => {
      const inits = r.events.filter((e) => e.action === 'init')
      assert.equal(inits.length, 1)
      assert.equal(inits[0].errorMessage, 'Unable to start user script sandbox: Worker blocked by host')
      assert.equal(inits[0].data, '{ "info": null, "status": false, "errorMessage": "Create JavaScript Env Failed" }')
      const errs = r.events.filter((e) => e.action === 'log' && e.type === 'error')
      assert.equal(errs.length, 1)
      assert.equal(errs[0].log, 'Unable to start user script sandbox: Worker blocked by host')
    })
  }

  console.log('\n[9] page health')
  check('no uncaught page errors', () => assert.deepEqual(pageErrors, []))
  check('no console.error output from the page or sandboxes', () => assert.deepEqual(consoleErrors, []))
} catch (err) {
  failed++
  console.error('browser runtime test crashed:', err && err.stack ? err.stack : err)
} finally {
  if (browser) await browser.close().catch(() => {})
  server.close()
}

console.log(`\n${passed.length} checks passed, ${failed} failed`)
if (pageErrors.length) console.error('pageErrors:', pageErrors)
if (consoleErrors.length) console.error('consoleErrors:', consoleErrors)
process.exit(failed ? 1 : 0)
