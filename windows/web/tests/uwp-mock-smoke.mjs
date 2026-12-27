// Browser integration test for the UWP bridge path.
//
// Boots the real built bundle in Edge (Chromium) with a mock UWP host injected
// before app scripts: window.__ZYGOTE_UWP__, window.external.notify and an
// in-page implementation of the C# bridge methods (storage/files/http/...).
// This exercises the same JS code paths the real WebView uses:
//   - transport detection + window.__ZYGOTE_UWP_DISPATCH__ round trips
//   - AsyncStorage through bridge storage.*
//   - file logging / app data through bridge files.*
//   - window.fetch replacement routed through http.fetch (incl. large chunked
//     responses using the shell's {__zygoteChunk:{transfer,seq,total,data}} format)
//
// Usage: node windows/web/tests/uwp-mock-smoke.mjs   (needs a fresh `vite build`)

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')
const port = 5211
const edgePath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find(p => fs.existsSync(p))
if (!edgePath) {
  console.error('Edge not found; skipping UWP mock bridge smoke test')
  process.exit(0)
}

const server = spawn(process.execPath, [path.resolve(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(port) },
  stdio: 'ignore',
})
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
let browser
let exitCode = 0

try {
  await sleep(500)
  browser = await chromium.launch({ executablePath: edgePath, headless: true, args: ['--no-sandbox', '--disable-features=msEdgeFirstRunExperience'] })
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, locale: 'zh-CN' })
  const page = await context.newPage()
  const logs = []
  page.on('console', msg => logs.push(`[${msg.type()}] ${msg.text()}`))
  page.on('pageerror', err => logs.push(`[pageerror] ${err.stack || err.message}`))

  // The mock host. Runs in the page before any app script.
  await page.addInitScript(() => {
    const w = window
    const store = Object.create(null)
    const vfs = new Map() // path -> { isFolder, bytes: Uint8Array, lastModified }
    const calls = []
    const record = (method, params) => {
      calls.push({ method, keys: params ? Object.keys(params) : [] })
      if (calls.length > 500) calls.shift()
    }
    w.__MOCK_CALLS__ = calls
    w.__MOCK_STORE__ = store
    w.__MOCK_VFS__ = vfs

    const normalize = (p) => {
      let s = String(p == null ? '' : p).replace(/\\/g, '/').replace(/\/+/g, '/')
      if (!/^(temp|local):/.test(s)) s = 'local:/' + s.replace(/^\/+/, '')
      s = s.replace(/^(temp|local):\/?/, '$1:/')
      return s
    }
    const isRoot = (p) => p === 'temp:/' || p === 'local:/'
    const baseName = (p) => { const c = p.replace(/\/+$/, ''); const i = c.lastIndexOf('/'); return i >= 0 ? c.slice(i + 1) : c }
    const dirName = (p) => { const c = p.replace(/\/+$/, ''); const i = c.lastIndexOf('/'); return i <= 0 ? '' : c.slice(0, i) }
    const ensureDir = (p) => {
      if (isRoot(p)) { if (!vfs.has(p)) vfs.set(p, { isFolder: true, bytes: new Uint8Array(0), lastModified: Date.now() }); return }
      const parent = dirName(p)
      if (parent && parent !== p) ensureDir(parent)
      if (!vfs.has(p)) vfs.set(p, { isFolder: true, bytes: new Uint8Array(0), lastModified: Date.now() })
    }
    const b64ToBytes = (b64) => {
      const bin = atob(String(b64 || ''))
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      return out
    }
    const bytesToB64 = (bytes) => {
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)))
      return btoa(bin)
    }
    const utf8Encode = (s) => new TextEncoder().encode(s)
    const utf8Decode = (b) => new TextDecoder().decode(b)
    const info = (p, node) => ({
      name: baseName(p), path: p, size: node.isFolder ? 0 : node.bytes.length, isFolder: !!node.isFolder,
      lastModified: node.lastModified || Date.now(), mime: node.isFolder ? '' : 'application/octet-stream',
    })

    const reply = (id, result) => { w.__ZYGOTE_UWP_DISPATCH__(JSON.stringify({ id, ok: true, result: result === undefined ? null : result })) }
    const fail = (id, code, message) => { w.__ZYGOTE_UWP_DISPATCH__(JSON.stringify({ id, ok: false, error: { code, message } })) }

    const handlers = {
      'bridge.ping': (p) => ({ pong: true, time: Date.now(), host: 'MockUwp', protocol: 1 }),
      'log.write': (p) => { record('log.write', p); return true },
      'app.info': () => ({ name: 'Zygote Music', version: '1.0.0.0', isMobile: true, isDesktop: false, theme: 'dark', arch: 'x64', locale: 'zh-CN' }),
      'app.exit': () => { w.__MOCK_EXITED__ = true; return true },
      'app.setKeepAwake': (p) => ({ enabled: !!p.enabled }),
      'app.setStatusBar': () => ({ supported: true, visible: true, height: 24 }),
      'window.getInfo': () => ({ width: w.innerWidth, height: w.innerHeight, scale: w.devicePixelRatio || 1, insets: { top: 0, right: 0, bottom: 0, left: 0 }, isMobile: true }),
      'device.info': () => ({ name: 'Mock Windows Phone', manufacturer: 'Mock', model: 'Phone', arch: 'arm', isMobile: true, isDesktop: false, osVersion: '10.0.15063' }),
      'locale.get': () => ({ language: 'zh-CN', languages: ['zh-CN', 'en-US'], region: 'CN' }),
      'clipboard.getText': () => ({ text: '' }),
      'clipboard.setText': () => true,
      'share.text': () => ({ shown: true }),
      'notifications.show': (p) => ({ shown: true, id: p.id || 'n1' }),
      'notifications.cancel': () => ({ cancelled: true }),
      'notifications.clear': () => true,
      'system.openUrl': () => ({ opened: true }),

      'storage.get': (p) => ({ value: Object.prototype.hasOwnProperty.call(store, p.key) ? store[p.key] : null }),
      'storage.set': (p) => { store[p.key] = p.value; return true },
      'storage.remove': (p) => { delete store[p.key]; return true },
      'storage.keys': () => ({ keys: Object.keys(store) }),
      'storage.clear': () => { for (const k of Object.keys(store)) delete store[k]; return true },

      'files.exists': (p) => ({ exists: isRoot(normalize(p.path)) || vfs.has(normalize(p.path)) }),
      'files.stat': (p) => {
        const k = normalize(p.path)
        if (isRoot(k)) return { name: k, path: k, size: 0, isFolder: true, lastModified: 0, mime: '' }
        const node = vfs.get(k)
        if (!node) { fail(p.__id, 'ENOENT', 'not found: ' + k); return undefined }
        return info(k, node)
      },
      'files.mkdir': (p) => { const k = normalize(p.path); ensureDir(k); return { path: k } },
      'files.list': (p) => {
        const k = normalize(p.path)
        const node = vfs.get(k)
        if (!isRoot(k) && (!node || !node.isFolder)) { fail(p.__id, 'ENOENT', 'not a folder: ' + k); return undefined }
        const prefix = k.endsWith('/') ? k : k + '/'
        const entries = []
        for (const [fp, fn] of vfs) {
          if (fp === k || !fp.startsWith(prefix)) continue
          const rest = fp.slice(prefix.length)
          if (rest.includes('/')) continue
          entries.push(info(fp, fn))
        }
        return { path: k, entries }
      },
      'files.read': (p) => {
        const k = normalize(p.path)
        const node = vfs.get(k)
        if (!node || node.isFolder) { fail(p.__id, 'ENOENT', 'not a file: ' + k); return undefined }
        const offset = Number(p.offset || 0)
        const length = p.length == null ? node.bytes.length - offset : Number(p.length)
        const slice = node.bytes.subarray(offset, Math.min(node.bytes.length, offset + length))
        const encoding = p.encoding === 'utf8' ? 'utf8' : 'base64'
        return { data: encoding === 'utf8' ? utf8Decode(slice) : bytesToB64(slice), encoding, size: node.bytes.length, offset, bytesRead: slice.length, eof: offset + slice.length >= node.bytes.length }
      },
      'files.write': (p) => {
        const k = normalize(p.path)
        ensureDir(dirName(k))
        const prev = vfs.get(k)
        const data = p.encoding === 'base64' ? b64ToBytes(p.data) : utf8Encode(String(p.data == null ? '' : p.data))
        let bytes
        if (p.append) {
          const base = prev && !prev.isFolder ? prev.bytes : new Uint8Array(0)
          bytes = new Uint8Array(base.length + data.length); bytes.set(base, 0); bytes.set(data, base.length)
        } else if (p.offset != null && Number(p.offset) > 0) {
          const base = prev && !prev.isFolder ? prev.bytes : new Uint8Array(0)
          const off = Number(p.offset)
          const end = Math.max(base.length, off + data.length)
          bytes = new Uint8Array(end); bytes.set(base, 0); bytes.set(data, off)
        } else {
          bytes = data
        }
        vfs.set(k, { isFolder: false, bytes, lastModified: Date.now() })
        return { path: k, size: bytes.length }
      },
      'files.delete': (p) => {
        const k = normalize(p.path)
        for (const fp of Array.from(vfs.keys())) if (fp === k || fp.startsWith(k + '/')) vfs.delete(fp)
        return true
      },
      'files.move': (p) => {
        const from = normalize(p.from); const to = normalize(p.to)
        for (const fp of Array.from(vfs.keys())) {
          if (fp === from || fp.startsWith(from + '/')) { vfs.set(to + fp.slice(from.length), vfs.get(fp)); vfs.delete(fp) }
        }
        return { path: to }
      },
      'files.copy': (p) => {
        const from = normalize(p.from); const to = normalize(p.to)
        for (const fp of Array.from(vfs.keys())) {
          if (fp === from || fp.startsWith(from + '/')) vfs.set(to + fp.slice(from.length), vfs.get(fp))
        }
        return { path: to }
      },
      'files.pickFile': () => ({ files: [], cancelled: true }),
      'files.pickFolder': () => ({ folder: null, cancelled: true }),
      'files.saveFile': () => ({ cancelled: true }),
      'files.download': () => ({ statusCode: 0, bytesWritten: 0, path: null, error: 'mock: download disabled' }),
      'files.cancelDownload': () => true,

      'http.fetch': (p) => {
        const url = String(p.url || '')
        if (url.indexOf('mock.test/echo') >= 0) {
          return { ok: true, status: 200, statusText: 'OK', url, headers: { 'content-type': 'application/json; charset=utf-8', 'x-mock': '1', 'set-cookie': 'a=b; kw_token=abc123' }, body: JSON.stringify({ echo: true, method: p.method, body: p.body == null ? null : String(p.body).slice(0, 200), headerCount: Object.keys(p.headers || {}).length }), bodyEncoding: 'utf8', size: 100, contentType: 'application/json' }
        }
        if (url.indexOf('mock.test/big') >= 0) {
          const payload = { big: 'x'.repeat(900000), tail: 'END' }
          return { ok: true, status: 200, statusText: 'OK', url, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), bodyEncoding: 'utf8', size: 900000, contentType: 'application/json' }
        }
        if (url.indexOf('mock.test/binary') >= 0) {
          return { ok: true, status: 200, statusText: 'OK', url, headers: { 'content-type': 'audio/mpeg' }, body: bytesToB64(new Uint8Array([0, 1, 2, 250, 255])), bodyEncoding: 'base64', size: 5, contentType: 'audio/mpeg' }
        }
        return { ok: false, status: 0, statusText: '', url, headers: {}, body: 'mock host: network disabled for ' + url, bodyEncoding: 'utf8', size: 0, contentType: '' }
      },
      'http.abort': () => true,
    }

    // EdgeHTML variants: normally window.external.notify works (ScriptNotify).
    // With ?outbox=1 we simulate the Win10 Mobile 1703 / no-ScriptNotify case
    // where window.external exists but has no notify: the JS transport queues
    // envelopes in window.__ZYGOTE_UWP_OUTBOX__ and the shell drains them via
    // window.__ZYGOTE_DRAIN_OUTBOX__() (polled here like MainPage does).
    function handleRaw(json) {
      let req
      try { req = JSON.parse(json) } catch { return }
      record(req.method, req.params)
      const handler = handlers[req.method]
      if (!handler) { fail(req.id, 'ENOSUCHMETHOD', 'Unknown bridge method: ' + req.method); return }
      let result
      try {
        result = handler(Object.assign({ __id: req.id }, req.params || {}))
      } catch (err) {
        fail(req.id, 'EINTERNAL', String(err && err.message || err))
        return
      }
      if (result === undefined) return // handler already failed
      const full = JSON.stringify({ id: req.id, ok: true, result })
      // Emulate MainPage.InvokeDispatchAsync outbound chunking (>480KB -> 360KB chunks).
      if (full.length > 480 * 1024) {
        const transfer = 't' + Date.now() + Math.random().toString(36).slice(2)
        const size = 360 * 1024
        const total = Math.ceil(full.length / size)
        for (let i = 0; i < total; i++) {
          w.__ZYGOTE_UWP_DISPATCH__({ __zygoteChunk: { transfer, seq: i, total, data: full.slice(i * size, (i + 1) * size) } })
        }
      } else {
        w.__ZYGOTE_UWP_DISPATCH__(full)
      }
    }
    const outboxMode = /[?&]outbox=1/.test(location.search)
    w.__MOCK_OUTBOX_MODE__ = outboxMode
    w.external = outboxMode ? {} : { notify: handleRaw }
    if (outboxMode) {
      setInterval(function () {
        try {
          const drain = w.__ZYGOTE_DRAIN_OUTBOX__
          if (typeof drain !== 'function') return
          for (let i = 0; i < 100; i++) {
            const env = drain()
            if (!env) break
            handleRaw(env)
          }
        } catch (err) {}
      }, 12)
    }
    w.__ZYGOTE_UWP__ = {
      version: 1, platform: 'uwp', host: 'ZygoteUwp', isMobile: true, isDesktop: false, theme: 'dark',
      capabilities: ['app', 'window', 'system', 'device', 'locale', 'clipboard', 'share', 'notifications', 'storage', 'secure', 'files', 'http', 'download', 'log'],
    }
    w.__MOCK_HOST_INSTALLED__ = true
  })

  const outboxMode = !!process.env.ZYGOTE_MOCK_OUTBOX
  await page.goto(`http://127.0.0.1:${port}/${outboxMode ? '?outbox=1' : ''}`, { waitUntil: 'load', timeout: 30000 })
  await page.waitForTimeout(7000)

  const state = await page.evaluate(async () => {
    const w = window
    const root = document.getElementById('zygote-nav-root')
    const calls = w.__MOCK_CALLS__ || []
    const counts = {}
    for (const c of calls) counts[c.method] = (counts[c.method] || 0) + 1
    const result = {
      ready: !!w.__ZYGOTE_READY__,
      nav: !!w.__ZYGOTE_NAV__,
      rootChildren: root ? root.childElementCount : 0,
      bootErrors: w.__ZYGOTE_BOOT_ERRORS__ || [],
      bootErrorText: document.getElementById('boot-error')?.textContent || '',
      hostMarker: w.__ZYGOTE_UWP__ && w.__ZYGOTE_UWP__.host,
      dispatchInstalled: typeof w.__ZYGOTE_UWP_DISPATCH__ === 'function',
      outboxMode: !!w.__MOCK_OUTBOX_MODE__,
      notifyAvailable: typeof (w.external && w.external.notify),
      drainFn: typeof w.__ZYGOTE_DRAIN_OUTBOX__,
      pendingOutbox: (w.__ZYGOTE_UWP_OUTBOX__ || []).length,
      fetchPatched: w.__ZYGOTE_FETCH_PROXY_INSTALLED__ === true,
      exitHook: typeof w.__ZYGOTE_EXIT__ === 'function',
      callCounts: counts,
      storageKeys: Object.keys(w.__MOCK_STORE__ || {}).sort(),
      vfsPaths: Array.from(w.__MOCK_VFS__.keys()).sort(),
    }
    // 1) fetch proxy: JSON round trip with headers + cookies.
    try {
      const res = await w.fetch('https://mock.test/echo?x=1', { method: 'POST', headers: { 'X-Test': 'yes', 'Content-Type': 'application/json' }, body: JSON.stringify({ a: 1 }) })
      result.fetch = {
        ok: res.ok, status: res.status, url: res.url,
        contentType: res.headers.get('content-type'), cookie: res.headers.map['set-cookie'],
        json: await res.json(),
      }
    } catch (err) { result.fetchError = String(err && err.stack || err) }
    // 2) fetch proxy: large response arrives chunked from the shell and is reassembled.
    try {
      const res = await w.fetch('https://mock.test/big')
      const json = await res.json()
      result.big = { ok: res.ok, length: json.big.length, tail: json.tail }
    } catch (err) { result.bigError = String(err && err.stack || err) }
    // 3) fetch proxy: binary (base64) response.
    try {
      const res = await w.fetch('https://mock.test/binary')
      result.binary = Array.from(new Uint8Array(await res.arrayBuffer()))
    } catch (err) { result.binaryError = String(err && err.stack || err) }
    // 4) fetch proxy: network failure -> TypeError('Network request failed').
    try {
      await w.fetch('https://down.example.invalid/x')
      result.networkError = 'did not reject'
    } catch (err) { result.networkError = { name: err.name, message: err.message } }
    // 5) Local media resolver: a file in the bridge FS becomes a playable blob: URL.
    try {
      w.__MOCK_VFS__.set('temp:/song.mp3', { isFolder: false, bytes: new Uint8Array([1, 2, 3, 250, 255, 7]), lastModified: Date.now() })
      const objectUrl = await w.__ZYGOTE_RESOLVE_MEDIA_URL__('temp:/song.mp3')
      const remote = await w.__ZYGOTE_RESOLVE_MEDIA_URL__('https://cdn.example.com/a.mp3')
      let bytes = []
      if (/^blob:/.test(objectUrl)) {
        const r = await fetch(objectUrl)
        bytes = Array.from(new Uint8Array(await r.arrayBuffer()))
      }
      result.media = { objectUrl: objectUrl.slice(0, 5), remote, bytes }
    } catch (err) { result.mediaError = String(err && err.stack || err) }
    // 6) Native events reach the dispatch hook without throwing.
    try {
      w.__ZYGOTE_UWP_DISPATCH__({ event: 'window.visibility', payload: { visible: false } })
      w.__ZYGOTE_UWP_DISPATCH__({ event: 'window.resized', payload: { width: 720, height: 1280, insets: { top: 24, right: 0, bottom: 0, left: 0 } } })
      w.__ZYGOTE_UWP_DISPATCH__({ event: 'theme.changed', payload: { theme: 'light' } })
      result.eventsDispatched = true
    } catch (err) { result.eventsError = String(err && err.stack || err) }
    // 7) window.__ZYGOTE_EXIT__ (used by nav's BackHandler.exitApp) -> bridge app.exit.
    try {
      w.__ZYGOTE_EXIT__()
      await new Promise(resolve => setTimeout(resolve, 80))
      result.exited = w.__MOCK_EXITED__ === true
    } catch (err) { result.exitError = String(err && err.stack || err) }
    return result
  })

  const failures = []
  const check = (name, cond, detail) => { if (!cond) failures.push(name + (detail ? ': ' + detail : '')) }
  check('app ready', state.ready === true)
  check('navigation mounted', state.nav === true && state.rootChildren > 0)
  check('no boot errors', state.bootErrors.length === 0 && !state.bootErrorText, JSON.stringify(state.bootErrors).slice(0, 300) + ' ' + state.bootErrorText.slice(0, 300))
  check('host marker visible', state.hostMarker === 'ZygoteUwp')
  check('dispatch installed', state.dispatchInstalled === true)
  if (state.outboxMode) {
    check('outbox mode: window.external.notify absent', state.notifyAvailable === 'undefined', state.notifyAvailable)
    check('outbox mode: drain hook installed', state.drainFn === 'function', state.drainFn)
    check('outbox mode: queue drained (empty at rest)', state.pendingOutbox === 0, 'pending=' + state.pendingOutbox)
  } else {
    check('direct notify available', state.notifyAvailable === 'function', state.notifyAvailable)
  }
  check('fetch proxy installed', state.fetchPatched === true)
  check('exit hook installed', state.exitHook === true)
  check('bridge methods used', (state.callCounts['storage.get'] || 0) + (state.callCounts['files.stat'] || 0) > 0, JSON.stringify(state.callCounts))
  check('bridge storage persisted keys', state.storageKeys.length > 0, 'keys=' + state.storageKeys.length)
  check('bridge files used for logs/cache', state.vfsPaths.length > 0, 'paths=' + state.vfsPaths.slice(0, 5).join(','))
  check('fetch proxy JSON', state.fetch && state.fetch.ok && state.fetch.status === 200 && state.fetch.json && state.fetch.json.echo === true, JSON.stringify(state.fetch || state.fetchError))
  check('fetch proxy body sent', state.fetch && state.fetch.json && state.fetch.json.method === 'POST' && state.fetch.json.body === '{"a":1}', JSON.stringify(state.fetch && state.fetch.json))
  check('fetch proxy headers', state.fetch && state.fetch.contentType === 'application/json; charset=utf-8' && state.fetch.cookie === 'a=b; kw_token=abc123', JSON.stringify(state.fetch))
  check('fetch proxy large chunked response', state.big && state.big.ok && state.big.length === 900000 && state.big.tail === 'END', JSON.stringify(state.big || state.bigError))
  check('fetch proxy binary response', state.binary && state.binary.join(',') === '0,1,2,250,255', JSON.stringify(state.binary || state.binaryError))
  // The proxy now preserves a specific native failure reason (audit P2-12) and only
  // falls back to the generic message when the host gives none.
  check('fetch proxy network error', state.networkError && state.networkError.name === 'TypeError' && /Network request failed|network disabled/i.test(state.networkError.message), JSON.stringify(state.networkError))
  check('events dispatched without error', state.eventsDispatched === true && !state.eventsError, state.eventsError)
  check('local media resolver -> blob URL', state.media && state.media.objectUrl === 'blob:' && state.media.remote === 'https://cdn.example.com/a.mp3' && state.media.bytes.join(',') === '1,2,3,250,255,7', JSON.stringify(state.media || state.mediaError))
  check('exit hook calls app.exit', state.exited === true, state.exitError || 'not exited')

  console.log(JSON.stringify({ mode: state.outboxMode ? 'outbox' : 'direct-notify', notifyAvailable: state.notifyAvailable, drainFn: state.drainFn, pendingOutbox: state.pendingOutbox, callCounts: state.callCounts, storageKeys: state.storageKeys, vfsPaths: state.vfsPaths, fetch: state.fetch, big: state.big, binary: state.binary, networkError: state.networkError, media: state.media, exited: state.exited, bootErrors: state.bootErrors }, null, 2))
  const errors = logs.filter(l => /\[pageerror\]|\[error\]/.test(l) && !/Failed to load resource/.test(l))
  if (errors.length) console.log('--- page errors ---\n' + errors.slice(0, 10).join('\n'))
  if (failures.length) {
    console.error('FAILURES:\n - ' + failures.join('\n - '))
    exitCode = 1
  } else {
    console.log('UWP mock bridge smoke: ALL OK')
  }
} catch (err) {
  console.error('uwp mock smoke crashed:', err)
  exitCode = 1
} finally {
  try { if (browser) await browser.close() } catch {}
  try { server.kill() } catch {}
}
process.exit(exitCode)
