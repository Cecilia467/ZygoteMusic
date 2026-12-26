// End-to-end protocol tests for the LX user-script runtime. Every test runs
// the REAL vendored preload (with the EdgeHTML-15 compat transform) inside the
// REAL assembled sandbox, hosted in a worker_threads isolate that mimics a
// Web Worker's postMessage/addEventListener surface. The parent side is the
// real controller.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { assembleSandboxSource } from '../runtime/user-api/assemble.mjs'
import { createUserApiRuntime, INIT_FAILED_DATA } from '../runtime/user-api/controller.mjs'
import { createNodeWorkerAdapter, createEventLog, sleep } from './user-api-test-helpers.mjs'

const sandboxSource = assembleSandboxSource()

function createHarness(t, extra = {}) {
  const log = createEventLog()
  const runtime = createUserApiRuntime({
    emit: (payload) => log.emit(payload),
    workerSource: sandboxSource,
    transport: 'worker',
    createWorker: createNodeWorkerAdapter,
    ...extra,
  })
  t.after(() => {
    runtime.destroy()
  })
  return { log, runtime }
}

const INFO = {
  id: 'sample-source',
  name: 'Sample Source',
  description: 'LX runtime test source',
  version: '1.2.3',
  author: 'tester',
  homepage: 'https://example.com/source',
  script: '',
}

function load(runtime, script, overrides = {}) {
  runtime.loadScript({ ...INFO, script, ...overrides })
}

const ALL_SOURCES = `{
  kw: { name: 'kw', type: 'music', actions: ['musicUrl', 'lyric', 'pic'], qualitys: ['128k', '320k', 'flac', 'flac24bit'] },
  kg: { name: 'kg', type: 'video', actions: ['musicUrl'], qualitys: ['128k'] },
  tx: { name: 'tx', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac', 'flac24bit'] },
  wy: { name: 'wy', type: 'music', actions: ['musicUrl', 'lyric'], qualitys: ['128k'] },
  mg: { name: 'mg', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
  xm: { name: 'xm', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
  local: { name: 'local', type: 'music', actions: ['musicUrl', 'lyric', 'pic'], qualitys: [] },
}`

const ONE_SOURCE = `{ kw: { name: 'kw', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } }`

test('init handshake: preload metadata, frozen lx, filtered sources, log capture', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const lx = globalThis.lx
console.log('META ' + JSON.stringify({
  version: lx.version,
  env: lx.env,
  scriptInfo: {
    name: lx.currentScriptInfo.name,
    description: lx.currentScriptInfo.description,
    version: lx.currentScriptInfo.version,
    author: lx.currentScriptInfo.author,
    homepage: lx.currentScriptInfo.homepage,
    rawLen: lx.currentScriptInfo.rawScript.length,
  },
  frozen: Object.isFrozen(lx),
  utilsKeys: Object.keys(lx.utils).sort(),
  cryptoKeys: Object.keys(lx.utils.crypto).sort(),
  bufferKeys: Object.keys(lx.utils.buffer).sort(),
  eventNames: lx.EVENT_NAMES,
  zlibType: typeof lx.utils.zlib,
  globalThisIsSelf: globalThis === self,
  lxOnGlobalThis: globalThis.lx === lx,
  lxOnSelf: self.lx === lx,
  lxKeys: Object.keys(lx).sort(),
}))
lx.send(lx.EVENT_NAMES.inited, { status: true, openDevTools: false, sources: ${ALL_SOURCES} })
`
  load(runtime, script)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })

  const initEvents = log.actions('init')
  assert.equal(initEvents.length, 1)
  const initEvent = initEvents[0]
  // Exact Android JsHandler.sendActionEvent shape: only { action, data } and data is a JSON string.
  assert.deepEqual(Object.keys(initEvent).sort(), ['action', 'data'])
  assert.equal(initEvent.action, 'init')
  assert.equal(typeof initEvent.data, 'string')
  const initData = JSON.parse(initEvent.data)
  assert.equal(initData.status, true)
  assert.deepEqual(initData.info, {
    sources: {
      kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac', 'flac24bit'] },
      tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac', 'flac24bit'] },
      wy: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
      mg: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
      local: { type: 'music', actions: ['musicUrl', 'lyric', 'pic'], qualitys: [] },
    },
  })

  // Logs: preload's own "Preload finished." then our META line; both are Android log payloads.
  const logs = log.logs()
  assert.equal(logs[0].action, 'log')
  assert.equal(logs[0].type, 'log')
  assert.equal(logs[0].log, 'Preload finished.')
  assert.deepEqual(Object.keys(logs[0]).sort(), ['action', 'log', 'type'])
  const metaEvent = logs.find((e) => e.log.startsWith('META '))
  assert.ok(metaEvent, 'META log missing')
  const meta = JSON.parse(metaEvent.log.slice(5))
  assert.equal(meta.version, '2.0.0')
  assert.equal(meta.env, 'mobile')
  assert.deepEqual(meta.scriptInfo, {
    name: INFO.name,
    description: INFO.description,
    version: INFO.version,
    author: INFO.author,
    homepage: INFO.homepage,
    rawLen: script.length,
  })
  assert.equal(meta.frozen, true)
  assert.deepEqual(meta.utilsKeys, ['buffer', 'crypto'])
  assert.deepEqual(meta.cryptoKeys, ['aesEncrypt', 'md5', 'randomBytes', 'rsaEncrypt'])
  assert.deepEqual(meta.bufferKeys, ['bufToString', 'from'])
  assert.deepEqual(meta.eventNames, { request: 'request', inited: 'inited', updateAlert: 'updateAlert' })
  assert.equal(meta.zlibType, 'undefined') // Android preload has zlib commented out: parity
  assert.equal(meta.globalThisIsSelf, true)
  assert.equal(meta.lxOnGlobalThis, true)
  assert.equal(meta.lxOnSelf, true)
  assert.deepEqual(meta.lxKeys, ['EVENT_NAMES', 'currentScriptInfo', 'env', 'on', 'request', 'send', 'utils', 'version'])
  assert.equal(log.logs().filter((e) => e.type === 'error').length, 0)
})

test('musicUrl flow: request event -> lx.request -> app response -> script resolves URL', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const { EVENT_NAMES, request, on, send } = globalThis.lx
on(EVENT_NAMES.request, function (data) {
  console.log('HANDLER ' + JSON.stringify({
    thisIsLx: this === globalThis.lx,
    source: data.source,
    action: data.action,
    type: data.info.type,
    song: data.info.musicInfo.name,
  }))
  return new Promise((resolve, reject) => {
    const cancel = request('https://api.example.com/url?id=1', {
      method: 'get',
      headers: { 'X-Test': '1' },
      timeout: 5000,
    }, (err, resp, body) => {
      if (err) return reject(err)
      console.log('CALLBACK ' + JSON.stringify({
        statusCode: resp.statusCode,
        statusMessage: resp.statusMessage,
        contentType: resp.headers['content-type'],
        bodyType: typeof body,
        bodyUrl: body && body.url,
      }))
      resolve(body.url)
    })
    if (typeof cancel !== 'function') throw new Error('lx.request did not return a cancel function')
  })
})
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
`
  load(runtime, script)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })

  runtime.sendAction('request', JSON.stringify({
    requestKey: 'request__app_1',
    data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: { name: 'Song A', singer: 'Singer B', songmid: 'abc' } } },
  }))
  await log.waitFor(() => log.actions('request').length >= 1, { label: 'script lx.request action' })
  const reqEvent = log.actions('request')[0]
  assert.deepEqual(Object.keys(reqEvent).sort(), ['action', 'data'])
  assert.equal(typeof reqEvent.data, 'string')
  const req = JSON.parse(reqEvent.data)
  assert.equal(typeof req.requestKey, 'string')
  assert.ok(req.requestKey.length > 0)
  assert.notEqual(req.requestKey, 'request__app_1')
  assert.equal(req.url, 'https://api.example.com/url?id=1')
  // Exact options forwarded by the preload: method/headers/timeout + binary:false; undefined body/form/formData omitted by JSON.stringify.
  assert.deepEqual(req.options, { method: 'get', headers: { 'X-Test': '1' }, binary: false, timeout: 5000 })

  runtime.sendAction('response', JSON.stringify({
    requestKey: req.requestKey,
    error: null,
    response: {
      statusCode: 200,
      statusMessage: 'OK',
      headers: { 'content-type': 'application/json' },
      body: { code: 0, url: 'https://cdn.example.com/song.mp3' },
    },
  }))
  await log.waitFor(() => log.actions('response').length >= 1, { label: 'script response action' })
  const respEvent = log.actions('response')[0]
  assert.equal(typeof respEvent.data, 'string')
  const resp = JSON.parse(respEvent.data)
  assert.deepEqual(resp, {
    requestKey: 'request__app_1',
    status: true,
    result: { source: 'kw', action: 'musicUrl', data: { type: '128k', url: 'https://cdn.example.com/song.mp3' } },
  })

  const texts = log.logs().map((e) => e.log)
  const handler = JSON.parse(texts.find((s) => s.startsWith('HANDLER ')).slice(8))
  assert.deepEqual(handler, { thisIsLx: true, source: 'kw', action: 'musicUrl', type: '128k', song: 'Song A' })
  const callback = JSON.parse(texts.find((s) => s.startsWith('CALLBACK ')).slice(9))
  assert.deepEqual(callback, { statusCode: 200, statusMessage: 'OK', contentType: 'application/json', bodyType: 'object', bodyUrl: 'https://cdn.example.com/song.mp3' })
  assert.equal(log.logs().filter((e) => e.type === 'error').length, 0)
})

test('app error response is surfaced to the script as an Error and as status:false', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const { EVENT_NAMES, request, on, send } = globalThis.lx
on(EVENT_NAMES.request, () => new Promise((resolve, reject) => {
  request('https://api.example.com/fail', { method: 'post', body: { a: 1 }, timeout: 1000 }, (err, resp, body) => {
    if (err) {
      console.log('GOTERR ' + err.message + ' ' + (err instanceof Error))
      reject(err)
      return
    }
    resolve('https://cdn.example.com/unexpected.mp3')
  })
}))
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
`
  load(runtime, script)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  runtime.sendAction('request', JSON.stringify({ requestKey: 'request__err', data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: { name: 'X' } } } }))
  await log.waitFor(() => log.actions('request').length >= 1, { label: 'lx.request action' })
  const req = JSON.parse(log.actions('request')[0].data)
  assert.deepEqual(req.options, { method: 'post', body: { a: 1 }, binary: false, timeout: 1000 })

  runtime.sendAction('response', JSON.stringify({ requestKey: req.requestKey, error: 'network down', response: null }))
  await log.waitFor(() => log.actions('response').length >= 1, { label: 'response action' })
  const resp = JSON.parse(log.actions('response')[0].data)
  assert.deepEqual(resp, { requestKey: 'request__err', status: false, errorMessage: 'network down' })
  assert.ok(log.logs().some((e) => e.log === 'GOTERR network down true'))
  assert.equal(log.actions('init').length, 1)
})

test('handler errors (throw, invalid URL) become status:false responses and the runtime recovers', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const { EVENT_NAMES, request, on, send } = globalThis.lx
let calls = 0
on(EVENT_NAMES.request, async ({ info }) => {
  calls++
  console.log('CALL ' + calls + ' ' + info.musicInfo.name)
  if (info.musicInfo.name === 'Throw') throw new Error('boom from handler')
  if (info.musicInfo.name === 'BadUrl') return 'ftp://not-http.example.com/a.mp3'
  return new Promise((resolve, reject) => {
    request('https://api.example.com/ok', { method: 'get', timeout: 2000 }, (err, resp, body) => {
      if (err) return reject(err)
      resolve(body.url)
    })
  })
})
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
`
  load(runtime, script)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  const sendRequest = (key, name) => runtime.sendAction('request', JSON.stringify({ requestKey: key, data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: { name } } } }))

  sendRequest('request__throw', 'Throw')
  await log.waitFor(() => log.parsedActions('response').some((r) => r.requestKey === 'request__throw'), { label: 'throw response' })
  assert.deepEqual(log.parsedActions('response').find((r) => r.requestKey === 'request__throw'), { requestKey: 'request__throw', status: false, errorMessage: 'boom from handler' })

  sendRequest('request__bad', 'BadUrl')
  await log.waitFor(() => log.parsedActions('response').some((r) => r.requestKey === 'request__bad'), { label: 'bad url response' })
  assert.deepEqual(log.parsedActions('response').find((r) => r.requestKey === 'request__bad'), { requestKey: 'request__bad', status: false, errorMessage: 'failed' })

  sendRequest('request__ok', 'Ok')
  await log.waitFor(() => log.actions('request').length >= 1, { label: 'lx.request action' })
  const req = JSON.parse(log.actions('request')[0].data)
  assert.equal(req.url, 'https://api.example.com/ok')
  runtime.sendAction('response', JSON.stringify({ requestKey: req.requestKey, error: null, response: { statusCode: 200, statusMessage: 'OK', headers: {}, body: { url: 'https://cdn.example.com/ok.mp3' } } }))
  await log.waitFor(() => log.parsedActions('response').some((r) => r.requestKey === 'request__ok'), { label: 'ok response' })
  assert.deepEqual(log.parsedActions('response').find((r) => r.requestKey === 'request__ok'), {
    requestKey: 'request__ok',
    status: true,
    result: { source: 'kw', action: 'musicUrl', data: { type: '128k', url: 'https://cdn.example.com/ok.mp3' } },
  })
  // Handler errors are handled by the preload's own try/catch/promise catch; no callJS errors, no fatal.
  assert.equal(log.logs().filter((e) => e.type === 'error').length, 0)
  assert.equal(log.actions('init').length, 1)
  assert.deepEqual(log.logs().filter((e) => e.log.startsWith('CALL ')).map((e) => e.log), ['CALL 1 Throw', 'CALL 2 BadUrl', 'CALL 3 Ok'])
})

test('request event not registered -> preload replies "Request event is not defined"', async (t) => {
  const { log, runtime } = createHarness(t)
  load(runtime, `globalThis.lx.send(globalThis.lx.EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })`)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  runtime.sendAction('request', JSON.stringify({ requestKey: 'request__none', data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: { name: 'X' } } } }))
  await log.waitFor(() => log.actions('response').length >= 1, { label: 'response action' })
  assert.deepEqual(JSON.parse(log.actions('response')[0].data), { requestKey: 'request__none', status: false, errorMessage: 'Request event is not defined' })
  assert.equal(log.actions('request').length, 0)
})

test('cancelRequest: lx.request cancel function emits the script requestKey to the app', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const { EVENT_NAMES, request, on, send } = globalThis.lx
on(EVENT_NAMES.request, () => new Promise((resolve, reject) => {
  const cancel = request('https://api.example.com/slow', { method: 'get', timeout: 30000 }, (err, resp, body) => {
    console.log('CALLBACK ' + (err ? err.message : 'unexpected'))
    if (err) reject(err)
    else resolve('https://cdn.example.com/never.mp3')
  })
  setTimeout(() => {
    cancel()
    console.log('CANCELLED')
  }, 25)
}))
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
`
  load(runtime, script)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  runtime.sendAction('request', JSON.stringify({ requestKey: 'request__cancel', data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: { name: 'X' } } } }))
  await log.waitFor(() => log.actions('request').length >= 1, { label: 'lx.request action' })
  const scriptKey = JSON.parse(log.actions('request')[0].data).requestKey
  await log.waitFor(() => log.actions('cancelRequest').length >= 1, { label: 'cancelRequest action' })
  const cancelEvent = log.actions('cancelRequest')[0]
  assert.deepEqual(Object.keys(cancelEvent).sort(), ['action', 'data'])
  // nativeCall(cancelRequest, requestKey) -> JSON.stringify(string) => the app parses it back to the string key.
  assert.equal(cancelEvent.data, JSON.stringify(scriptKey))
  assert.equal(JSON.parse(cancelEvent.data), scriptKey)
  await sleep(80)
  assert.ok(log.logs().some((e) => e.log === 'CANCELLED'))
  assert.equal(log.logs().some((e) => e.log.startsWith('CALLBACK ')), false)
  assert.equal(log.actions('response').length, 0)
  assert.equal(log.actions('init').length, 1)
})

test('setTimeout bridge: params, clearTimeout, callback errors after init are logged and do not kill the runtime', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const { EVENT_NAMES, send } = globalThis.lx
const order = []
const id1 = setTimeout((a, b) => {
  order.push('t1')
  console.log('T1 ' + JSON.stringify({ a, b, idType: typeof id1 }))
}, 20, 'x', 2)
const id2 = setTimeout(() => { console.log('SHOULD_NOT_RUN') }, 30)
clearTimeout(id2)
setTimeout(() => {
  order.push('t3')
  console.log('T3 ' + JSON.stringify(order))
}, 80)
console.log('SCHEDULED ' + typeof id1 + ' ' + typeof id2)
// After inited (synchronous), a throwing timer callback is a callJS error: logged, runtime stays alive.
send(EVENT_NAMES.inited, { status: true, sources: {} })
setTimeout(() => { throw new Error('timer boom') }, 30)
setTimeout(() => { console.log('STILL_ALIVE') }, 70)
`
  load(runtime, script)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  await log.waitFor(() => log.logs().some((e) => e.log === 'STILL_ALIVE'), { label: 'STILL_ALIVE log', timeout: 5000 })
  await log.waitFor(() => log.logs().some((e) => e.log === 'T3 ["t1","t3"]'), { label: 'T3 log', timeout: 5000 })
  const texts = log.logs().map((e) => e.log)
  assert.equal(log.logs()[0].log, 'Preload finished.')
  assert.ok(texts.includes('SCHEDULED number number'))
  assert.ok(texts.includes('T1 {"a":"x","b":2,"idType":"number"}'))
  assert.ok(texts.includes('T3 ["t1","t3"]'))
  assert.ok(!texts.includes('SHOULD_NOT_RUN'))
  const errorLogs = log.logs().filter((e) => e.type === 'error')
  assert.deepEqual(errorLogs.map((e) => e.log), ['Call script error: timer boom'])
  // Only one init event (the second lx.send is rejected by the preload's isInitedApi guard; no fatal).
  assert.equal(log.actions('init').length, 1)
  const init = JSON.parse(log.actions('init')[0].data)
  assert.equal(init.status, true)
  assert.deepEqual(init.info.sources, {})
})

test('setTimeout callback throwing before init triggers the Android callJS -> INIT_FAILED path', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const { EVENT_NAMES, send } = globalThis.lx
setTimeout(() => { throw new Error('early boom') }, 10)
setTimeout(() => { send(EVENT_NAMES.inited, { status: true, sources: {} }) }, 80)
`
  load(runtime, script)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init/fatal event' })
  await sleep(150)
  const initEvents = log.actions('init')
  assert.equal(initEvents.length, 1)
  assert.equal(initEvents[0].errorMessage, 'early boom')
  assert.equal(initEvents[0].data, INIT_FAILED_DATA)
  // callJS logs "Call script error: ..." first, then INIT_FAILED sends the init event + error log.
  const logs = log.logs()
  assert.deepEqual(logs.filter((e) => e.type === 'error').map((e) => e.log), ['Call script error: early boom', 'early boom'])
  assert.equal(runtime.getActiveTransport(), null)
  assert.equal(log.logs().some((e) => e.log.includes('Call script error: early boom')), true)
})

test('showUpdateAlert: payload, truncation, once-only, required log', async (t) => {
  // Runtime A: valid alert with an over-long log, then a second attempt.
  {
    const { log, runtime } = createHarness(t)
    const script = `
const { EVENT_NAMES, send } = globalThis.lx
const longLog = new Array(2001).join('L')
send(EVENT_NAMES.updateAlert, { log: longLog, updateUrl: 'https://example.com/update' }).then(() => console.log('ALERT1 ok')).catch((err) => console.log('ALERT1 err ' + err.message))
setTimeout(() => {
  send(EVENT_NAMES.updateAlert, { log: 'again', updateUrl: 'https://example.com/again' }).then(() => console.log('ALERT2 ok')).catch((err) => console.log('ALERT2 err ' + err.message))
  send(EVENT_NAMES.inited, { status: true, sources: {} })
}, 20)
`
    load(runtime, script)
    await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
    await log.waitFor(() => log.logs().some((e) => e.log === 'ALERT2 err The update alert can only be called once.'), { label: 'second alert rejection' })
    const alerts = log.actions('showUpdateAlert')
    assert.equal(alerts.length, 1)
    const alert = JSON.parse(alerts[0].data)
    assert.equal(alert.log.length, 1024 + 3)
    assert.ok(alert.log.endsWith('...'))
    assert.equal(alert.updateUrl, 'https://example.com/update')
    assert.equal(alert.name, INFO.name)
    const texts = log.logs().map((e) => e.log)
    assert.ok(texts.includes('ALERT1 ok'))
    assert.ok(texts.includes('ALERT2 err The update alert can only be called once.'))
  }
  // Runtime B: missing log rejects without emitting showUpdateAlert.
  {
    const { log, runtime } = createHarness(t)
    const script = `
const { EVENT_NAMES, send } = globalThis.lx
send(EVENT_NAMES.updateAlert, { updateUrl: 'https://example.com/update' }).then(() => console.log('NOLOG ok')).catch((err) => console.log('NOLOG err ' + err.message))
send(EVENT_NAMES.inited, { status: true, sources: {} })
`
    load(runtime, script)
    await log.waitFor(() => log.logs().some((e) => e.log === 'NOLOG err log is required.'), { label: 'missing log rejection' })
    assert.equal(log.actions('showUpdateAlert').length, 0)
    assert.equal(log.actions('init').length, 1)
  }
})

test('destroy() terminates timers and ignores actions; loadScript() replaces the running script', async (t) => {
  // --- destroy ---
  {
    const { log, runtime } = createHarness(t)
    const script = `
const { EVENT_NAMES, on, send } = globalThis.lx
on(EVENT_NAMES.request, () => Promise.resolve('https://cdn.example.com/a.mp3'))
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
setTimeout(() => console.log('LATE_TIMER'), 60)
`
    load(runtime, script)
    await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
    assert.equal(runtime.getActiveTransport(), 'worker')
    runtime.destroy()
    assert.equal(runtime.getActiveTransport(), null)
    runtime.destroy() // idempotent
    assert.doesNotThrow(() => runtime.sendAction('request', JSON.stringify({ requestKey: 'request__after_destroy', data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: {} } } })))
    await sleep(140)
    assert.equal(log.logs().some((e) => e.log === 'LATE_TIMER'), false)
    assert.equal(log.actions('request').length, 0)
    assert.equal(log.actions('response').length, 0)
    assert.equal(log.actions('init').length, 1)
  }
  // --- replace ---
  {
    const { log, runtime } = createHarness(t)
    const scriptA = `
const { EVENT_NAMES, on, send } = globalThis.lx
on(EVENT_NAMES.request, () => Promise.resolve('https://cdn.example.com/a.mp3'))
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
setTimeout(() => console.log('A_LATE'), 90)
`
    const scriptB = `
const { EVENT_NAMES, on, send } = globalThis.lx
console.log('B_LOADED')
on(EVENT_NAMES.request, () => Promise.resolve('https://cdn.example.com/b.mp3'))
send(EVENT_NAMES.inited, { status: true, sources: { tx: { name: 'tx', type: 'music', actions: ['musicUrl'], qualitys: ['320k'] } } })
`
    load(runtime, scriptA)
    await log.waitFor(() => log.actions('init').length >= 1, { label: 'init A' })
    load(runtime, scriptB)
    await log.waitFor(() => log.actions('init').length >= 2, { label: 'init B' })
    await sleep(150)
    assert.equal(log.logs().some((e) => e.log === 'A_LATE'), false)
    assert.ok(log.logs().some((e) => e.log === 'B_LOADED'))
    const inits = log.parsedActions('init')
    assert.equal(inits.length, 2)
    assert.deepEqual(inits[1].info.sources, { tx: { type: 'music', actions: ['musicUrl'], qualitys: ['320k'] } })
    assert.equal(runtime.getActiveTransport(), 'worker')
    runtime.sendAction('request', JSON.stringify({ requestKey: 'request__b', data: { source: 'tx', action: 'musicUrl', info: { type: '320k', musicInfo: { name: 'B' } } } }))
    await log.waitFor(() => log.parsedActions('response').some((r) => r.requestKey === 'request__b'), { label: 'response from B' })
    const resp = log.parsedActions('response').find((r) => r.requestKey === 'request__b')
    assert.equal(resp.status, true)
    assert.equal(resp.result.data.url, 'https://cdn.example.com/b.mp3')
  }
})

test('lx.request form/formData options survive the EdgeHTML compat transform', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const { EVENT_NAMES, request, on, send } = globalThis.lx
on(EVENT_NAMES.request, () => new Promise((resolve, reject) => {
  request('https://api.example.com/form', { method: 'post', form: { a: '1', b: 'x y' } }, (err, resp, body) => {
    if (err) return reject(err)
    request('https://api.example.com/multipart', { method: 'post', formData: { file: 'abc', tags: ['a', 'b'] } }, (err2, resp2, body2) => {
      if (err2) return reject(err2)
      resolve(body2.url)
    })
  })
}))
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
`
  load(runtime, script)
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  runtime.sendAction('request', JSON.stringify({ requestKey: 'request__form', data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: { name: 'Form' } } } }))
  await log.waitFor(() => log.actions('request').length >= 1, { label: 'form request action' })
  const first = JSON.parse(log.actions('request')[0].data)
  assert.equal(first.url, 'https://api.example.com/form')
  assert.deepEqual(first.options, { method: 'post', form: { a: '1', b: 'x y' }, binary: false })
  runtime.sendAction('response', JSON.stringify({ requestKey: first.requestKey, error: null, response: { statusCode: 200, statusMessage: 'OK', headers: {}, body: { url: 'https://cdn.example.com/first.mp3' } } }))
  await log.waitFor(() => log.actions('request').length >= 2, { label: 'formData request action' })
  const second = JSON.parse(log.actions('request')[1].data)
  assert.equal(second.url, 'https://api.example.com/multipart')
  assert.deepEqual(second.options, { method: 'post', formData: { file: 'abc', tags: ['a', 'b'] }, binary: false })
  runtime.sendAction('response', JSON.stringify({ requestKey: second.requestKey, error: null, response: { statusCode: 200, statusMessage: 'OK', headers: {}, body: { url: 'https://cdn.example.com/second.mp3' } } }))
  await log.waitFor(() => log.actions('response').length >= 1, { label: 'final response' })
  assert.deepEqual(JSON.parse(log.actions('response')[0].data), {
    requestKey: 'request__form',
    status: true,
    result: { source: 'kw', action: 'musicUrl', data: { type: '128k', url: 'https://cdn.example.com/second.mp3' } },
  })
  assert.equal(log.logs().filter((e) => e.type === 'error').length, 0)
})

test('loadScript never throws on incomplete info and applies Android defaults', async (t) => {
  const { log, runtime } = createHarness(t)
  assert.doesNotThrow(() => runtime.loadScript({ script: "console.log('DEFAULTS ' + JSON.stringify({ name: globalThis.lx.currentScriptInfo.name, id: typeof globalThis.lx.currentScriptInfo.rawScript })); globalThis.lx.send('inited', { status: true, sources: {} })" }))
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  assert.ok(log.logs().some((e) => e.log === 'DEFAULTS {"name":"Unknown","id":"string"}'))
  assert.equal(JSON.parse(log.actions('init')[0].data).status, true)
  // Missing script entirely: preload still boots, no init is emitted, nothing throws.
  assert.doesNotThrow(() => runtime.loadScript({ id: 'empty' }))
  await sleep(150)
  assert.equal(runtime.getActiveTransport(), 'worker')
  assert.equal(log.actions('init').length, 1)
  // sendAction before any loadScript on a fresh runtime is ignored silently.
  const freshLog = createEventLog()
  const fresh = createUserApiRuntime({ emit: (p) => freshLog.emit(p), workerSource: sandboxSource, transport: 'worker', createWorker: createNodeWorkerAdapter })
  assert.doesNotThrow(() => fresh.sendAction('response', '{}'))
  assert.doesNotThrow(() => fresh.destroy())
  assert.equal(freshLog.events.length, 0)
})
