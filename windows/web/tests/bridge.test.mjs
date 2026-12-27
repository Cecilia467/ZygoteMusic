// Bridge protocol / RPC / fetch-proxy tests using a mock native host.
// Run with:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BridgeError,
  PROTOCOL_VERSION,
  isEventEnvelope,
  isResponseEnvelope,
  normalizeErrorCode,
  parseIncoming,
  serializeRequest,
} from '../bridge/protocol.ts'
import { BridgeClient } from '../bridge/client.ts'
import {
  createMockTransport,
  getTransport,
  isUwpHost,
  setTransport,
} from '../bridge/transport.ts'
import { bytesToBase64, base64ToBytes } from '../bridge/codec.ts'

function freshClient() {
  const mock = createMockTransport()
  const client = new BridgeClient(mock.clientTransport)
  return { mock, client }
}

test('request/response RPC resolves with result and sends the documented envelope', async () => {
  const { mock, client } = freshClient()
  mock.host.onRequest((req) => {
    if (req.method === 'bridge.ping') mock.host.respond(req.id, { pong: true, protocol: PROTOCOL_VERSION })
    else if (req.method === 'storage.get') mock.host.respond(req.id, { value: req.params.key === 'k' ? 'v' : null })
  })
  assert.deepEqual(await client.request('bridge.ping'), { pong: true, protocol: PROTOCOL_VERSION })
  assert.deepEqual(await client.request('storage.get', { key: 'k' }), { value: 'v' })
  assert.deepEqual(await client.request('storage.get', { key: 'missing' }), { value: null })
  assert.equal(mock.host.sent.length, 3)
  const first = JSON.parse(mock.host.sent[0])
  assert.equal(first.method, 'bridge.ping')
  assert.equal(typeof first.id, 'number')
  assert.deepEqual(first.params, {})
  assert.equal(JSON.parse(mock.host.sent[1]).params.key, 'k')
})

test('native error codes normalise to BridgeError', async () => {
  const { mock, client } = freshClient()
  mock.host.onRequest((req) => {
    if (req.method === 'ok') mock.host.respond(req.id, 'fine')
    else if (req.method === 'missing') mock.host.fail(req.id, { code: 'ENOENT', message: 'no such file' })
    else if (req.method === 'bad') mock.host.fail(req.id, { code: 'EINVAL', message: 'bad arg' })
    else if (req.method === 'weird') mock.host.fail(req.id, { code: 'SOMETHING_NEW', message: 'boom' })
    else mock.host.fail(req.id, {})
  })
  assert.equal(await client.request('ok'), 'fine')
  await assert.rejects(client.request('missing'), (err) => {
    assert.ok(err instanceof BridgeError)
    assert.equal(err.code, 'NOT_FOUND')
    assert.equal(err.message, 'no such file')
    return true
  })
  await assert.rejects(client.request('bad'), (err) => err.code === 'INVALID_ARGUMENT')
  await assert.rejects(client.request('weird'), (err) => err.code === 'UNKNOWN' && err.message === 'boom')
  await assert.rejects(client.request('empty'), (err) => err.code === 'UNKNOWN')
  assert.equal(normalizeErrorCode('EACCES'), 'PERMISSION_DENIED')
  assert.equal(normalizeErrorCode('ECANCELED'), 'CANCELLED')
  assert.equal(normalizeErrorCode('ETIMEDOUT'), 'TIMEOUT')
  assert.equal(normalizeErrorCode('ENOSUCHMETHOD'), 'NOT_SUPPORTED')
  assert.equal(normalizeErrorCode(undefined), 'UNKNOWN')
})

test('timeout rejects with TIMEOUT and late responses are ignored', async () => {
  const { mock, client } = freshClient()
  let capturedId = 0
  mock.host.onRequest((req) => { capturedId = req.id })
  await assert.rejects(client.request('slow', {}, { timeoutMs: 30 }), (err) => err instanceof BridgeError && err.code === 'TIMEOUT')
  // Late response for the timed-out id must not throw or resolve anything.
  mock.host.respond(capturedId, 'late')
  // A new request still works after the timeout; unknown responses are ignored.
  mock.host.onRequest((req) => { mock.host.respond(req.id, 'pong') })
  assert.equal(await client.request('after-timeout', {}, { timeoutMs: 1000 }), 'pong')
})

test('AbortSignal aborts a pending request and runs onAbort', async () => {
  const { mock, client } = freshClient()
  const controller = new AbortController()
  let aborted = false
  mock.host.onRequest(() => {})
  const pending = client.request('http.fetch', { url: 'https://example.com' }, {
    timeoutMs: 0,
    signal: controller.signal,
    onAbort: () => { aborted = true },
  })
  controller.abort()
  await assert.rejects(pending, (err) => err instanceof BridgeError && err.code === 'ABORTED')
  assert.equal(aborted, true)
  // Already-aborted signal never reaches the transport.
  const before = mock.host.sent.length
  await assert.rejects(client.request('x', {}, { signal: controller.signal }), (err) => err.code === 'ABORTED')
  assert.equal(mock.host.sent.length, before)
})

test('events reach subscribers; unknown responses are ignored', async () => {
  const { mock, client } = freshClient()
  const seen = []
  const anySeen = []
  const off = client.on('window.resized', (payload) => seen.push(payload))
  client.onAny((payload, event) => anySeen.push([event, payload]))
  mock.host.emit('window.resized', { width: 720, height: 1280, insets: { top: 24 } })
  mock.host.emit('download.progress', { jobId: 'j1', bytesWritten: 10, contentLength: 100 })
  mock.host.respond(99999, 'unknown')
  assert.deepEqual(seen, [{ width: 720, height: 1280, insets: { top: 24 } }])
  assert.equal(anySeen.length, 2)
  assert.equal(anySeen[1][0], 'download.progress')
  off()
  mock.host.emit('window.resized', { width: 1, height: 1 })
  assert.equal(seen.length, 1)
  assert.equal(anySeen.length, 3)
})

test('protocol helpers classify envelopes and reject malformed input', () => {
  assert.equal(isResponseEnvelope({ id: 1, ok: true, result: null }), true)
  assert.equal(isResponseEnvelope({ id: 1, ok: false, error: { code: 'EINVAL' } }), true)
  assert.equal(isResponseEnvelope({ id: '1', ok: true }), false)
  assert.equal(isEventEnvelope({ event: 'window.resized', payload: {} }), true)
  assert.equal(isEventEnvelope({ id: 1, ok: true }), false)
  assert.deepEqual(parseIncoming('{"event":"x","payload":1}'), { event: 'x', payload: 1 })
  assert.deepEqual(parseIncoming({ id: 3, ok: true, result: 4 }), { id: 3, ok: true, result: 4 })
  assert.equal(parseIncoming('not json'), null)
  assert.equal(parseIncoming('{"foo":1}'), null)
  assert.equal(parseIncoming(null), null)
  // Circular params are reported as a BridgeError, not a raw TypeError.
  const circular = {}
  circular.self = circular
  assert.throws(() => serializeRequest({ id: 1, method: 'x', params: circular }), (err) => err instanceof BridgeError && err.code === 'INVALID_ARGUMENT')
})

test('no host: client reports UNAVAILABLE', async () => {
  setTransport(null)
  const originalWindow = globalThis.window
  try {
    delete globalThis.window
    const client = new BridgeClient()
    assert.equal(client.available, false)
    await assert.rejects(client.request('bridge.ping'), (err) => err instanceof BridgeError && err.code === 'UNAVAILABLE')
  } finally {
    if (originalWindow !== undefined) globalThis.window = originalWindow
    setTransport(null)
  }
})

test('UWP transport detection + external.notify + __ZYGOTE_UWP_DISPATCH__ round-trip', async () => {
  const originalWindow = globalThis.window
  const notified = []
  const fakeWindow = {
    __ZYGOTE_UWP__: { version: 1, platform: 'uwp', host: 'ZygoteUwp', capabilities: ['app', 'http'] },
    external: { notify(json) { notified.push(json) } },
    console: { warn() {}, log() {} },
  }
  globalThis.window = fakeWindow
  setTransport(null)
  try {
    assert.equal(isUwpHost(), true)
    assert.equal(getTransport().kind, 'uwp')
    const client = new BridgeClient()
    const pending = client.request('bridge.ping', {}, { timeoutMs: 1000 })
    assert.equal(notified.length, 1)
    const req = JSON.parse(notified[0])
    assert.equal(req.method, 'bridge.ping')
    // Native calls the global dispatch hook with a JSON string.
    assert.equal(typeof fakeWindow.__ZYGOTE_UWP_DISPATCH__, 'function')
    fakeWindow.__ZYGOTE_UWP_DISPATCH__(JSON.stringify({ id: req.id, ok: true, result: { pong: true } }))
    assert.deepEqual(await pending, { pong: true })
    // Events arrive through the same hook; object argument also accepted.
    const events = []
    client.on('back.pressed', (payload) => events.push(payload))
    fakeWindow.__ZYGOTE_UWP_DISPATCH__({ event: 'back.pressed', payload: {} })
    fakeWindow.__zygoteBridgeReceive('{"event":"back.pressed","payload":{"n":2}}')
    assert.equal(events.length, 2)
    // Malformed messages are ignored, not thrown.
    fakeWindow.__ZYGOTE_UWP_DISPATCH__('garbage')
    assert.equal(events.length, 2)
    // Error envelope from the native side.
    const failing = client.request('files.stat', { path: 'local:/nope' }, { timeoutMs: 1000 })
    const req2 = JSON.parse(notified[notified.length - 1])
    fakeWindow.__ZYGOTE_UWP_DISPATCH__({ id: req2.id, ok: false, error: { code: 'ENOENT', message: 'nope' } })
    await assert.rejects(failing, (err) => err.code === 'NOT_FOUND')
  } finally {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
    setTransport(null)
  }
})

test('outbox fallback: no window.external.notify -> envelopes queued and drained by the shell', async () => {
  const originalWindow = globalThis.window
  const fakeWindow = {
    __ZYGOTE_UWP__: { version: 1, platform: 'uwp', host: 'ZygoteUwp', capabilities: ['app', 'storage', 'files', 'http'] },
    // EdgeHTML on Win10 Mobile 1703 / desktop without IsScriptNotifyAllowed:
    // window.external exists but has no notify method.
    external: {},
    console: { warn() {}, log() {} },
  }
  globalThis.window = fakeWindow
  setTransport(null)
  try {
    const client = new BridgeClient()
    assert.equal(client.available, true)
    const p1 = client.request('storage.get', { key: '@font_size' }, { timeoutMs: 1000 })
    const p2 = client.request('storage.get', { key: '@setting_v1' }, { timeoutMs: 1000 })
    // Outbox holds both envelopes in order; the drain hook is installed.
    assert.equal(typeof fakeWindow.__ZYGOTE_DRAIN_OUTBOX__, 'function')
    assert.equal(typeof fakeWindow.__ZYGOTE_UWP_DRAIN_OUTBOX__, 'function')
    assert.equal(fakeWindow.__ZYGOTE_UWP_OUTBOX__.length, 2)
    assert.equal(fakeWindow.__ZYGOTE_DRAIN_OUTBOX__, fakeWindow.__ZYGOTE_UWP_DRAIN_OUTBOX__)
    const first = JSON.parse(fakeWindow.__ZYGOTE_DRAIN_OUTBOX__())
    const second = JSON.parse(fakeWindow.__ZYGOTE_DRAIN_OUTBOX__())
    assert.equal(fakeWindow.__ZYGOTE_DRAIN_OUTBOX__(), '', 'empty string when idle')
    assert.equal(first.method, 'storage.get')
    assert.equal(first.params.key, '@font_size')
    assert.equal(second.params.key, '@setting_v1')
    // Shell handles them and dispatches responses through the same hook.
    fakeWindow.__ZYGOTE_UWP_DISPATCH__(JSON.stringify({ id: first.id, ok: true, result: { value: null } }))
    fakeWindow.__ZYGOTE_UWP_DISPATCH__({ id: second.id, ok: true, result: { value: '{"x":1}' } })
    assert.deepEqual(await p1, { value: null })
    assert.deepEqual(await p2, { value: '{"x":1}' })

    // A throwing external.notify also falls back to the outbox instead of failing.
    fakeWindow.external = { notify() { throw new Error('Access denied') } }
    const p3 = client.request('bridge.ping', {}, { timeoutMs: 1000 })
    assert.equal(fakeWindow.__ZYGOTE_UWP_OUTBOX__.length, 1)
    const third = JSON.parse(fakeWindow.__ZYGOTE_DRAIN_OUTBOX__())
    fakeWindow.__ZYGOTE_UWP_DISPATCH__({ id: third.id, ok: true, result: { pong: true } })
    assert.deepEqual(await p3, { pong: true })

    // The host may force the outbox even when notify exists (useOutbox: true).
    fakeWindow.external = { notify() { throw new Error('should not be called') } }
    fakeWindow.__ZYGOTE_UWP__.useOutbox = true
    const p4 = client.request('bridge.ping', {}, { timeoutMs: 1000 })
    assert.equal(fakeWindow.__ZYGOTE_UWP_OUTBOX__.length, 1)
    const fourth = JSON.parse(fakeWindow.__ZYGOTE_DRAIN_OUTBOX__())
    fakeWindow.__ZYGOTE_UWP_DISPATCH__({ id: fourth.id, ok: true, result: { pong: 'outbox' } })
    assert.deepEqual(await p4, { pong: 'outbox' })

    // When notify exists and works, no outbox entry is created.
    delete fakeWindow.__ZYGOTE_UWP__.useOutbox
    const notified = []
    fakeWindow.external = { notify(json) { notified.push(json) } }
    const p5 = client.request('bridge.ping', {}, { timeoutMs: 1000 })
    assert.equal(notified.length, 1)
    assert.equal(fakeWindow.__ZYGOTE_UWP_OUTBOX__.length, 0)
    fakeWindow.__ZYGOTE_UWP_DISPATCH__({ id: JSON.parse(notified[0]).id, ok: true, result: { pong: 'direct' } })
    assert.deepEqual(await p5, { pong: 'direct' })
  } finally {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
    setTransport(null)
  }
})

test('inbound chunk envelopes from the UWP shell are reassembled before dispatch', async () => {
  const originalWindow = globalThis.window
  const notified = []
  const fakeWindow = {
    __ZYGOTE_UWP__: { version: 1, platform: 'uwp', host: 'ZygoteUwp', capabilities: ['app', 'files'] },
    external: { notify(json) { notified.push(json) } },
    console: { warn() {}, log() {} },
  }
  globalThis.window = fakeWindow
  setTransport(null)
  try {
    const client = new BridgeClient()
    const events = []
    client.on('download.progress', (payload) => events.push(payload))
    const pending = client.request('files.read', { path: 'temp:/big.bin', encoding: 'base64' }, { timeoutMs: 2000 })
    const req = JSON.parse(notified[0])
    // The shell splits responses > 480 KB into {__zygoteChunk:{transfer,seq,total,data}}
    // envelopes and injects each as an object literal. Big base64 payload here.
    const big = 'A'.repeat(300000) + 'B'.repeat(300000)
    const full = JSON.stringify({ id: req.id, ok: true, result: { data: big, size: 600000, eof: true } })
    const size = 200000
    const parts = []
    for (let i = 0; i < full.length; i += size) parts.push(full.slice(i, i + size))
    const transfer = 'abc123'
    const makeChunk = (seq) => ({ __zygoteChunk: { transfer, seq, total: parts.length, data: parts[seq] } })
    // Deliver out of order, with a duplicate, then the rest.
    fakeWindow.__ZYGOTE_UWP_DISPATCH__(makeChunk(1))
    fakeWindow.__ZYGOTE_UWP_DISPATCH__(makeChunk(0))
    fakeWindow.__ZYGOTE_UWP_DISPATCH__(makeChunk(1))
    let settled = false
    pending.then(() => { settled = true }, () => { settled = true })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(settled, false, 'not resolved before the final chunk')
    for (let i = 2; i < parts.length; i++) fakeWindow.__ZYGOTE_UWP_DISPATCH__(makeChunk(i))
    const result = await pending
    assert.equal(result.data.length, 600000)
    assert.equal(result.data, big)
    // Chunked events (e.g. large payload) work through the same buffer.
    const evt = JSON.stringify({ event: 'download.progress', payload: { jobId: 'j9', bytesWritten: 1, contentLength: 2, pad: 'x'.repeat(500000) } })
    const evtParts = [evt.slice(0, 300000), evt.slice(300000)]
    fakeWindow.__ZYGOTE_UWP_DISPATCH__({ __zygoteChunk: { transfer: 't2', seq: 1, total: 2, data: evtParts[1] } })
    fakeWindow.__ZYGOTE_UWP_DISPATCH__({ __zygoteChunk: { transfer: 't2', seq: 0, total: 2, data: evtParts[0] } })
    assert.equal(events.length, 1)
    assert.equal(events[0].jobId, 'j9')
  } finally {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
    setTransport(null)
  }
})

// ---------------------------------------------------------------------------
// fetch proxy (needs a fake window + mock transport)
// ---------------------------------------------------------------------------

function setupFetchProxy() {
  const originalWindow = globalThis.window
  const originalFetch = globalThis.fetch
  const mock = createMockTransport()
  setTransport(mock.clientTransport)
  const fakeWindow = {
    __ZYGOTE_UWP__: { version: 1, platform: 'uwp', host: 'ZygoteUwp', capabilities: ['app', 'http'] },
    external: { notify(json) { mock.clientTransport.send(json) } },
    console: { warn() {}, log() {} },
    fetch: function originalFetchStub() { return Promise.resolve('original-fetch') },
    __ZYGOTE_ORIGINAL_FETCH__: null,
  }
  globalThis.window = fakeWindow
  return {
    mock,
    fakeWindow,
    originalFetch,
    cleanup() {
      setTransport(null)
      if (originalWindow === undefined) delete globalThis.window
      else globalThis.window = originalWindow
      globalThis.fetch = originalFetch
    },
  }
}

test('fetch proxy routes absolute URLs through http.fetch and builds a Response', async () => {
  const { installFetchProxy, uninstallFetchProxy, isFetchProxyInstalled } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    assert.equal(installFetchProxy(), true)
    assert.equal(isFetchProxyInstalled(), true)
    assert.equal(typeof globalThis.window.fetch, 'function')
    assert.equal(typeof globalThis.window.__ZYGOTE_ORIGINAL_FETCH__, 'function')
    assert.notEqual(globalThis.window.fetch, globalThis.window.__ZYGOTE_ORIGINAL_FETCH__)
    let seen = null
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      seen = req.params
      env.mock.host.respond(req.id, {
        ok: true,
        status: 200,
        statusText: 'OK',
        url: req.params.url,
        headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': 'a=b' },
        body: '{"x":1,"name":"中文"}',
        bodyEncoding: 'utf8',
      })
    })
    const res = await globalThis.window.fetch('https://music.example.com/api/search?q=1', {
      method: 'POST',
      headers: { 'X-Test': 'yes', 'content-type': 'application/json' },
      body: JSON.stringify({ a: 1 }),
    })
    // UWP/EdgeHTML: HTTPS calls try the plain-HTTP equivalent first (no redirects).
    assert.equal(seen.url, 'http://music.example.com/api/search?q=1')
    assert.equal(seen.followRedirects, false)
    assert.equal(seen.method, 'POST')
    assert.equal(seen.responseType, 'auto')
    assert.equal(seen.headers['x-test'], 'yes')
    assert.equal(seen.headers['content-type'], 'application/json')
    assert.equal(seen.body, '{"a":1}')
    assert.equal(seen.bodyEncoding, 'utf8')
    assert.equal(typeof seen.requestId, 'string')
    assert.equal(res.ok, true)
    assert.equal(res.status, 200)
    assert.equal(res.statusText, 'OK')
    assert.equal(res.url, 'https://music.example.com/api/search?q=1')
    assert.equal(res.headers.get('Content-Type'), 'application/json; charset=utf-8')
    assert.equal(res.headers.get('missing'), null)
    assert.equal(res.headers.has('set-cookie'), true)
    assert.equal(res.headers.map['set-cookie'], 'a=b')
    // whatwg-fetch-style .map object for src/utils/request.js
    assert.equal(typeof res.headers.map, 'object')
    const mapKeys = []
    res.headers.forEach((value, key) => mapKeys.push(key + '=' + value))
    assert.deepEqual(mapKeys.sort(), ['content-type=application/json; charset=utf-8', 'set-cookie=a=b'])
    assert.deepEqual(await res.json(), { x: 1, name: '中文' })
    assert.equal(await res.text(), '{"x":1,"name":"中文"}')
    const bytes = new Uint8Array(await res.arrayBuffer())
    assert.equal(Buffer.from(bytes).toString('utf8'), '{"x":1,"name":"中文"}')
    const blob = await res.blob()
    assert.equal(blob.size, bytes.length)
    assert.equal(res.clone().status, 200)

    // Base64 response -> binary round-trip.
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.mock.host.respond(req.id, {
        ok: true, status: 200, statusText: 'OK', url: req.params.url, headers: { 'content-type': 'audio/mpeg' },
        body: bytesToBase64(new Uint8Array([0, 1, 2, 250, 255])), bodyEncoding: 'base64',
      })
    })
    const bin = await globalThis.window.fetch('https://cdn.example.com/a.mp3')
    assert.deepEqual(Array.from(new Uint8Array(await bin.arrayBuffer())), [0, 1, 2, 250, 255])
    assert.deepEqual(Array.from(base64ToBytes(bytesToBase64(new Uint8Array([0, 1, 2, 250, 255])))), [0, 1, 2, 250, 255])

    // Relative URLs fall through to the original fetch.
    assert.equal(await globalThis.window.fetch('./assets/logo.png'), 'original-fetch')
    assert.equal(env.mock.host.sent.filter((s) => JSON.parse(s).method === 'http.fetch').length, 2)

    uninstallFetchProxy()
    assert.equal(isFetchProxyInstalled(), false)
    assert.equal(await globalThis.window.fetch('https://x.test/'), 'original-fetch')
  } finally {
    env.cleanup()
  }
})

test('fetch proxy rejects network failures and aborts as fetch does', async () => {
  const { installFetchProxy, uninstallFetchProxy } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    installFetchProxy()
    env.mock.host.onRequest((req) => {
      if (req.method === 'http.fetch') env.mock.host.respond(req.id, { ok: false, status: 0, statusText: '', url: req.params.url, headers: {}, body: 'Network error', bodyEncoding: 'utf8' })
      else if (req.method === 'http.abort') env.mock.host.respond(req.id, true)
    })
    await assert.rejects(globalThis.window.fetch('https://down.example.com/'), (err) => err instanceof TypeError && err.message === 'Network request failed')

    // AbortController: abort while pending -> http.abort is sent, fetch rejects with AbortError('Aborted').
    let fetchRequest = null
    env.mock.host.onRequest((req) => {
      if (req.method === 'http.fetch') fetchRequest = req
      else if (req.method === 'http.abort') env.mock.host.respond(req.id, true)
    })
    const controller = new AbortController()
    const pending = globalThis.window.fetch('https://slow.example.com/', { signal: controller.signal })
    assert.ok(fetchRequest)
    controller.abort()
    await assert.rejects(pending, (err) => err && err.name === 'AbortError' && err.message === 'Aborted')
    await new Promise((resolve) => setTimeout(resolve, 10))
    const methods = env.mock.host.sent.map((s) => JSON.parse(s).method)
    assert.ok(methods.includes('http.abort'), 'http.abort was sent: ' + methods.join(','))
    // Aborting a native-side abort result also surfaces as AbortError.
    env.mock.host.onRequest((req) => {
      if (req.method === 'http.fetch') env.mock.host.respond(req.id, { ok: false, status: 0, statusText: '', url: req.params.url, headers: {}, body: 'The request was aborted', bodyEncoding: 'utf8' })
    })
    await assert.rejects(globalThis.window.fetch('https://slow2.example.com/'), (err) => err.name === 'AbortError')
    // Already-aborted signal never hits the transport.
    const before = env.mock.host.sent.length
    const c2 = new AbortController()
    c2.abort()
    await assert.rejects(globalThis.window.fetch('https://never.example.com/', { signal: c2.signal }), (err) => err.name === 'AbortError')
    assert.equal(env.mock.host.sent.length, before)
  } finally {
    env.cleanup()
  }
})

test('fetch proxy serialises URLSearchParams and FormData bodies', async () => {
  const { installFetchProxy } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    installFetchProxy()
    const requests = []
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      env.mock.host.respond(req.id, { ok: true, status: 200, statusText: 'OK', url: req.params.url, headers: {}, body: 'ok', bodyEncoding: 'utf8' })
    })
    await globalThis.window.fetch('https://x.test/form', { method: 'POST', body: new URLSearchParams({ a: '1', b: 'x y' }) })
    assert.equal(requests[0].body, 'a=1&b=x+y')
    assert.equal(requests[0].bodyEncoding, 'utf8')
    assert.equal(requests[0].headers['content-type'], 'application/x-www-form-urlencoded;charset=UTF-8')

    const form = new FormData()
    form.append('key', 'value')
    form.append('cn', '中文')
    // The app sets `Content-Type: multipart/form-data` without a boundary; the
    // proxy must replace it with the generated boundary.
    await globalThis.window.fetch('https://x.test/upload', { method: 'POST', headers: { 'Content-Type': 'multipart/form-data' }, body: form })
    const req = requests[1]
    assert.equal(req.bodyEncoding, 'base64')
    assert.match(req.headers['content-type'], /^multipart\/form-data; boundary=----ZygoteBoundary/)
    const decoded = Buffer.from(base64ToBytes(req.body)).toString('utf8')
    assert.ok(decoded.includes('name="key"'))
    assert.ok(decoded.includes('value'))
    assert.ok(decoded.includes('name="cn"'))
    assert.ok(decoded.includes('中文'))
    assert.ok(decoded.includes('--' + req.headers['content-type'].split('boundary=')[1] + '--'))
  } finally {
    env.cleanup()
  }
})
