/**
 * F-17: 播放器初始化失败后必须复位 isIniting，并且后续可以重试；
 * 并发/重复调用共享同一个 in-flight Promise，而不是直接返回成功。
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const INDEX_FILE = path.join(ROOT, 'src/plugins/player/index.ts')

const calls = []
let setupImpl = async() => {}
let updateOptionsImpl = async() => {}
let migrateImpl = async() => {}

const pluginUtils = {
  migratePlayerCache: (...args) => migrateImpl(...args),
  updateOptions: (...args) => updateOptionsImpl(...args),
  setVolume: async(volume) => { calls.push(['setVolume', volume]) },
  setPlaybackRate: async(rate) => { calls.push(['setPlaybackRate', rate]) },
  setResource: async() => {},
  setPause: async() => {},
  setPlay: async() => {},
  setCurrentTime: async() => {},
  getDuration: async() => 0,
  setStop: async() => {},
  resetPlay: async() => {},
  getPosition: async() => 0,
  updateMetaData: async() => {},
  onStateChange: async() => () => {},
  isEmpty: () => true,
  useBufferProgress: () => 0,
  initTrackInfo: async() => {},
}

const trackPlayer = {
  setupPlayer: (...args) => {
    calls.push(['setupPlayer', args[0]])
    return setupImpl(...args)
  },
}

const originalLoad = Module._load
Module._load = function(request, parent, isMain) {
  if (request === 'react-native-track-player') return { __esModule: true, default: trackPlayer }
  if (request === './utils' && parent && parent.filename === INDEX_FILE) return pluginUtils
  return originalLoad.call(this, request, parent, isMain)
}

require.extensions['.ts'] = function(module, filename) {
  const source = fs.readFileSync(filename, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename,
  }).outputText
  module._compile(output, filename)
}

global.lx = { playerStatus: { isIniting: false, isInitialized: false } }

const plugin = require(INDEX_FILE)

const options = {
  volume: 0.8,
  playRate: 1,
  cacheSize: 128,
  isHandleAudioFocus: true,
  isEnableAudioOffload: false,
}
const tick = () => new Promise(resolve => setImmediate(resolve))

function reset() {
  calls.length = 0
  global.lx.playerStatus.isIniting = false
  global.lx.playerStatus.isInitialized = false
  setupImpl = async() => {}
  updateOptionsImpl = async() => {}
  migrateImpl = async() => {}
}

test('F-17: setupPlayer failure resets isIniting and allows a later retry', async() => {
  reset()
  setupImpl = async() => { throw new Error('setup boom') }
  await assert.rejects(() => plugin.initial(options), /setup boom/)
  assert.equal(global.lx.playerStatus.isIniting, false, '失败后 isIniting 必须复位')
  assert.equal(global.lx.playerStatus.isInitialized, false)
  assert.equal(plugin.isInitialized(), false)

  // 后续重试能够真正再次调用 setupPlayer 并成功
  setupImpl = async() => {}
  await plugin.initial(options)
  assert.equal(global.lx.playerStatus.isIniting, false)
  assert.equal(global.lx.playerStatus.isInitialized, true)
  assert.equal(calls.filter(([name]) => name === 'setupPlayer').length, 2, '失败后再次点播必须重试 setupPlayer')
})

test('F-17: migratePlayerCache failure does not block player setup', async() => {
  reset()
  migrateImpl = async() => { throw new Error('migrate boom') }
  // 缓存迁移失败只是告警：播放器仍必须完成 setup，否则用户会完全无法播放
  await plugin.initial(options)
  assert.equal(global.lx.playerStatus.isIniting, false)
  assert.equal(global.lx.playerStatus.isInitialized, true)
  assert.equal(calls.filter(([name]) => name === 'setupPlayer').length, 1)
  assert.equal(calls.filter(([name]) => name === 'setVolume').length, 1)
})

test('F-17: concurrent initial() calls share one in-flight promise and one setupPlayer', async() => {
  reset()
  let resolveSetup
  setupImpl = () => new Promise(resolve => { resolveSetup = resolve })
  const first = plugin.initial(options)
  const second = plugin.initial(options)
  const third = plugin.initial(options)
  await tick()
  assert.equal(calls.filter(([name]) => name === 'setupPlayer').length, 1, '初始化进行中不应重复 setupPlayer')
  assert.equal(global.lx.playerStatus.isIniting, true)
  let settled = 0
  void first.then(() => { settled++ })
  void second.then(() => { settled++ })
  void third.then(() => { settled++ })
  await tick()
  assert.equal(settled, 0, '在 setupPlayer 完成前调用方必须继续等待，而不是被当成已初始化直接返回')
  resolveSetup()
  await Promise.all([first, second, third])
  assert.equal(settled, 3)
  assert.equal(global.lx.playerStatus.isIniting, false)
  assert.equal(global.lx.playerStatus.isInitialized, true)
  assert.equal(calls.filter(([name]) => name === 'setupPlayer').length, 1)
  assert.equal(calls.filter(([name]) => name === 'setVolume').length, 1)
})

test('F-17: in-flight failure rejects all waiters and resets state', async() => {
  reset()
  let rejectSetup
  setupImpl = () => new Promise((resolve, reject) => { rejectSetup = reject })
  const first = plugin.initial(options)
  const second = plugin.initial(options)
  await tick()
  assert.equal(calls.filter(([name]) => name === 'setupPlayer').length, 1)
  rejectSetup(new Error('init failed'))
  await assert.rejects(() => first, /init failed/)
  await assert.rejects(() => second, /init failed/)
  assert.equal(global.lx.playerStatus.isIniting, false)
  assert.equal(global.lx.playerStatus.isInitialized, false)
})

test('F-17: option failure after setupPlayer keeps the player initialized and does not reject', async() => {
  reset()
  updateOptionsImpl = async() => { throw new Error('options boom') }
  await plugin.initial(options)
  assert.equal(global.lx.playerStatus.isIniting, false)
  assert.equal(global.lx.playerStatus.isInitialized, true, '已建立播放器后附加选项失败不应导致下次重复 setupPlayer')
  await plugin.initial(options)
  assert.equal(calls.filter(([name]) => name === 'setupPlayer').length, 1)
})
