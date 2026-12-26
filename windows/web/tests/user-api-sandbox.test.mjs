// Sandbox hardening, init-failure parity, crypto-in-script and transport
// failure tests for the LX user-script runtime.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { webcrypto } from 'node:crypto'
import { assembleSandboxSource } from '../runtime/user-api/assemble.mjs'
import { createUserApiRuntime, INIT_FAILED_DATA } from '../runtime/user-api/controller.mjs'
import { createNodeWorkerAdapter, createVmWorkerAdapter, createEventLog, sleep } from './user-api-test-helpers.mjs'

const sandboxSource = assembleSandboxSource()
const INFO = { id: 'sandbox-test', name: 'Sandbox Test Source', description: 'd', version: '1.0.0', author: 'tester', homepage: 'https://example.com', script: '' }
const ONE_SOURCE = `{ kw: { name: 'kw', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } }`

function createHarness(t, extra = {}) {
  const log = createEventLog()
  const runtime = createUserApiRuntime({
    emit: (payload) => log.emit(payload),
    workerSource: sandboxSource,
    transport: 'worker',
    createWorker: createNodeWorkerAdapter,
    ...extra,
  })
  t.after(() => runtime.destroy())
  return { log, runtime }
}

test('init failure shapes match Android JsHandler: syntax error, thrown error, ReferenceError', async (t) => {
  const cases = [
    { name: 'syntax error', script: 'const broken = ;', pattern: /Unexpected token|SyntaxError/ },
    { name: 'thrown error', script: "throw new Error('boom at load')", pattern: /^boom at load$/ },
    { name: 'reference error', script: 'notDefinedFn()', pattern: /notDefinedFn is not defined/ },
  ]
  for (const item of cases) {
    const { log, runtime } = createHarness(t)
    runtime.loadScript({ ...INFO, script: item.script })
    await log.waitFor(() => log.actions('init').length >= 1, { label: `init-failed for ${item.name}` })
    await sleep(40)
    const inits = log.actions('init')
    assert.equal(inits.length, 1, `${item.name}: exactly one init event`)
    const failed = inits[0]
    assert.deepEqual(Object.keys(failed).sort(), ['action', 'data', 'errorMessage'], `${item.name}: JsHandler.sendInitFailedEvent shape`)
    assert.match(failed.errorMessage, item.pattern)
    assert.equal(failed.data, INIT_FAILED_DATA)
    assert.equal(JSON.parse(failed.data).info, null)
    assert.equal(JSON.parse(failed.data).status, false)
    const errorLogs = log.logs().filter((e) => e.type === 'error')
    assert.equal(errorLogs.length, 1, `${item.name}: one error log`)
    assert.equal(errorLogs[0].log, failed.errorMessage)
    assert.equal(errorLogs[0].action, 'log')
    assert.equal(errorLogs[0].type, 'error')
    // Preload's own "Preload finished." log happens before the failure; nothing after.
    assert.equal(log.logs()[0].log, 'Preload finished.')
    assert.equal(log.logs().indexOf(errorLogs[0]), log.logs().length - 1)
    assert.equal(runtime.getActiveTransport(), null)
    // Late actions are ignored and never throw.
    assert.doesNotThrow(() => runtime.sendAction('request', '{}'))
    assert.equal(log.actions('request').length, 0)
  }
})

test('script that sends inited and then throws keeps running (Android: error only logged, no init-failure)', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const { EVENT_NAMES, on, send } = globalThis.lx
on(EVENT_NAMES.request, () => Promise.resolve('https://cdn.example.com/after-throw.mp3'))
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
throw new Error('boom after init')
`
  runtime.loadScript({ ...INFO, script })
  await log.waitFor(() => log.logs().some((e) => e.log === 'Uncaught boom after init'), { label: 'uncaught log' })
  const inits = log.actions('init')
  assert.equal(inits.length, 1)
  assert.equal(inits[0].errorMessage, undefined)
  assert.equal(JSON.parse(inits[0].data).status, true)
  assert.equal(runtime.getActiveTransport(), 'worker')
  // The request handler registered before the throw is still alive.
  runtime.sendAction('request', JSON.stringify({ requestKey: 'request__after_throw', data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: { name: 'X' } } } }))
  await log.waitFor(() => log.actions('response').length >= 1, { label: 'response after init throw' })
  assert.deepEqual(JSON.parse(log.actions('response')[0].data), {
    requestKey: 'request__after_throw',
    status: true,
    result: { source: 'kw', action: 'musicUrl', data: { type: '128k', url: 'https://cdn.example.com/after-throw.mp3' } },
  })
})

test('invalid init payloads produce init status:false events, not crashes', async (t) => {
  // Missing init info -> preload's own "Missing required parameter init info" response.
  {
    const { log, runtime } = createHarness(t)
    runtime.loadScript({ ...INFO, script: `globalThis.lx.send('inited', null); console.log('AFTER_BAD_INIT')` })
    await log.waitFor(() => log.actions('init').length >= 1, { label: 'init status false' })
    await log.waitFor(() => log.logs().some((e) => e.log === 'AFTER_BAD_INIT'), { label: 'script continued' })
    const init = log.actions('init')[0]
    assert.equal(init.errorMessage, undefined)
    const parsed = JSON.parse(init.data)
    assert.deepEqual(parsed, { info: null, status: false, errorMessage: 'Missing required parameter init info' })
    assert.equal(runtime.getActiveTransport(), 'worker')
    assert.equal(log.logs().filter((e) => e.type === 'error').length, 0)
  }
  // Malformed sources -> handleInit's catch reports error.message with status:false.
  {
    const { log, runtime } = createHarness(t)
    runtime.loadScript({ ...INFO, script: `globalThis.lx.send('inited', { status: true, sources: { kw: { type: 'music', actions: null, qualitys: [] } } })` })
    await log.waitFor(() => log.actions('init').length >= 1, { label: 'init malformed sources' })
    const parsed = JSON.parse(log.actions('init')[0].data)
    assert.equal(parsed.status, false)
    assert.equal(parsed.info, null)
    assert.equal(typeof parsed.errorMessage, 'string')
    assert.ok(parsed.errorMessage.length > 0)
    assert.equal(log.logs().filter((e) => e.type === 'error').length, 0)
    assert.equal(runtime.getActiveTransport(), 'worker')
  }
})

test('sandbox isolation: no DOM, storage, network, Node/bridge globals, eval or Function; lx is frozen', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const lx = globalThis.lx
const probes = {}
const probe = (name, fn) => {
  try { probes[name] = fn() } catch (err) { probes[name] = 'THREW:' + err.message }
}
probe('document', () => typeof document)
probe('window', () => typeof window)
probe('parent', () => typeof parent)
probe('localStorage', () => typeof localStorage)
probe('sessionStorage', () => typeof sessionStorage)
probe('fetch', () => typeof fetch)
probe('XMLHttpRequest', () => typeof XMLHttpRequest)
probe('WebSocket', () => typeof WebSocket)
probe('EventSource', () => typeof EventSource)
probe('indexedDB', () => typeof indexedDB)
probe('caches', () => typeof caches)
probe('importScripts', () => typeof importScripts)
probe('Worker', () => typeof Worker)
probe('SharedWorker', () => typeof SharedWorker)
probe('require', () => typeof require)
probe('process', () => typeof process)
probe('Buffer', () => typeof Buffer)
probe('module', () => typeof module)
probe('global', () => typeof global)
probe('postMessageType', () => typeof postMessage)
probe('postMessageCall', () => postMessage({ __lx: 1, kind: 'action', token: 'forged', action: 'init', data: '{"forged":true}' }))
probe('postMessageViaGlobal', () => globalThis.postMessage({ hello: 1 }))
probe('eval', () => eval('1 + 1'))
probe('evalViaGlobal', () => globalThis.eval('1 + 1'))
probe('functionCtor', () => Function('return 1')())
probe('functionCtorViaGlobal', () => globalThis.Function('return 1')())
probe('functionProtoCtor', () => (function () {}).constructor('return 1')())
probe('nativeCallWrongKey', () => globalThis.__lx_native__('wrong-key', 'init', '{"status":true}'))
probe('nativeCallNoKey', () => globalThis.__lx_native__())
probe('nativeCallGlobalType', () => typeof globalThis.__lx_native__)
probe('lxOnGlobalType', () => typeof globalThis.__lx_native_call__)
probe('nativeUtilLeak', () => typeof globalThis.__lx_native_call__utils_str2b64)
probe('setupLeak', () => typeof globalThis.lx_setup)
probe('cryptoLibLeak', () => typeof globalThis.__LXCrypto)
probe('lxMutate', () => { lx.version = 'hacked'; lx.utils.crypto.md5 = null; return lx.version + '|' + typeof lx.utils.crypto.md5 })
probe('lxFrozen', () => Object.isFrozen(lx) && Object.isFrozen(lx.utils) && Object.isFrozen(lx.utils.crypto) && Object.isFrozen(lx.utils.buffer))
probe('arrayPush', () => { Array.prototype.push = null; return typeof [].push })
probe('objectKeys', () => { Object.keys = null; return typeof Object.keys })
probe('globalThisDoc', () => typeof globalThis.document)
probe('globalThisFetch', () => typeof globalThis.fetch)
probe('globalThisProcess', () => typeof globalThis.process)
probe('zygoteGlobals', () => [typeof globalThis.__ZYGOTE_USER_API_RUNTIME__, typeof globalThis.__ZYGOTE_EMIT_API_ACTION__, typeof globalThis.__ZYGOTE_NAV__, typeof globalThis.__ZYGOTE_READY__].join(','))
probe('appGlobals', () => [typeof globalThis.store, typeof globalThis.state_event, typeof globalThis.i18n, typeof globalThis.lx.apis].join(','))
console.log('PROBES ' + JSON.stringify(probes))
lx.send(lx.EVENT_NAMES.inited, { status: true, sources: {} })
`
  runtime.loadScript({ ...INFO, script })
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  await sleep(60)
  const probesEvent = log.logs().find((e) => e.log.startsWith('PROBES '))
  assert.ok(probesEvent, 'PROBES log missing')
  const p = JSON.parse(probesEvent.log.slice(7))
  const expected = {
    document: 'undefined',
    window: 'undefined',
    parent: 'undefined',
    localStorage: 'undefined',
    sessionStorage: 'undefined',
    fetch: 'undefined',
    XMLHttpRequest: 'undefined',
    WebSocket: 'undefined',
    EventSource: 'undefined',
    indexedDB: 'undefined',
    caches: 'undefined',
    importScripts: 'undefined',
    Worker: 'undefined',
    SharedWorker: 'undefined',
    require: 'undefined',
    process: 'undefined',
    Buffer: 'undefined',
    module: 'undefined',
    global: 'undefined',
    postMessageType: 'function',
    postMessageCall: 'THREW:postMessage is not available to user scripts',
    postMessageViaGlobal: 'THREW:postMessage is not available to user scripts',
    eval: 'THREW:eval is not available',
    evalViaGlobal: 'THREW:eval is not available',
    functionCtor: 'THREW:Dynamic code execution is not allowed.',
    functionCtorViaGlobal: 'THREW:Dynamic code execution is not allowed.',
    functionProtoCtor: 'THREW:Dynamic code execution is not allowed.',
    nativeCallWrongKey: 'Invalid key',
    nativeCallNoKey: 'Invalid key',
    nativeCallGlobalType: 'function',
    lxOnGlobalType: 'undefined',
    nativeUtilLeak: 'undefined',
    setupLeak: 'undefined',
    cryptoLibLeak: 'undefined',
    lxMutate: '2.0.0|function',
    lxFrozen: true,
    arrayPush: 'function',
    objectKeys: 'function',
    globalThisDoc: 'undefined',
    globalThisFetch: 'undefined',
    globalThisProcess: 'undefined',
    zygoteGlobals: 'undefined,undefined,undefined,undefined',
    appGlobals: 'undefined,undefined,undefined,undefined',
  }
  assert.deepEqual(p, expected)
  // None of the forgery attempts reached the app: exactly one init event, the genuine one.
  const inits = log.actions('init')
  assert.equal(inits.length, 1)
  assert.equal(JSON.parse(inits[0].data).status, true)
  assert.equal(JSON.stringify(log.events).includes('forged'), false)
  assert.equal(log.logs().filter((e) => e.type === 'error').length, 0)
  assert.equal(log.actions('request').length, 0)
})

test('lx.utils.crypto / buffer inside the real preload match Node crypto (md5, base64, AES-CBC/ECB, RSA raw)', async (t) => {
  const { publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const publicKeyB64 = crypto.createPublicKey(publicKey).export({ type: 'spki', format: 'der' }).toString('base64')
  const key = '0123456789abcdef'
  const iv = 'abcdef0123456789'
  const cipher = (algo, data) => {
    const c = crypto.createCipheriv(algo, Buffer.from(key, 'utf8'), algo.includes('ecb') ? null : Buffer.from(iv, 'utf8'))
    return Array.from(Buffer.concat([c.update(Buffer.from(data, 'utf8')), c.final()]))
  }
  const rsaRaw = Buffer.from('secret message', 'utf8')
  const rsaPadded = Buffer.concat([Buffer.alloc(128 - rsaRaw.length), rsaRaw])
  const rsaExpected = Array.from(crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_NO_PADDING }, rsaPadded))
  const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex')

  const script = `
const { utils, EVENT_NAMES, send } = globalThis.lx
const out = {}
out.md5 = utils.crypto.md5('hello')
out.md5cn = utils.crypto.md5('你好')
out.md5space = utils.crypto.md5('a b+c%20')
out.b64 = utils.buffer.bufToString(utils.buffer.from('你好, LX!'), 'base64')
out.bin = Array.from(utils.buffer.from('AQID/w==', 'base64'))
out.hex = utils.buffer.bufToString([0, 15, 255], 'hex')
out.hexFrom = Array.from(utils.buffer.from('00ff10', 'hex'))
out.utf8 = utils.buffer.bufToString(utils.buffer.from('héllo'), 'utf8')
// preload signature: aesEncrypt(buffer, mode, key, iv)
out.aesCbc = Array.from(utils.crypto.aesEncrypt('hello world', 'aes-128-cbc', '0123456789abcdef', 'abcdef0123456789'))
out.aesEcb = Array.from(utils.crypto.aesEncrypt('hello world', 'aes-128-ecb', '0123456789abcdef', ''))
out.aesCbcBuf = Array.from(utils.crypto.aesEncrypt(utils.buffer.from('hello world'), 'aes-128-cbc', utils.buffer.from('0123456789abcdef'), utils.buffer.from('abcdef0123456789')))
out.aesEmpty = Array.from(utils.crypto.aesEncrypt('', 'aes-128-cbc', '0123456789abcdef', 'abcdef0123456789'))
out.rsa = Array.from(utils.crypto.rsaEncrypt('secret message', ${JSON.stringify(publicKey)}))
out.rsaBadKey = utils.crypto.rsaEncrypt('x', 'not-a-key').length
out.rsaBadPadding = (() => { try { utils.crypto.rsaEncrypt('x', ${JSON.stringify(publicKey)}, 'RSA/ECB/OAEPWithSHA1AndMGF1Padding'); return 'no-throw' } catch (e) { return e.message } })()
out.randomLen = utils.crypto.randomBytes(8).length
out.randomIsUint8 = utils.crypto.randomBytes(4) instanceof Uint8Array
try { utils.crypto.md5(123) } catch (e) { out.md5Err = e.message }
try { utils.crypto.aesEncrypt('x', 'aes-256-gcm', '0123456789abcdef', 'abcdef0123456789') } catch (e) { out.aesModeErr = e.message }
try { utils.buffer.bufToString('not-a-buffer', 'hex') } catch (e) { out.bufErr = e.message }
console.log('CRYPTO ' + JSON.stringify(out))
send(EVENT_NAMES.inited, { status: true, sources: {} })
`
  const { log, runtime } = createHarness(t)
  runtime.loadScript({ ...INFO, script })
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  const cryptoEvent = log.logs().find((e) => e.log.startsWith('CRYPTO '))
  assert.ok(cryptoEvent, 'CRYPTO log missing')
  const out = JSON.parse(cryptoEvent.log.slice(7))
  assert.equal(out.md5, md5('hello'))
  assert.equal(out.md5, '5d41402abc4b2a76b9719d911017c592')
  assert.equal(out.md5cn, md5('你好'))
  assert.equal(out.md5space, md5('a b+c%20'))
  assert.equal(out.b64, Buffer.from('你好, LX!', 'utf8').toString('base64'))
  assert.deepEqual(out.bin, [1, 2, 3, 255])
  assert.equal(out.hex, '000fff')
  assert.deepEqual(out.hexFrom, [0, 255, 16])
  assert.equal(out.utf8, 'héllo')
  assert.deepEqual(out.aesCbc, cipher('aes-128-cbc', 'hello world'))
  assert.deepEqual(out.aesEcb, cipher('aes-128-ecb', 'hello world'))
  assert.deepEqual(out.aesCbcBuf, cipher('aes-128-cbc', 'hello world'))
  assert.deepEqual(out.aesEmpty, cipher('aes-128-cbc', ''))
  assert.deepEqual(out.rsa, rsaExpected)
  assert.equal(out.rsaBadKey, 0)
  assert.equal(out.rsaBadPadding, 'no-throw') // preload always passes NoPadding; the 3rd arg is ignored
  assert.equal(out.randomLen, 8)
  assert.equal(out.randomIsUint8, true)
  assert.equal(out.md5Err, 'param required a string')
  assert.equal(out.aesModeErr, 'Binary encoding is not supported for input strings')
  assert.equal(out.bufErr, 'Input is not a valid buffer: not-a-buffer format: hex')
  assert.equal(log.logs().filter((e) => e.type === 'error').length, 0)
})

test('EdgeHTML-like environment without globalThis: vm-hosted sandbox boots, runs timers and the full request flow', async () => {
  const log = createEventLog()
  const runtime = createUserApiRuntime({
    emit: (payload) => log.emit(payload),
    workerSource: sandboxSource,
    transport: 'worker',
    // In-process adapter; synchronous message delivery means events are already
    // in the log when loadScript() returns. Simulates EdgeHTML 15's missing globalThis.
    createWorker: (source) => createVmWorkerAdapter(source, { crypto: webcrypto }),
  })
  try {
    const script = `
const { EVENT_NAMES, request, on, send } = globalThis.lx
console.log('VM ' + JSON.stringify({
  globalThisType: typeof globalThis,
  globalThisIsSelf: globalThis === self,
  lxOnGlobalThis: globalThis.lx === lx,
  lxOnSelf: self.lx === lx,
  document: typeof document,
  version: lx.version,
  md5: lx.utils.crypto.md5('hello'),
}))
on(EVENT_NAMES.request, ({ info }) => new Promise((resolve, reject) => {
  request('https://api.example.com/vm', { method: 'get', timeout: 1000 }, (err, resp, body) => {
    if (err) return reject(err)
    resolve(body.url)
  })
}))
send(EVENT_NAMES.inited, { status: true, sources: ${ONE_SOURCE} })
setTimeout(() => console.log('VM_TIMER'), 15)
`
    runtime.loadScript({ ...INFO, script })
    // vm adapter delivers synchronously: events exist immediately after loadScript.
    assert.equal(log.actions('init').length, 1)
    assert.equal(JSON.parse(log.actions('init')[0].data).status, true)
    const vmLog = log.logs().find((e) => e.log.startsWith('VM '))
    assert.ok(vmLog, 'VM log missing')
    assert.deepEqual(JSON.parse(vmLog.log.slice(3)), {
      globalThisType: 'object',
      globalThisIsSelf: true,
      lxOnGlobalThis: true,
      lxOnSelf: true,
      document: 'undefined',
      version: '2.0.0',
      md5: '5d41402abc4b2a76b9719d911017c592',
    })
    // Request flow, synchronous through the vm adapter.
    runtime.sendAction('request', JSON.stringify({ requestKey: 'vm__1', data: { source: 'kw', action: 'musicUrl', info: { type: '128k', musicInfo: { name: 'VM Song' } } } }))
    assert.equal(log.actions('request').length, 1)
    const req = JSON.parse(log.actions('request')[0].data)
    assert.equal(req.url, 'https://api.example.com/vm')
    runtime.sendAction('response', JSON.stringify({ requestKey: req.requestKey, error: null, response: { statusCode: 200, statusMessage: 'OK', headers: {}, body: { url: 'https://cdn.example.com/vm.mp3' } } }))
    // The handler's promise resolves in a microtask, so the response action is emitted asynchronously even with the synchronous vm transport.
    await log.waitFor(() => log.actions('response').length >= 1, { label: 'vm response action' })
    assert.deepEqual(JSON.parse(log.actions('response')[0].data), {
      requestKey: 'vm__1',
      status: true,
      result: { source: 'kw', action: 'musicUrl', data: { type: '128k', url: 'https://cdn.example.com/vm.mp3' } },
    })
    await sleep(60)
    assert.ok(log.logs().some((e) => e.log === 'VM_TIMER'), 'setTimeout bridge works without globalThis')
    assert.equal(log.actions('init').length, 1)
  } finally {
    runtime.destroy()
  }
})

test('token authentication: forged or stale sandbox messages are ignored; parent never sends the token', async () => {
  const log = createEventLog()
  const listeners = {}
  const sent = []
  let terminated = false
  const fakeWorker = {
    postMessage(message) { sent.push(message) },
    terminate() { terminated = true },
    addEventListener(type, fn) { listeners[type] = fn },
  }
  const runtime = createUserApiRuntime({
    emit: (payload) => log.emit(payload),
    workerSource: '/* fake worker source */',
    transport: 'worker',
    createWorker: () => fakeWorker,
    handshakeTimeoutMs: 5000,
  })
  try {
    runtime.loadScript({ ...INFO, script: 'ignored' })
    assert.equal(runtime.getActiveTransport(), 'worker')
    assert.equal(sent.length, 0, 'nothing is posted before the sandbox says ready')
    const token = 'a'.repeat(32)
    listeners.message({ data: { __lx: 1, kind: 'ready', token } })
    assert.equal(sent.length, 1)
    assert.equal(sent[0].__lx, 1)
    assert.equal(sent[0].kind, 'load')
    assert.equal(sent[0].token, undefined, 'parent->sandbox messages must not carry the token')
    assert.equal(sent[0].payload.name, INFO.name)
    assert.equal(sent[0].payload.script, 'ignored')
    assert.equal(sent[0].payload.version, INFO.version)
    // Forged messages: wrong token, missing token, wrong envelope, or a token leak from another runtime.
    listeners.message({ data: { __lx: 1, kind: 'action', token: 'b'.repeat(32), action: 'init', data: '{"forged":"wrong-token"}' } })
    listeners.message({ data: { __lx: 1, kind: 'action', action: 'init', data: '{"forged":"no-token"}' } })
    listeners.message({ data: { kind: 'action', token, action: 'init', data: '{"forged":"no-envelope"}' } })
    listeners.message({ data: { __lx: 1, kind: 'action', token, action: 'init', data: '{"genuine":true}' } })
    listeners.message({ data: { __lx: 1, kind: 'log', token, type: 'info', log: 'hello' } })
    listeners.message({ data: { __lx: 1, kind: 'action', token, action: 'response', data: '{"requestKey":"k","status":true,"result":{}}' } })
    assert.equal(log.actions('init').length, 1)
    assert.equal(log.actions('init')[0].data, '{"genuine":true}')
    assert.deepEqual(log.logs(), [{ action: 'log', type: 'info', log: 'hello' }])
    assert.equal(log.actions('response').length, 1)
    assert.equal(log.actions('response')[0].data, '{"requestKey":"k","status":true,"result":{}}')
    // Parent -> sandbox actions carry no token and keep the raw data string.
    runtime.sendAction('response', '{"requestKey":"k","status":true,"result":{}}')
    assert.equal(sent.length, 2)
    assert.deepEqual(sent[1], { __lx: 1, kind: 'action', action: 'response', data: '{"requestKey":"k","status":true,"result":{}}' })
    // Once the runtime is destroyed the token is dead: replaying the old token is ignored.
    runtime.destroy()
    assert.equal(terminated, true)
    listeners.message({ data: { __lx: 1, kind: 'action', token, action: 'init', data: '{"late":true}' } })
    assert.equal(log.actions('init').length, 1)
    assert.equal(runtime.getActiveTransport(), null)
  } finally {
    runtime.destroy()
  }
})

test('handshake timeout emits the Android init-failed pair and terminates the worker', async () => {
  const log = createEventLog()
  let terminated = false
  const fakeWorker = { postMessage() {}, terminate() { terminated = true }, addEventListener() {} }
  const runtime = createUserApiRuntime({
    emit: (payload) => log.emit(payload),
    workerSource: '/* silent worker */',
    transport: 'worker',
    createWorker: () => fakeWorker,
    handshakeTimeoutMs: 60,
  })
  runtime.loadScript({ ...INFO, script: '' })
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'handshake timeout init-failed' })
  assert.equal(terminated, true)
  const init = log.actions('init')[0]
  assert.match(init.errorMessage, /did not start in time \(worker transport\)/)
  assert.equal(init.data, INIT_FAILED_DATA)
  const errorLogs = log.logs().filter((e) => e.type === 'error')
  assert.equal(errorLogs.length, 1)
  assert.equal(errorLogs[0].log, init.errorMessage)
  assert.equal(runtime.getActiveTransport(), null)
  // A late ready from the dead worker must be ignored.
  const sent = []
  fakeWorker.postMessage = (m) => sent.push(m)
  await sleep(80)
  assert.equal(log.actions('init').length, 1)
})

test('worker error before ready and constructor failures produce init-failed events (no throw)', async (t) => {
  // Worker emits an error event before the handshake.
  {
    const log = createEventLog()
    const listeners = {}
    let terminated = false
    const fakeWorker = { postMessage() {}, terminate() { terminated = true }, addEventListener(type, fn) { listeners[type] = fn } }
    const runtime = createUserApiRuntime({ emit: (p) => log.emit(p), workerSource: '/* x */', transport: 'worker', createWorker: () => fakeWorker, handshakeTimeoutMs: 5000 })
    runtime.loadScript({ ...INFO, script: '' })
    listeners.error({ message: 'blocked by host' })
    assert.equal(terminated, true)
    const init = log.actions('init')[0]
    assert.equal(init.errorMessage, 'User API worker failed: blocked by host')
    assert.equal(init.data, INIT_FAILED_DATA)
    assert.equal(log.logs().filter((e) => e.type === 'error')[0].log, 'User API worker failed: blocked by host')
    assert.equal(runtime.getActiveTransport(), null)
  }
  // Worker constructor throws (e.g. Blob Workers blocked). In Node there is no DOM, so no iframe fallback is possible.
  {
    const log = createEventLog()
    const runtime = createUserApiRuntime({ emit: (p) => log.emit(p), workerSource: '/* x */', transport: 'worker', createWorker: () => { throw new Error('Worker blocked by host') } })
    assert.doesNotThrow(() => runtime.loadScript({ ...INFO, script: '' }))
    await log.waitFor(() => log.actions('init').length >= 1, { label: 'constructor failure' })
    const init = log.actions('init')[0]
    assert.equal(init.errorMessage, 'Unable to start user script sandbox: Worker blocked by host')
    assert.equal(init.data, INIT_FAILED_DATA)
    assert.equal(log.logs().filter((e) => e.type === 'error').length, 1)
    assert.equal(runtime.getActiveTransport(), null)
  }
  // 'auto' with no DOM and a throwing worker: same failure, no fallback attempted.
  {
    const log = createEventLog()
    const runtime = createUserApiRuntime({ emit: (p) => log.emit(p), workerSource: '/* x */', transport: 'auto', createWorker: () => { throw new Error('nope') } })
    runtime.loadScript({ ...INFO, script: '' })
    await log.waitFor(() => log.actions('init').length >= 1, { label: 'auto failure' })
    assert.equal(log.actions('init')[0].errorMessage, 'Unable to start user script sandbox: nope')
  }
})

test('missing transports and bad options are reported through emit, not exceptions', async () => {
  assert.throws(() => createUserApiRuntime({}), /options\.emit must be a function/)
  assert.throws(() => createUserApiRuntime(), /options\.emit must be a function/)
  // transport=iframe in Node (no DOM)
  {
    const log = createEventLog()
    const runtime = createUserApiRuntime({ emit: (p) => log.emit(p), workerSource: sandboxSource, sandboxSource, transport: 'iframe' })
    runtime.loadScript({ ...INFO, script: '' })
    assert.equal(log.actions('init').length, 1)
    assert.equal(log.actions('init')[0].errorMessage, 'Unable to start user script sandbox: sandboxed iframe transport is unavailable')
    assert.equal(log.actions('init')[0].data, INIT_FAILED_DATA)
    assert.equal(log.logs().filter((e) => e.type === 'error').length, 1)
    assert.equal(runtime.getActiveTransport(), null)
  }
  // transport=worker without any worker source
  {
    const log = createEventLog()
    const runtime = createUserApiRuntime({ emit: (p) => log.emit(p), transport: 'worker' })
    runtime.loadScript({ ...INFO, script: '' })
    assert.equal(log.actions('init')[0].errorMessage, 'Unable to start user script sandbox: Web Worker transport is unavailable')
    assert.equal(log.actions('init')[0].data, INIT_FAILED_DATA)
    assert.equal(runtime.getActiveTransport(), null)
  }
  // transport=auto with neither transport available
  {
    const log = createEventLog()
    const runtime = createUserApiRuntime({ emit: (p) => log.emit(p), transport: 'auto' })
    runtime.loadScript({ ...INFO, script: '' })
    assert.match(log.actions('init')[0].errorMessage, /Unable to start user script sandbox/)
    assert.equal(log.actions('init').length, 1)
  }
})

test('log and data limits: console logs are truncated, payload data passes through untouched', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
console.log('BIG ' + new Array(12001).join('x'))
console.warn('WARN ' + JSON.stringify({ a: 1 }))
console.error('ERR', 'two', 3)
console.info('INFO')
console.log({ nested: { ok: true } })
globalThis.lx.send('inited', { status: true, sources: {} })
`
  runtime.loadScript({ ...INFO, script })
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  const logs = log.logs()
  const big = logs.find((e) => e.log.startsWith('BIG '))
  assert.ok(big)
  assert.equal(big.log.length, 8192 + 3)
  assert.ok(big.log.endsWith('...'))
  assert.ok(logs.some((e) => e.type === 'warn' && e.log === 'WARN {"a":1}'))
  assert.ok(logs.some((e) => e.type === 'error' && e.log === 'ERR two 3'))
  assert.ok(logs.some((e) => e.type === 'info' && e.log === 'INFO'))
  assert.ok(logs.some((e) => e.type === 'log' && e.log === '{"nested":{"ok":true}}'))
  // Every log event is exactly { action, type, log }.
  for (const entry of logs) assert.deepEqual(Object.keys(entry).sort(), ['action', 'log', 'type'])
})
