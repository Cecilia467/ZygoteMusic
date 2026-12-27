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
    // audit S-02: a POST with a body/credentials must go straight to HTTPS and
    // is never downgraded to plain HTTP.
    assert.equal(seen.url, 'https://music.example.com/api/search?q=1')
    assert.equal(seen.followRedirects, true)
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

// ---------------------------------------------------------------------------
// HTTPS transport policy (audit S-02 / S-07 / S-29 / S-15 / S-04)
// ---------------------------------------------------------------------------

const httpsPolicy = (await import('../bridge/fetch-proxy.ts')).__testing

test('HTTPS policy: only safe credential-free GET/HEAD may probe plain HTTP', () => {
  const safeHeaders = {
    accept: 'application/json',
    'user-agent': 'Mozilla/5.0',
    referer: 'https://leaderboard.example.com/',
    channel: '0146921',
    lx: 'signature-of-url-only',
  }
  // Leaderboard / source GETs keep using HTTP-first.
  assert.equal(httpsPolicy.canUseHttpFirst('https://leaderboard.example.com/boards?platform=h5&format=json', 'GET', safeHeaders), true)
  assert.equal(httpsPolicy.canUseHttpFirst('https://c.y.qq.com/v8/fcg-bin/fcg_myqq_toplist.fcg?g_tk=1928093487&inCharset=utf-8&outCharset=utf-8&notice=0&format=json&uin=0&needNewCode=1&platform=h5', 'GET', safeHeaders), true)
  assert.equal(httpsPolicy.canUseHttpFirst('https://music.example.com/api/search?q=1', 'GET', {}), true)
  assert.equal(httpsPolicy.canUseHttpFirst('https://cover.example.com/a.jpg', 'HEAD', {}), true)
  // Non-idempotent methods never downgrade.
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    assert.equal(httpsPolicy.canUseHttpFirst('https://api.example.com/x', method, {}), false, method + ' must go straight to HTTPS')
  }
  // Credential-like headers never downgrade (case-insensitive).
  for (const name of [
    'Authorization', 'authorization', 'Proxy-Authorization', 'Cookie', 'Set-Cookie',
    'X-Api-Key', 'x-api-key', 'Api-Key', 'X-Auth-Token', 'X-Access-Token', 'X-Token',
    'X-Session-Token', 'X-CSRF-Token', 'X-XSRF-Token', 'X-Signature', 'X-Sign',
    'X-Client-Secret', 'X-Amz-Security-Token', 'X-Credential', 'X-Cookie',
  ]) {
    assert.equal(httpsPolicy.isSensitiveHeaderName(name), true, name + ' must be treated as sensitive')
    assert.equal(httpsPolicy.canUseHttpFirst('https://api.example.com/x', 'GET', { [name]: 'secret' }), false, name + ' must force HTTPS')
  }
  for (const name of ['accept', 'user-agent', 'referer', 'channel', 'lx', 'x-requested-with', 'if-none-match', 'range', 'content-type']) {
    assert.equal(httpsPolicy.isSensitiveHeaderName(name), false, name + ' is an ordinary header')
  }
  // Credentials in the URL never downgrade: userinfo or secret query params.
  for (const url of [
    'https://user:pass@api.example.com/private',
    'https://user@api.example.com/private',
    'https://api.example.com/me?access_token=abc',
    'https://api.example.com/me?token=abc',
    'https://api.example.com/me?api_key=abc',
    'https://api.example.com/me?key=abc',
    'https://api.example.com/me?sign=deadbeef',
    'https://api.example.com/me?signature=deadbeef',
    'https://api.example.com/me?ck=abc',
    'https://api.example.com/me?sessionid=abc',
    'https://api.example.com/me?x-token=abc',
    'https://api.example.com/me?q=1&client_secret=abc',
  ]) {
    assert.equal(httpsPolicy.urlHasCredentials(url), true, url + ' carries credentials')
    assert.equal(httpsPolicy.canUseHttpFirst(url, 'GET', {}), false, url + ' must force HTTPS')
  }
  for (const url of [
    'https://leaderboard.example.com/boards?platform=h5&format=json',
    'https://c.y.qq.com/v8/fcg-bin/fcg_myqq_toplist.fcg?g_tk=1928093487&inCharset=utf-8&format=json&uin=0',
    'https://api.example.com/search?q=1&page=2#token=not-in-query',
  ]) {
    assert.equal(httpsPolicy.urlHasCredentials(url), false, url + ' is a public URL')
    assert.equal(httpsPolicy.canUseHttpFirst(url, 'GET', {}), true, url + ' may use HTTP-first')
  }
  // Plain http URLs are not "http-first" candidates (they are already http).
  assert.equal(httpsPolicy.canUseHttpFirst('http://music.example.com/x', 'GET', {}), false)
})

test('fetch proxy: safe GET/HEAD probes HTTP first; sensitive requests go straight to HTTPS', async () => {
  const { installFetchProxy, uninstallFetchProxy } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    installFetchProxy()
    const requests = []
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      env.mock.host.respond(req.id, {
        ok: true, status: 200, statusText: 'OK', url: req.params.url,
        headers: { 'content-type': 'application/json' }, body: '{"ok":true}', bodyEncoding: 'utf8',
      })
    })

    // Leaderboard-style GET: HTTP-first, no redirect following, original https URL exposed.
    const boardRes = await globalThis.window.fetch('https://leaderboard.example.com/boards?platform=h5&format=json', {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0', Referer: 'https://leaderboard.example.com/' },
    })
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'http://leaderboard.example.com/boards?platform=h5&format=json')
    assert.equal(requests[0].method, 'GET')
    assert.equal(requests[0].followRedirects, false)
    assert.equal(boardRes.url, 'https://leaderboard.example.com/boards?platform=h5&format=json')
    assert.equal(boardRes.ok, true)

    // HEAD probe for URL checks.
    await globalThis.window.fetch('https://img.example.com/ping', { method: 'HEAD' })
    assert.equal(requests.length, 2)
    assert.equal(requests[1].url, 'http://img.example.com/ping')
    assert.equal(requests[1].method, 'HEAD')
    assert.equal(requests[1].followRedirects, false)

    // Everything sensitive must be sent to the original https URL only.
    const sensitive = [
      ['POST', 'https://api.example.com/login', { Authorization: 'Bearer top-secret', 'content-type': 'application/json' }, JSON.stringify({ token: 't' })],
      ['PUT', 'https://api.example.com/profile', { 'X-Api-Key': 'k' }, '{"a":1}'],
      ['PATCH', 'https://api.example.com/profile', {}, '{"a":1}'],
      ['DELETE', 'https://api.example.com/item/1', {}, undefined],
      ['GET', 'https://api.example.com/me', { Authorization: 'Bearer top-secret' }, undefined],
      ['GET', 'https://api.example.com/me', { Cookie: 'sid=abc' }, undefined],
      ['GET', 'https://api.example.com/me', { 'X-Api-Key': 'k' }, undefined],
      ['GET', 'https://api.example.com/me', { 'X-Token': 't' }, undefined],
      ['GET', 'https://api.example.com/me', { 'Proxy-Authorization': 'Basic eA==' }, undefined],
      ['GET', 'https://user:pass@api.example.com/private', {}, undefined],
      ['GET', 'https://api.example.com/me?access_token=abc', {}, undefined],
      ['GET', 'https://api.example.com/file?sign=deadbeef', {}, undefined],
      ['GET', 'https://api.example.com/me?ck=abc', {}, undefined],
    ]
    for (const [method, url, headers, body] of sensitive) {
      const before = requests.length
      const res = await globalThis.window.fetch(url, { method, headers, body })
      assert.equal(requests.length, before + 1, method + ' ' + url + ' must make exactly one request')
      const sent = requests[requests.length - 1]
      assert.equal(sent.url, url, method + ' ' + url + ' must not be downgraded')
      assert.equal(sent.followRedirects, true)
      assert.equal(sent.method, method)
      assert.equal(res.url, url)
      if (body !== undefined) assert.equal(sent.body, body)
    }
    // Auth header and body reached the https request intact.
    const login = requests.find((r) => r.url === 'https://api.example.com/login')
    assert.equal(login.headers.authorization, 'Bearer top-secret')
    assert.equal(login.body, '{"token":"t"}')
    assert.equal(login.headers['content-type'], 'application/json')
    uninstallFetchProxy()
  } finally {
    env.cleanup()
  }
})

test('fetch proxy: unreachable plain HTTP falls back to TLS with the remaining timeout budget', async () => {
  const { installFetchProxy } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    installFetchProxy()
    const requests = []
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      if (/^http:\/\//i.test(req.params.url)) {
        // Simulate a host that refuses plain HTTP after a little latency.
        setTimeout(() => {
          env.mock.host.respond(req.id, { ok: false, status: 0, statusText: '', url: req.params.url, headers: {}, body: 'Network request failed: connection refused', bodyEncoding: 'utf8' })
        }, 40)
        return
      }
      env.mock.host.respond(req.id, { ok: true, status: 200, statusText: 'OK', url: req.params.url, headers: { 'content-type': 'text/plain' }, body: 'tls-ok', bodyEncoding: 'utf8' })
    })
    const res = await globalThis.window.fetch('https://tls-only.example.com/data', { timeoutMs: 12000 })
    assert.equal(await res.text(), 'tls-ok')
    assert.equal(requests.length, 2)
    assert.equal(requests[0].url, 'http://tls-only.example.com/data')
    assert.equal(requests[0].followRedirects, false)
    assert.equal(requests[0].timeoutMs, 12000)
    assert.equal(requests[1].url, 'https://tls-only.example.com/data')
    assert.equal(requests[1].followRedirects, true)
    assert.notEqual(requests[1].requestId, requests[0].requestId)
    // Shared budget: 12000 + 2500 guard - 2500 guard - elapsed < 12000.
    assert.ok(requests[1].timeoutMs < 12000, 'TLS retry must share the remaining budget, got ' + requests[1].timeoutMs)
    assert.ok(requests[1].timeoutMs > 10000, 'TLS retry should still get most of the budget, got ' + requests[1].timeoutMs)
  } finally {
    env.cleanup()
  }
})

test('fetch proxy: a native timeout is not retried over TLS (audit S-29)', async () => {
  const { installFetchProxy } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    installFetchProxy()
    const requests = []
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      env.mock.host.respond(req.id, { ok: false, status: 0, statusText: '', url: req.params.url, headers: {}, body: 'Request timed out after 15000 ms', bodyEncoding: 'utf8' })
    })
    await assert.rejects(globalThis.window.fetch('https://slow.example.com/', { timeoutMs: 15000 }), (err) => {
      assert.ok(err instanceof TypeError)
      assert.match(err.message, /timed out/i)
      assert.equal(err.code, 'TIMEOUT')
      return true
    })
    assert.equal(requests.length, 1, 'timeout must not trigger a TLS retry')
    assert.equal(requests[0].url, 'http://slow.example.com/')
    assert.equal(requests[0].followRedirects, false)
    // The timeout must not be reported as AbortError.
    await assert.rejects(globalThis.window.fetch('https://slow.example.com/'), (err) => err.name !== 'AbortError')
    assert.equal(requests.length, 2)
  } finally {
    env.cleanup()
  }
})

test('fetch proxy: 3xx/4xx/5xx from the HTTP probe gets one bounded TLS attempt (audit S-07)', async () => {
  const { installFetchProxy } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    installFetchProxy()
    const requests = []
    let tlsReply = () => ({ ok: true, status: 200, statusText: 'OK', url: 'https://https-only.example.com/search?q=1', headers: { 'content-type': 'text/plain' }, body: 'tls-body', bodyEncoding: 'utf8' })
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      if (/^http:\/\//i.test(req.params.url)) {
        env.mock.host.respond(req.id, {
          ok: false, status: 301, statusText: 'Moved Permanently', url: req.params.url,
          headers: { location: 'https://https-only.example.com/search?q=1', 'content-type': 'text/html' }, body: '<a href="https://https-only.example.com/search?q=1">Moved</a>', bodyEncoding: 'utf8',
        })
        return
      }
      env.mock.host.respond(req.id, tlsReply())
    })
    // (a) 301 → https: TLS attempt succeeds and is used.
    const res = await globalThis.window.fetch('https://https-only.example.com/search?q=1', { timeoutMs: 15000 })
    assert.equal(res.status, 200)
    assert.equal(await res.text(), 'tls-body')
    assert.equal(res.url, 'https://https-only.example.com/search?q=1')
    assert.equal(requests.length, 2)
    assert.equal(requests[0].url, 'http://https-only.example.com/search?q=1')
    assert.equal(requests[0].followRedirects, false)
    assert.equal(requests[1].url, 'https://https-only.example.com/search?q=1')
    assert.equal(requests[1].followRedirects, true)
    assert.ok(requests[1].timeoutMs <= httpsPolicy.TLS_FALLBACK_TIMEOUT_MS, 'TLS redirect fallback must be short, got ' + requests[1].timeoutMs)
    assert.ok(requests[1].timeoutMs > 0)

    // (b) 403 from HTTP, TLS stalls → the HTTP answer is returned (bounded, no throw, no hang).
    requests.length = 0
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      if (/^http:\/\//i.test(req.params.url)) {
        env.mock.host.respond(req.id, { ok: false, status: 403, statusText: 'Forbidden', url: req.params.url, headers: { 'content-type': 'text/html' }, body: 'https required', bodyEncoding: 'utf8' })
      } else {
        env.mock.host.respond(req.id, { ok: false, status: 0, statusText: '', url: req.params.url, headers: {}, body: 'Request timed out after 2000 ms', bodyEncoding: 'utf8' })
      }
    })
    const forbidden = await globalThis.window.fetch('https://https-only.example.com/private', { timeoutMs: 15000 })
    assert.equal(forbidden.ok, false)
    assert.equal(forbidden.status, 403)
    assert.equal(await forbidden.text(), 'https required')
    assert.equal(forbidden.url, 'https://https-only.example.com/private')
    assert.equal(requests.length, 2)
    assert.equal(requests[1].url, 'https://https-only.example.com/private')
    assert.ok(requests[1].timeoutMs <= httpsPolicy.TLS_FALLBACK_TIMEOUT_MS)

    // (c) 404 from HTTP, TLS unreachable (network error) → the HTTP 404 is returned.
    requests.length = 0
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      if (/^http:\/\//i.test(req.params.url)) {
        env.mock.host.respond(req.id, { ok: false, status: 404, statusText: 'Not Found', url: req.params.url, headers: { 'content-type': 'text/plain' }, body: 'missing', bodyEncoding: 'utf8' })
      } else {
        env.mock.host.respond(req.id, { ok: false, status: 0, statusText: '', url: req.params.url, headers: {}, body: 'Network request failed: connection refused', bodyEncoding: 'utf8' })
      }
    })
    const missing = await globalThis.window.fetch('https://https-only.example.com/missing', { timeoutMs: 15000 })
    assert.equal(missing.ok, false)
    assert.equal(missing.status, 404)
    assert.equal(await missing.text(), 'missing')
    assert.equal(requests.length, 2)

    // (d) A 5xx from HTTP also gets the bounded TLS attempt; a TLS 500 is authoritative.
    requests.length = 0
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      if (/^http:\/\//i.test(req.params.url)) {
        env.mock.host.respond(req.id, { ok: false, status: 502, statusText: 'Bad Gateway', url: req.params.url, headers: {}, body: 'http 502', bodyEncoding: 'utf8' })
      } else {
        env.mock.host.respond(req.id, { ok: false, status: 500, statusText: 'Internal Server Error', url: req.params.url, headers: { 'content-type': 'text/plain' }, body: 'tls 500', bodyEncoding: 'utf8' })
      }
    })
    const failed = await globalThis.window.fetch('https://https-only.example.com/boom', { timeoutMs: 15000 })
    assert.equal(failed.status, 500)
    assert.equal(await failed.text(), 'tls 500')
    assert.equal(requests.length, 2)

    // (e) 2xx from HTTP is final: no TLS attempt.
    requests.length = 0
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      env.mock.host.respond(req.id, { ok: true, status: 200, statusText: 'OK', url: req.params.url, headers: {}, body: 'plain-ok', bodyEncoding: 'utf8' })
    })
    const plain = await globalThis.window.fetch('https://dual-stack.example.com/ok', { timeoutMs: 15000 })
    assert.equal(plain.status, 200)
    assert.equal(await plain.text(), 'plain-ok')
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'http://dual-stack.example.com/ok')

    // (f) POST is never probed over HTTP, so a 404 comes straight from HTTPS.
    requests.length = 0
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      env.mock.host.respond(req.id, { ok: false, status: 404, statusText: 'Not Found', url: req.params.url, headers: {}, body: 'nope', bodyEncoding: 'utf8' })
    })
    const post = await globalThis.window.fetch('https://api.example.com/missing', { method: 'POST', headers: { Authorization: 'Bearer x' }, body: '{}' })
    assert.equal(post.status, 404)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'https://api.example.com/missing')
  } finally {
    env.cleanup()
  }
})

test('fetch proxy strips a leading UTF-8 BOM from text/JSON responses (audit S-15)', async () => {
  const { installFetchProxy } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    installFetchProxy()
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      if (req.params.url.includes('base64')) {
        env.mock.host.respond(req.id, {
          ok: true, status: 200, statusText: 'OK', url: req.params.url, headers: { 'content-type': 'application/json' },
          body: Buffer.from('\uFEFF{"base64":true}', 'utf8').toString('base64'), bodyEncoding: 'base64',
        })
        return
      }
      env.mock.host.respond(req.id, {
        ok: true, status: 200, statusText: 'OK', url: req.params.url, headers: { 'content-type': 'application/json; charset=utf-8' },
        body: '\uFEFF{"ok":true,"name":"中文"}', bodyEncoding: 'utf8',
      })
    })
    const res = await globalThis.window.fetch('https://bom.example.com/api')
    assert.equal(await res.text(), '{"ok":true,"name":"中文"}')
    assert.deepEqual(await res.json(), { ok: true, name: '中文' })
    // Raw bytes still contain the BOM (only text decoding strips it).
    const raw = new Uint8Array(await res.clone().arrayBuffer())
    assert.deepEqual(Array.from(raw.slice(0, 3)), [0xef, 0xbb, 0xbf])

    const b64 = await globalThis.window.fetch('https://bom.example.com/base64')
    assert.deepEqual(await b64.json(), { base64: true })
    // JSON without a BOM is untouched.
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.mock.host.respond(req.id, { ok: true, status: 200, statusText: 'OK', url: req.params.url, headers: {}, body: '{"plain":1}', bodyEncoding: 'utf8' })
    })
    assert.deepEqual(await (await globalThis.window.fetch('https://bom.example.com/plain')).json(), { plain: 1 })
  } finally {
    env.cleanup()
  }
})

test('fetchBytesHttpFirst: image loader helper uses HTTP-first for safe GETs and TLS for sensitive ones (audit S-04)', async () => {
  const { fetchBytesHttpFirst } = await import('../bridge/fetch-proxy.ts')
  const env = setupFetchProxy()
  try {
    const requests = []
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      requests.push(req.params)
      env.mock.host.respond(req.id, {
        ok: true, status: 200, statusText: 'OK', url: req.params.url, headers: { 'content-type': 'image/jpeg' },
        body: bytesToBase64(new Uint8Array([1, 2, 3, 255])), bodyEncoding: 'base64',
      })
    })
    const cover = await fetchBytesHttpFirst('https://cover.example.com/a.jpg', { headers: { 'User-Agent': 'Mozilla/5.0' }, timeoutMs: 12000 })
    assert.equal(cover.ok, true)
    assert.equal(cover.status, 200)
    assert.equal(cover.contentType, 'image/jpeg')
    assert.equal(cover.url, 'https://cover.example.com/a.jpg')
    assert.deepEqual(Array.from(cover.bytes), [1, 2, 3, 255])
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'http://cover.example.com/a.jpg')
    assert.equal(requests[0].method, 'GET')
    assert.equal(requests[0].followRedirects, false)
    assert.equal(requests[0].timeoutMs, 12000)
    assert.equal(requests[0].headers['user-agent'], 'Mozilla/5.0')

    // Sensitive header → TLS directly.
    await fetchBytesHttpFirst('https://private.example.com/a.jpg', { headers: { Authorization: 'Bearer x' }, timeoutMs: 12000 })
    assert.equal(requests.length, 2)
    assert.equal(requests[1].url, 'https://private.example.com/a.jpg')
    assert.equal(requests[1].followRedirects, true)
  } finally {
    env.cleanup()
  }
})
