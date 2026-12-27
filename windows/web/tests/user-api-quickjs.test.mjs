// QuickJS (WebAssembly) engine tests for the LX user-script runtime.
//
// Node's worker_threads isolate has WebAssembly, so the assembled sandbox
// picks the QuickJS engine (not the legacy eval engine). These tests prove:
//  - the sandbox announces the quickjs engine on a WebAssembly host;
//  - modern ECMAScript runs unmodified (no Babel): optional chaining,
//    nullish coalescing, class private fields, Promise.any/AggregateError,
//    at/replaceAll/fromEntries;
//  - the real imported 「野花🌷」 script initializes and completes the full
//    musicUrl round-trip (app request -> lx.request -> app response ->
//    script response) when the upstream API answers, using a mocked app
//    fetch so the test is deterministic and offline.
//  - the generated QuickJS bundle is fresh and EdgeHTML-15/18 parseable.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import * as acorn from 'acorn'
import { assembleSandboxSource } from '../runtime/user-api/assemble.mjs'
import { buildQuickJSBundle, QUICKJS_GENERATED_PATH } from '../runtime/user-api/build-quickjs.mjs'
import { createUserApiRuntime } from '../runtime/user-api/controller.mjs'
import { createNodeWorkerAdapter, createEventLog, sleep } from './user-api-test-helpers.mjs'

const sandboxSource = assembleSandboxSource()
const INFO = { id: 'quickjs-test', name: 'QuickJS Test Source', description: 'd', version: '1.0.0', author: 'tester', homepage: 'https://example.com', script: '' }
const harnessPath = fileURLToPath(new URL('./user-api-worker-harness.mjs', import.meta.url))
const realScriptPath = fileURLToPath(new URL('../.artifacts/user-source-real.js', import.meta.url))
const flowerRegistryFixture = JSON.parse(fs.readFileSync(new URL('./fixtures/flower-source-info-latest.json', import.meta.url), 'utf8'))

function createHarness(t) {
  const log = createEventLog()
  const runtime = createUserApiRuntime({
    emit: (payload) => log.emit(payload),
    workerSource: sandboxSource,
    transport: 'worker',
    createWorker: createNodeWorkerAdapter,
  })
  t.after(() => runtime.destroy())
  return { log, runtime }
}

test('sandbox announces the QuickJS engine when WebAssembly is available', async () => {
  const ready = await new Promise((resolve, reject) => {
    const worker = new Worker(harnessPath, { workerData: { source: sandboxSource } })
    const timer = setTimeout(() => {
      void worker.terminate()
      reject(new Error('timed out waiting for the sandbox ready handshake'))
    }, 8000)
    worker.on('message', (msg) => {
      if (msg && msg.kind === 'ready') {
        clearTimeout(timer)
        void worker.terminate()
        resolve(msg)
      }
    })
    worker.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })
  assert.equal(ready.__lx, 1)
  assert.equal(typeof ready.token, 'string')
  assert.equal(ready.engine, 'quickjs')
})

test('QuickJS runs modern syntax and built-ins unmodified (no Babel downleveling)', async (t) => {
  const { log, runtime } = createHarness(t)
  const script = `
const lx = globalThis.lx
class Counter {
  #value = 40
  bump(step = 2) { this.#value += step; return this.#value }
}
const nested = { a: { b: 7 } }
const probe = {
  optional: nested?.a?.b ?? 0,
  optionalMissing: nested?.x?.y ?? 'fallback',
  nullish: (null ?? 'nullish-ok'),
  at: [1, 2, 3].at(-1),
  strAt: 'abc'.at(-1),
  replaceAll: 'a-b-c'.replaceAll('-', '+'),
  fromEntries: Object.fromEntries([['k', 'v']]).k,
  aggregateError: typeof AggregateError,
  promiseAny: typeof Promise.any,
  promiseAllSettled: typeof Promise.allSettled,
  hasOwn: Object.hasOwn({ x: 1 }, 'x'),
  classPrivate: new Counter().bump(),
  bigint: (12345678901234567890n + 1n).toString(),
  exponent: 2 ** 10,
  logicalAssign: (() => { let v = null; v ??= 'assigned'; return v })(),
}
async function run() {
  probe.anyValue = await Promise.any([Promise.reject(new Error('nope')), Promise.resolve('any-ok')])
  probe.allSettled = await Promise.allSettled([Promise.resolve(1), Promise.reject(new Error('no'))]).then((r) => r.map((x) => x.status).join(','))
  probe.aggErrors = await Promise.any([Promise.reject(new Error('a')), Promise.reject(new Error('b'))]).catch((err) => (err instanceof AggregateError) + ':' + err.errors.map((e) => e.message).join('+'))
  probe.asyncValue = await (async () => 'async-ok')()
  console.log('MODERN ' + JSON.stringify(probe))
  await lx.send(lx.EVENT_NAMES.inited, { status: true, sources: {} })
}
run()
`
  runtime.loadScript({ ...INFO, script })
  await log.waitFor(() => log.logs().some((e) => e.log.startsWith('MODERN ')), { label: 'MODERN probe log' })
  await log.waitFor(() => log.actions('init').length >= 1, { label: 'init event' })
  const probe = JSON.parse(log.logs().find((e) => e.log.startsWith('MODERN ')).log.slice(7))
  assert.deepEqual(probe, {
    optional: 7,
    optionalMissing: 'fallback',
    nullish: 'nullish-ok',
    at: 3,
    strAt: 'c',
    replaceAll: 'a+b+c',
    fromEntries: 'v',
    aggregateError: 'function',
    promiseAny: 'function',
    promiseAllSettled: 'function',
    hasOwn: true,
    classPrivate: 42,
    bigint: '12345678901234567891',
    exponent: 1024,
    logicalAssign: 'assigned',
    anyValue: 'any-ok',
    allSettled: 'fulfilled,rejected',
    aggErrors: 'true:a+b',
    asyncValue: 'async-ok',
  })
  assert.equal(log.actions('init').length, 1)
  assert.equal(JSON.parse(log.actions('init')[0].data).status, true)
  assert.deepEqual(log.logs().filter((e) => e.type === 'error'), [])
})

test('real 野花🌷 source: QuickJS initializes it and completes the musicUrl round-trip', { skip: !fs.existsSync(realScriptPath) && 'windows/web/.artifacts/user-source-real.js not present in this checkout' }, async (t) => {
  const script = fs.readFileSync(realScriptPath, 'utf8')
  const { log, runtime } = createHarness(t)
  const upstreamRequests = []
  const respond = (requestKey, payload) => runtime.sendAction('response', JSON.stringify({ requestKey, ...payload }))
  const pending = []

  // Mock of the app's native request pipeline (src/core/init/userApi/request.js):
  // answers the script's lx.request calls without touching the network.
  const originalEmit = log.emit
  log.emit = (payload) => {
    originalEmit(payload)
    if (payload.action !== 'request') return
    const req = JSON.parse(payload.data)
    if (/registry\.npmjs\.org|registry\.npmmirror\.com/.test(req.url)) {
      // The source fetches flower-source-info from both npm registries to
      // validate its version/hash before sending `inited`.
      pending.push(Promise.resolve().then(() => respond(req.requestKey, {
        error: null,
        response: { statusCode: 200, statusMessage: 'OK', headers: { 'content-type': 'application/json' }, body: flowerRegistryFixture },
      })))
      return
    }
    upstreamRequests.push(req)
    const index = upstreamRequests.length - 1
    pending.push(Promise.resolve().then(() => {
      if (index === 0) {
        // First musicUrl: a healthy upstream answer. 野花 expects { code: 0, data: '<url>' }.
        respond(req.requestKey, { error: null, response: { statusCode: 200, statusMessage: 'OK', headers: { 'content-type': 'application/json' }, body: { code: 0, data: 'https://cdn.example.com/flower-wy.mp3' } } })
      } else if (index === 1) {
        // Second musicUrl: another healthy answer for a different source.
        respond(req.requestKey, { error: null, response: { statusCode: 200, statusMessage: 'OK', headers: { 'content-type': 'application/json' }, body: { code: 0, data: 'https://cdn.example.com/flower-kw.mp3' } } })
      } else {
        // Third musicUrl: upstream failure must become a status:false response.
        respond(req.requestKey, { error: null, response: { statusCode: 404, statusMessage: 'Not Found', headers: {}, body: 'Not Found' } })
      }
    }))
  }
  t.after(() => { log.emit = originalEmit })

  runtime.loadScript({ id: 'user_api_029_1798336589675', name: '野花🌷', description: '', version: '1', author: '', homepage: '', script })
  await log.waitFor(() => log.actions('init').length >= 1, { label: '野花 init', timeout: 10000 })
  const init = JSON.parse(log.actions('init')[0].data)
  assert.equal(log.actions('init')[0].errorMessage, undefined)
  assert.equal(init.status, true)
  assert.deepEqual(init.info.sources, {
    kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
    kg: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
    tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
    wy: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
    mg: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
  })
  assert.ok(log.logs().some((e) => e.log === 'Preload finished.'))
  assert.deepEqual(log.logs().filter((e) => e.type === 'error'), [])

  const sendMusicUrl = (key, source, musicInfo) => runtime.sendAction('request', JSON.stringify({
    requestKey: key,
    data: { source, action: 'musicUrl', info: { type: '128k', musicInfo } },
  }))
  sendMusicUrl('app__wy', 'wy', { name: '晴天', singer: '周杰伦', songmid: '186016' })
  await log.waitFor(() => log.actions('response').some((e) => JSON.parse(e.data).requestKey === 'app__wy'), { label: 'wy response', timeout: 8000 })
  assert.equal(upstreamRequests.length, 1)
  assert.equal(upstreamRequests[0].url, 'http://97.64.37.235/flower/v1/url/wy/186016/128k')
  assert.equal(upstreamRequests[0].options.method, 'GET')
  assert.equal(upstreamRequests[0].options.headers['User-Agent'], 'lx-music/mobile')
  assert.equal(upstreamRequests[0].options.headers.ver, '2.0.0')
  assert.equal(upstreamRequests[0].options.headers['source-ver'], '1')
  // 野花 sends the request "tag" as the hex-encoded JSON of the URL's numeric
  // fragments + quality (built with lx.utils.buffer + JSON, inside QuickJS).
  assert.equal(Buffer.from(upstreamRequests[0].options.headers.tag, 'hex').toString('utf8'), '[\n "186016",\n "128k"\n]')
  const wyResponse = JSON.parse(log.actions('response').find((e) => JSON.parse(e.data).requestKey === 'app__wy').data)
  assert.deepEqual(wyResponse, {
    requestKey: 'app__wy',
    status: true,
    result: { source: 'wy', action: 'musicUrl', data: { type: '128k', url: 'https://cdn.example.com/flower-wy.mp3' } },
  })

  // kw takes the song id from musicInfo.songmid; the upstream URL must use it.
  sendMusicUrl('app__kw', 'kw', { name: '测试', singer: '测试', songmid: '228908' })
  await log.waitFor(() => log.actions('response').some((e) => JSON.parse(e.data).requestKey === 'app__kw'), { label: 'kw response', timeout: 8000 })
  assert.equal(upstreamRequests[1].url, 'http://97.64.37.235/flower/v1/url/kw/228908/128k')
  const kwResponse = JSON.parse(log.actions('response').find((e) => JSON.parse(e.data).requestKey === 'app__kw').data)
  assert.equal(kwResponse.status, true)
  assert.equal(kwResponse.result.data.url, 'https://cdn.example.com/flower-kw.mp3')

  // mg takes the id from musicInfo.copyrightId; a 404 upstream becomes status:false.
  sendMusicUrl('app__mg', 'mg', { name: '测试', singer: '测试', copyrightId: '60054701923' })
  await log.waitFor(() => log.actions('response').some((e) => JSON.parse(e.data).requestKey === 'app__mg'), { label: 'mg response', timeout: 8000 })
  assert.equal(upstreamRequests[2].url, 'http://97.64.37.235/flower/v1/url/mg/60054701923/128k')
  const mgResponse = JSON.parse(log.actions('response').find((e) => JSON.parse(e.data).requestKey === 'app__mg').data)
  assert.equal(mgResponse.requestKey, 'app__mg')
  assert.equal(mgResponse.status, false)
  assert.equal(typeof mgResponse.errorMessage, 'string')

  await Promise.allSettled(pending)
  await sleep(30)
  assert.equal(log.actions('init').length, 1)
  assert.deepEqual(log.logs().filter((e) => e.type === 'error'), [])
})

test('generated QuickJS bundle is fresh, self-contained and ES2017-parseable', async () => {
  const fresh = await buildQuickJSBundle({ write: false })
  const onDisk = fs.readFileSync(QUICKJS_GENERATED_PATH, 'utf8')
  assert.equal(onDisk, fresh.code, 'generated/quickjs-runtime.generated.cjs is stale; run `node windows/web/runtime/user-api/build-quickjs.mjs`')
  assert.ok(onDisk.startsWith('/* AUTO-GENERATED FILE - DO NOT EDIT.'))
  assert.ok(onDisk.includes('__LXQuickJS__'))
  // ES2017: EdgeHTML 18 parses it; the legacy eval engine is chosen at runtime
  // on EdgeHTML 15 (no WebAssembly), so no newer syntax may leak in.
  assert.doesNotThrow(() => acorn.parse(onDisk, { ecmaVersion: 2017, sourceType: 'script' }))
  // Local-only wasm: inlined base64, no fetch/require of external assets and no
  // BigInt typed-array constructors (absent in EdgeHTML 18).
  assert.ok(onDisk.length > 600000, 'wasm payload missing from the bundle')
  assert.ok(!/\bimport\.meta\b/.test(onDisk), 'import.meta is not available in a classic Blob-URL worker')
  assert.ok(!/\brequire\s*\(/.test(onDisk), 'bundle must not require node modules')
  assert.ok(!/BigInt64Array|BigUint64Array/.test(onDisk), 'EdgeHTML 18 has no BigInt typed arrays')
  assert.ok(!/node:fs/.test(onDisk))
  // The assembled sandbox embeds the bundle between crypto and the bootstrap.
  assert.ok(sandboxSource.includes(onDisk))
})
