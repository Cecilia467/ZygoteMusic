const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const ts = require('typescript')

const filename = path.resolve(__dirname, '../src/utils/nativeModules/utils.ts')
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText

const eventName = 'system-bar-insets-changed'
const insets = { left: 4, right: 5, bottom: 12, statusBarTop: 24, stableStatusBarTop: 24, cutoutTop: 0 }
const flush = () => new Promise(resolve => setImmediate(resolve))

function setup(getSystemBarInsets, { os = 'android', currentHeight = 42 } = {}) {
  const nativeEvents = new EventEmitter()
  const appEvents = new EventEmitter()
  const addListener = (emitter, event, listener) => {
    emitter.on(event, listener)
    return { remove: () => emitter.off(event, listener) }
  }
  const reactNative = {
    AppState: { addEventListener: (event, listener) => addListener(appEvents, event, listener) },
    NativeEventEmitter: class {
      addListener(event, listener) { return addListener(nativeEvents, event, listener) }
    },
    NativeModules: { UtilsModule: { getSystemBarInsets } },
    Platform: { OS: os },
    StatusBar: { currentHeight },
  }
  const exports = {}
  vm.runInNewContext(compiled, { exports, require: name => {
    assert.equal(name, 'react-native')
    return reactNative
  } }, { filename })
  return { ...exports, nativeEvents, appEvents }
}

test('visible and stable heights follow native updates while respecting display cutouts', async() => {
  const api = setup(async() => insets)
  const read = keep => api.getStatusBarPadding(api.getLatestSystemBarInsets(), keep)
  const remove = api.subscribeSystemBarInsets(() => {})
  assert.equal(read(false), 42)
  await flush()
  assert.equal(read(false), 24)
  api.nativeEvents.emit(eventName, { ...insets, statusBarTop: 0 })
  assert.equal(read(false), 0)
  assert.equal(read(true), 24)
  api.nativeEvents.emit(eventName, { ...insets, statusBarTop: 0, stableStatusBarTop: 12, cutoutTop: 16 })
  assert.equal(read(false), 16)
  assert.equal(read(true), 16)
  api.nativeEvents.emit(eventName, { ...insets, statusBarTop: 0, stableStatusBarTop: 12 })
  assert.equal(read(true), 12)
  remove()
})

test('latest native event wins over pending snapshots and unavailable data', async() => {
  let resolveRequest
  const api = setup(() => new Promise(resolve => { resolveRequest = resolve }))
  let updates = 0
  const removeFirst = api.subscribeSystemBarInsets(() => { updates++ })
  const removeSecond = api.subscribeSystemBarInsets(() => {})
  assert.equal(api.nativeEvents.listenerCount(eventName), 1)
  api.nativeEvents.emit(eventName, { ...insets, statusBarTop: 0 })
  const snapshot = api.getLatestSystemBarInsets()
  resolveRequest({ ...insets, statusBarTop: 24 })
  await flush()
  api.appEvents.emit('change', 'active')
  resolveRequest(null)
  await flush()
  assert.equal(api.getLatestSystemBarInsets(), snapshot)
  assert.equal(updates, 1)
  removeFirst()
  assert.equal(api.nativeEvents.listenerCount(eventName), 1)
  removeSecond()
  assert.equal(api.nativeEvents.listenerCount(eventName), 0)
  assert.equal(api.appEvents.listenerCount('change'), 0)
})

test('negative insets are clamped and malformed values preserve prior padding', async() => {
  const api = setup(async() => insets)
  const remove = api.subscribeSystemBarInsets(() => {})
  await flush()
  api.nativeEvents.emit(eventName, {
    ...insets,
    left: -5,
    right: Infinity,
    bottom: NaN,
    statusBarTop: null,
    stableStatusBarTop: '99',
    cutoutTop: 0,
  })
  assert.deepEqual({ ...api.getLatestSystemBarInsets() }, { ...insets, left: 0 })
  remove()
})

test('iOS exposes zero JS padding and never calls the Android bridge', async() => {
  let calls = 0
  const api = setup(async() => { calls++; return insets }, { os: 'ios' })
  const remove = api.subscribeSystemBarInsets(() => {})
  assert.equal(await api.getSystemBarInsets(), null)
  assert.equal(api.getStatusBarPadding(api.getLatestSystemBarInsets(), true), 0)
  assert.equal(calls, 0)
  assert.equal(api.nativeEvents.listenerCount(eventName), 0)
  remove()
})
