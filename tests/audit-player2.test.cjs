/**
 * 第二轮播放器审计回归测试（PL2-01..PL2-45 / UI2-04 / UI2-22 / TB2-04）。
 * 真实 TS 源码 + 依赖打桩，只读测试，不依赖 RN 运行时。
 */
/* eslint-disable n/no-deprecated-api */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const Module = require('node:module')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const tick = () => new Promise(resolve => setImmediate(resolve))
const flush = async() => {
  for (let i = 0; i < 8; i++) await tick()
}

function loadModule(relPath, stubs, globals = {}) {
  const filename = path.resolve(ROOT, relPath)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require(name) {
      if (Object.prototype.hasOwnProperty.call(stubs, name)) return stubs[name]
      throw new Error(`unexpected import: ${name} (from ${relPath})`)
    },
    console,
    ...globals,
  }, { filename })
  return module.exports
}

// ---------------------------------------------------------------------------
// A. player.ts 队列 / 随机缓存 / 暂停删除 / URL 取消
// ---------------------------------------------------------------------------
const timers = []
const resourceCalls = []
const setStopCalls = []
const setPauseCalls = []
const lyricCalls = []
const picCalls = []
const setting = {}
const lists = new Map()
const downloads = []
const dislikeInfo = { names: new Set(), musicNames: new Set(), singerNames: new Set() }
const state = {
  playMusicInfo: { listId: 'list', musicInfo: null, isTempPlay: false },
  playInfo: { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 },
  musicInfo: { id: null, pic: null, lrc: null, tlrc: null, rlrc: null, rawlrc: null, name: '', singer: '', album: '' },
  progress: { nowPlayTime: 0, maxPlayTime: 0, progress: 0 },
  isPlay: false,
  statusText: '',
  playedList: [],
  completedQueueIds: new Set(),
  tempPlayList: [],
  tempPlayAnchorTime: 0,
  loadErrorPicUrl: '',
}

let initialized = true
let initialImpl = async() => {}
let getMusicUrlImpl = async() => 'http://real'
let getRandomImpl = min => min
let setResourceImpl = async() => {}
let getLyricImpl = async() => ({ lyric: '[00:00.00]lrc', rawlrcInfo: { lyric: '[00:00.00]lrc' } })
let getPicImpl = async() => 'http://pic'

global.lx = { isPlayedStop: false, gettingUrlId: '', restorePlayInfo: null, playerStatus: { isInitialized: true, isIniting: false } }
global.i18n = { t: key => key }
global.app_event = new Proxy({}, { get: () => () => {} })
global.state_event = new Proxy({}, { get: () => () => {} })

const bt = {
  setTimeout: (fn, delay) => {
    timers.push({ fn, delay, cleared: false })
    return timers.length
  },
  clearTimeout: (id) => {
    const timer = timers[id - 1]
    if (timer) timer.cleared = true
  },
}

const playerStubs = {
  '@/plugins/player': {
    isInitialized: () => initialized,
    initial: (...args) => initialImpl(...args),
    isEmpty: () => true,
    setPause: async() => { setPauseCalls.push(1) },
    setPlay: async() => {},
    setStop: async() => { setStopCalls.push(1) },
    initTrackInfo: async() => {},
    setResource: (...args) => {
      resourceCalls.push(args)
      return setResourceImpl(...args)
    },
  },
  '@/core/player/playStatus': {
    setStatusText: val => { state.statusText = val },
    setIsPlay: val => { state.isPlay = val },
  },
  '@/store/player/state': { __esModule: true, default: state },
  '@/store/setting/state': { __esModule: true, default: { setting } },
  '@/store/download/state': { __esModule: true, default: { downloadList: downloads } },
  '@/utils/data': { getPlayInfo: async() => null },
  '@/utils/listManage': { getListMusicSync: id => lists.get(id) ?? [] },
  '@/utils': { arrPush: (arr, values) => arr.push(...values), arrUnshift: (arr, values) => arr.unshift(...values), formatPlayTime2: String },
  '@/store/dislikeList': { state: { dislikeInfo } },
  '@/core/music': {
    getMusicUrl: (...args) => getMusicUrlImpl(...args),
    getPicPath: (...args) => { picCalls.push(args); return getPicImpl(...args) },
    getLyricInfo: (...args) => { lyricCalls.push(args); return getLyricImpl(...args) },
  },
  '@/utils/message': { requestMsg: { fail: 'fail', timeout: 'timeout', cancelRequest: 'cancel', tooManyRequests: 'tooMany' } },
  '@/utils/common': { getRandom: (...args) => getRandomImpl(...args) },
  'react-native-background-timer': { __esModule: true, default: bt },
  '@/utils/tools': {
    checkNotificationPermission: async() => {},
    checkIgnoringBatteryOptimization: async() => {},
    debounceBackgroundTimer: (fn, delay) => {
      let timer = null
      return (...args) => {
        if (timer) bt.clearTimeout(timer)
        timer = bt.setTimeout(() => {
          timer = null
          fn(...args)
        }, delay)
      }
    },
  },
  '@/config/constant': { SPLIT_CHAR: { DISLIKE_NAME: '@', DISLIKE_NAME_ALIAS: '#' }, LIST_IDS: { LOVE: 'love', DOWNLOAD: 'download', DEFAULT: 'default', TEMP: 'temp' } },
  '@/core/list': {
    addListMusics: async() => {},
    removeListMusics: async(id, ids) => {
      const list = lists.get(id) ?? []
      lists.set(id, list.filter(item => !ids.includes(item.id)))
    },
  },
  '@/core/dislikeList': { addDislikeInfo: async() => {} },
}

const originalLoad = Module._load
Module._load = function(request, parent, isMain) {
  if (request === './state' && parent && parent.filename === path.join(ROOT, 'src/store/player/action.ts')) return playerStubs['@/store/player/state']
  if (Object.prototype.hasOwnProperty.call(playerStubs, request)) return playerStubs[request]
  if (request.startsWith('@/')) request = path.join(ROOT, 'src', request.slice(2))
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

const player = require(path.join(ROOT, 'src/core/player/player.ts'))
const playInfo = require(path.join(ROOT, 'src/core/player/playInfo.ts'))
const playedStop = require(path.join(ROOT, 'src/core/player/playedStop.ts'))

const music = id => ({ id, name: id, singer: '', album: '', source: 'kw', meta: {}, interval: '03:00' })
const entry = (m, listId = 'list') => ({ musicInfo: m, listId, isTempPlay: false })

function resetPlayer() {
  timers.length = 0
  resourceCalls.length = 0
  setStopCalls.length = 0
  setPauseCalls.length = 0
  lyricCalls.length = 0
  picCalls.length = 0
  lists.clear()
  downloads.length = 0
  for (const key of Object.keys(setting)) delete setting[key]
  dislikeInfo.names.clear()
  dislikeInfo.musicNames.clear()
  dislikeInfo.singerNames.clear()
  state.playMusicInfo = { listId: 'list', musicInfo: null, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  state.musicInfo = { id: null, pic: null, lrc: null, tlrc: null, rlrc: null, rawlrc: null, name: '', singer: '', album: '' }
  state.playedList = []
  state.completedQueueIds = new Set()
  state.tempPlayList = []
  state.tempPlayAnchorTime = 0
  state.statusText = ''
  state.isPlay = false
  state.progress = { nowPlayTime: 0, maxPlayTime: 0, progress: 0 }
  state.loadErrorPicUrl = ''
  global.lx.isPlayedStop = false
  global.lx.gettingUrlId = ''
  global.lx.restorePlayInfo = null
  initialized = true
  initialImpl = async() => {}
  getMusicUrlImpl = async() => 'http://real'
  getRandomImpl = min => min
  setResourceImpl = async() => {}
  getLyricImpl = async() => ({ lyric: '[00:00.00]lrc', rawlrcInfo: { lyric: '[00:00.00]lrc' } })
  getPicImpl = async() => 'http://pic'
  player.resetRandomNextMusicInfo()
}

test('PL2-01: auto-clean + singleLoop advances away from a disliked current song', async() => {
  for (const autoClean of [false, true]) {
    resetPlayer()
    const [a, b] = ['a', 'b'].map(music)
    lists.set('list', [a, b])
    setting['player.togglePlayMethod'] = 'singleLoop'
    setting['player.isAutoCleanPlayedList'] = autoClean
    state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
    state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
    dislikeInfo.musicNames.add('a')
    await player.finishCurrentTrack()
    await flush()
    assert.equal(state.playMusicInfo.musicInfo.id, 'b', `autoClean=${autoClean}: disliked song must not repeat forever`)
  }
  // 手动不喜欢路径：dislikeMusic 后 playNext(true) 同样应前进
  resetPlayer()
  const [a, b] = ['a', 'b'].map(music)
  lists.set('list', [a, b])
  setting['player.togglePlayMethod'] = 'singleLoop'
  setting['player.isAutoCleanPlayedList'] = true
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  dislikeInfo.musicNames.add('a')
  await player.playNext(true)
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 'b')
})

test('PL2-04: deleting the current song together with earlier songs keeps the immediate successor', async() => {
  resetPlayer()
  const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(music)
  lists.set('list', [a, b, c, d, e])
  setting['player.togglePlayMethod'] = 'listLoop'
  state.playMusicInfo = { listId: 'list', musicInfo: c, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 2, playerPlayIndex: 2 }
  state.isPlay = true
  // 先让 getPlayIndex 记录旧队列快照
  playInfo.updatePlayIndex()
  // 同删 a 与当前 c：原后继是 d
  lists.set('list', [b, d, e])
  const info = playInfo.updatePlayIndex()
  assert.equal(info.playIndex, -1)
  assert.equal(info.playerPlayIndex, 0, 'anchor must be b (index 0), not d')
  await player.playNext(true)
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 'd')
})

test('PL2-05: stale random next cache cannot play a removed or disliked song', async() => {
  // 删除预加载的下一首
  resetPlayer()
  let [a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('list', [a, b, c])
  setting['player.togglePlayMethod'] = 'random'
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  state.playedList = [entry(a)]
  const preloaded = await player.getNextPlayMusicInfo()
  assert.equal(preloaded.musicInfo.id, 'b')
  lists.set('list', [a, c])
  await player.playNext(true)
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 'c')

  // 把预加载的下一首加入不喜欢
  resetPlayer()
  ;[a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('list', [a, b, c])
  setting['player.togglePlayMethod'] = 'random'
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  state.playedList = [entry(a)]
  assert.equal((await player.getNextPlayMusicInfo()).musicInfo.id, 'b')
  dislikeInfo.musicNames.add('b')
  await player.playNext(true)
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 'c')
})

test('PL2-02/03: paused removal without a successor clears the removed selection; resume reloads lyrics and artwork', async() => {
  // 无下一首：清空选择
  resetPlayer()
  const [a, b] = ['a', 'b'].map(music)
  lists.set('list', [a])
  setting['player.togglePlayMethod'] = 'list'
  state.playMusicInfo = { listId: 'list', musicInfo: b, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: -1, playerPlayIndex: 0 }
  player.play()
  await flush()
  assert.equal(state.playMusicInfo.musicInfo, null, 'removed selection must not be resumed')
  assert.equal(resourceCalls.length, 0)

  // 有下一首：play() 补加载歌词/封面
  resetPlayer()
  const [c, d] = ['c', 'd'].map(music)
  lists.set('list', [c, d])
  state.playMusicInfo = { listId: 'list', musicInfo: d, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 1, playerPlayIndex: 1 }
  state.musicInfo.id = 'd'
  state.musicInfo.lrc = null
  state.musicInfo.pic = null
  player.play()
  await flush()
  assert.equal(lyricCalls.length, 1, 'resume must reload lyrics')
  assert.equal(picCalls.length, 1, 'resume must reload artwork')
  assert.equal(resourceCalls.length, 1)
})

test('PL2-06: failed player init clears restorePlayInfo so a later selection is not hijacked', async() => {
  resetPlayer()
  const [a, b] = ['a', 'b'].map(music)
  lists.set('list', [a, b])
  setting['player.togglePlayMethod'] = 'listLoop'
  setting['player.isSavePlayTime'] = true
  global.lx.restorePlayInfo = { listId: 'list', index: 0, time: 90, maxTime: 180 }
  initialized = false
  initialImpl = async() => { throw new Error('setup failed') }
  await player.playList('list', 0)
  await flush()
  assert.equal(global.lx.restorePlayInfo, null, 'failed init must clear stale restore info')
  assert.equal(state.playMusicInfo.musicInfo.id, 'a')

  // 初始化恢复后点播 b：应立即装载并起播 b，而不是恢复分支
  initialized = true
  initialImpl = async() => { initialized = true }
  await player.playList('list', 1)
  await flush()
  const debounceTimer = timers.find(t => t.delay === 200 && !t.cleared)
  assert.ok(debounceTimer, 'play should schedule URL loading')
  debounceTimer.cleared = true
  debounceTimer.fn()
  await flush()
  assert.equal(resourceCalls.length, 1)
  assert.equal(resourceCalls[0][0].id, 'b')
  assert.equal(state.progress.nowPlayTime, 0, 'must not apply the old saved time to a new song')
})

test('PL2-15/PL2-27: pause cancels in-flight URL loading and stale load timeouts are cleared', async() => {
  resetPlayer()
  const a = music('a')
  lists.set('list', [a])
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  let resolveUrl
  getMusicUrlImpl = () => new Promise(resolve => { resolveUrl = resolve })
  const pending = player.setMusicUrl(a)
  await tick()
  await player.pause()
  resolveUrl('http://a')
  await pending
  await flush()
  assert.equal(resourceCalls.length, 0, 'URL resolved after pause must not be loaded/played')
  assert.equal(global.lx.gettingUrlId, '')
  const loadTimer = timers.find(t => t.delay === 100000)
  assert.ok(loadTimer && loadTimer.cleared, 'pause must clear the 100s load watchdog')

  // setResource 期间暂停：装载完成后必须重新暂停，不能自动起播
  resetPlayer()
  const b = music('b')
  lists.set('list', [b])
  state.playMusicInfo = { listId: 'list', musicInfo: b, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  let resolveResource
  setResourceImpl = () => new Promise(resolve => { resolveResource = resolve })
  const loading = player.setMusicUrl(b)
  await flush()
  assert.equal(resourceCalls.length, 1)
  await player.pause()
  resolveResource()
  await loading
  await flush()
  assert.ok(setPauseCalls.length >= 2, 'must pause again after a stale load finishes')
})

test('PL2-12: clearing played-stop state notifies timeout-exit subscribers', async() => {
  resetPlayer()
  const [a] = [music('a')]
  lists.set('list', [a])
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  global.lx.isPlayedStop = true
  const events = []
  const unsubscribe = playedStop.subscribePlayedStop(value => { events.push(value) })
  try {
    await player.playList('list', 0)
    await flush()
    assert.equal(global.lx.isPlayedStop, false)
    assert.deepEqual(events, [false])
  } finally {
    unsubscribe()
  }
})

test('PL2-27: a URL request settled while waiting for timeout-exit clears the 100s watchdog', async() => {
  resetPlayer()
  const a = music('a')
  lists.set('list', [a])
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  let resolveUrl
  getMusicUrlImpl = () => new Promise(resolve => { resolveUrl = resolve })
  global.lx.isPlayedStop = true
  const pending = player.setMusicUrl(a)
  await tick()
  resolveUrl('http://a')
  await pending
  await flush()
  const loadTimer = timers.find(t => t.delay === 100000)
  assert.ok(loadTimer && loadTimer.cleared, 'cancelled request must clear its 100s load watchdog')
})

// ---------------------------------------------------------------------------
// B. playerEvent.ts（PL2-19）
// ---------------------------------------------------------------------------
test('PL2-19: playback error while waiting for timeout-exit requests exit instead of stalling', () => {
  const appEvent = new EventEmitter()
  const calls = { exit: 0, playNext: 0, setMusicUrl: 0 }
  const lx = { isPlayedStop: true }
  const state = { isPlay: false, musicInfo: { id: 'a' }, playMusicInfo: { musicInfo: { id: 'a' } } }
  const btStub = { setTimeout: () => 1, clearTimeout: () => {} }
  const mod = loadModule('src/core/init/player/playerEvent.ts', {
    '@/core/player/player': {
      playNext: () => { calls.playNext++ },
      setMusicUrl: () => { calls.setMusicUrl++ },
    },
    '@/core/player/playStatus': { setStatusText: () => {} },
    '@/core/player/timeoutExit': { exitForTimeout: () => { calls.exit++ } },
    '@/plugins/player': { getPosition: async() => 0, isEmpty: () => true, setStop: async() => {} },
    '@/utils/tools': { isActive: () => true },
    'react-native-background-timer': { __esModule: true, default: btStub },
    '@/store/player/state': { __esModule: true, default: state },
    '@/core/player/progress': { setNowPlayTime: () => {} },
  }, { global: { lx, app_event: appEvent, i18n: { t: key => key } } })
  mod.default()
  appEvent.emit('playerError')
  assert.equal(calls.exit, 1)
  assert.equal(calls.playNext, 0)
  assert.equal(calls.setMusicUrl, 0)
})

// ---------------------------------------------------------------------------
// C. watchList.ts（PL2-02 / PL2-14）
// ---------------------------------------------------------------------------
function createWatchListHarness(overrides = {}) {
  const appEvent = new EventEmitter()
  const calls = { playNext: 0, setPlayMusicInfo: [], setStop: 0 }
  const setting = { 'player.isAutoCleanPlayedList': false, ...(overrides.setting ?? {}) }
  const state = {
    isPlay: false,
    playInfo: { playerListId: 'list', playIndex: 0 },
    playMusicInfo: { listId: 'list', musicInfo: { id: 'a' }, isTempPlay: false },
    ...(overrides.state ?? {}),
  }
  const mod = loadModule('src/core/init/player/watchList.ts', {
    '@/core/player/player': {
      playNext: () => { calls.playNext++; return Promise.resolve() },
      getNextPlayMusicInfo: async() => overrides.next ?? null,
      resetRandomNextMusicInfo: () => {},
    },
    '@/core/player/playInfo': {
      updatePlayIndex: () => ({ playIndex: -1 }),
      setPlayMusicInfo: (...args) => { calls.setPlayMusicInfo.push(args) },
    },
    '@/core/player/tempPlayList': { removeTempPlayList: () => {} },
    '@/plugins/player': { setStop: async() => { calls.setStop++ } },
    '@/utils/tools': { throttleBackgroundTimer: fn => (...args) => { fn(...args) } },
    '@/store/player/state': { __esModule: true, default: state },
    '@/store/setting/state': { __esModule: true, default: { setting } },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default' } },
  }, { global: { app_event: appEvent } })
  mod.default()
  return { appEvent, calls, state, setting }
}

test('PL2-02: removing the current song while paused and no successor exists clears selection and stops', async() => {
  const h = createWatchListHarness()
  h.appEvent.emit('myListMusicUpdate', ['list'])
  await flush()
  assert.deepEqual(h.calls.setPlayMusicInfo.at(-1), [null, null])
  assert.equal(h.calls.setStop, 1)
  assert.equal(h.calls.playNext, 0)
})

test('PL2-14: deleting the playing list in auto-clean mode stops instead of playing a removed song', async() => {
  const h = createWatchListHarness({
    setting: { 'player.isAutoCleanPlayedList': true },
    state: { isPlay: true },
  })
  h.appEvent.emit('myListMusicUpdate', ['list'])
  await flush()
  assert.equal(h.calls.playNext, 1)
  assert.deepEqual(h.calls.setPlayMusicInfo.at(-1), [null, null])
  assert.equal(h.calls.setStop, 1)
})

test('PL2-14: exhausted auto-clean trial list keeps its final selection', async() => {
  const h = createWatchListHarness({
    setting: { 'player.isAutoCleanPlayedList': true },
    state: {
      isPlay: false,
      playInfo: { playerListId: 'default', playIndex: 0 },
      playMusicInfo: { listId: 'default', musicInfo: { id: 'a' }, isTempPlay: false },
    },
  })
  h.appEvent.emit('myListMusicUpdate', ['default'])
  await flush()
  assert.equal(h.calls.setPlayMusicInfo.length, 0)
  assert.equal(h.calls.setStop, 0)
})

// ---------------------------------------------------------------------------
// D. playList.ts（PL2-18 / PL2-44 / TB2-04）
// ---------------------------------------------------------------------------
function createPlayListHarness() {
  const timers = []
  const metas = []
  const setting = { 'player.isShowNotificationImage': true, 'player.isShowBluetoothFullLyric': false, 'player.isShowBluetoothLyric': false }
  const playerState = { musicInfo: { id: null, pic: null, lrc: null }, lastLyric: undefined, loadErrorPicUrl: '' }
  const queue = []
  const tp = {
    add: async(tracks) => { queue.push(...tracks) },
    getQueue: async() => queue,
    skip: async() => {},
    pause: async() => {},
    play: async() => {},
    seekTo: async() => {},
    remove: async() => {},
    getDuration: async() => 180,
    getCurrentTrack: async() => 0,
    getTrack: async(index) => queue[index],
    getState: async() => 'playing',
    updateNowPlayingMetadata: async(meta, isPlaying) => {
      metas.push({ title: meta.title, artwork: meta.artwork, isPlaying, duration: meta.duration })
    },
  }
  const bt = {
    setTimeout: (fn, delay) => {
      timers.push({ fn, delay, cleared: false })
      return timers.length
    },
    clearTimeout: (id) => {
      const timer = timers[id - 1]
      if (timer) timer.cleared = true
    },
  }
  const mod = loadModule('src/plugins/player/playList.ts', {
    'react-native-track-player': { __esModule: true, default: tp },
    'react-native-background-timer': { __esModule: true, default: bt },
    '@/config': { defaultUrl: 'default-url' },
    '@/store/setting/state': { __esModule: true, default: { setting } },
    '@/store/player/state': { __esModule: true, default: playerState },
    '@/utils/musicSdk/bili/headers': { BILI_USER_AGENT: 'ua' },
  }, { global: { lx: { playerTrackId: '' } } })
  return {
    mod,
    metas,
    playerState,
    setting,
    fireTimers() {
      for (const timer of timers) {
        if (!timer.cleared) {
          timer.cleared = true
          timer.fn()
        }
      }
    },
  }
}

const musicMeta = (id, pic = null) => ({ id, name: `Song ${id}`, singer: 'S', album: 'A', pic, lrc: null, tlrc: null, rlrc: null, rawlrc: null })

test('PL2-18: selecting a song while paused does not publish the previous track duration', async() => {
  const h = createPlayListHarness()
  const infoA = musicMeta('A', null)
  await h.mod.initTrackInfo({ id: 'A', name: 'Song A', singer: 'S', album: 'A', source: 'kw', meta: {} }, infoA)
  await flush()
  h.fireTimers()
  await flush()
  h.metas.length = 0

  const infoB = musicMeta('B', null)
  h.playerState.musicInfo = infoB
  await h.mod.updateMetaData(infoB, false, true)
  await flush()
  h.fireTimers()
  await flush()
  const last = h.metas.at(-1)
  assert.ok(last)
  assert.equal(last.title, 'Song B')
  assert.equal(last.duration, 0, 'paused selection must not inherit the old track duration')
})

test('PL2-44/TB2-04: failed artwork URL is never published to the notification', async() => {
  const h = createPlayListHarness()
  const info = musicMeta('A', 'coverA.jpg')
  h.playerState.musicInfo = info
  h.playerState.loadErrorPicUrl = 'coverA.jpg'
  h.mod.delayUpdateMusicInfo(info)
  await flush()
  h.fireTimers()
  await flush()
  const last = h.metas.at(-1)
  assert.ok(last)
  assert.equal(last.artwork, undefined)
})

// ---------------------------------------------------------------------------
// E. timeoutExit.ts（PL2-45）
// ---------------------------------------------------------------------------
test('PL2-45: starting a timeout exit immediately notifies subscribers with the new time', () => {
  const seen = []
  const lx = { isPlayedStop: false }
  const bt = { setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {} }
  const mod = loadModule('src/core/player/timeoutExit.ts', {
    react: { useEffect: () => {}, useState: value => [value, () => {}] },
    'react-native-background-timer': { __esModule: true, default: bt },
    '@/core/common': { exitApp: () => {} },
    '@/store/player/state': { __esModule: true, default: { isPlay: false } },
    '@/store/setting/state': { __esModule: true, default: { setting: { 'player.timeoutExitPlayed': false } } },
    './playedStop': {
      setPlayedStop: value => { lx.isPlayedStop = value },
      subscribePlayedStop: () => () => {},
    },
  }, {
    global: { lx, app_event: new Proxy({}, { get: () => () => {} }) },
    performance: { now: () => 0 },
    setInterval: () => 1,
    clearInterval: () => {},
  })
  const remove = mod.onTimeUpdate((time, isPlayedStop) => { seen.push({ time, isPlayedStop }) })
  assert.deepEqual(seen, [{ time: -1, isPlayedStop: false }])
  mod.startTimeoutExit(60)
  assert.equal(seen.at(-1).time, 60, 'start must publish the new countdown immediately')
  remove()
})

// ---------------------------------------------------------------------------
// F. init/player/lyric.ts（PL2-11 / PL2-24 / PL2-25 / PL2-26）
// ---------------------------------------------------------------------------
function createInitLyricHarness({ remoteImpl, settingOverrides = {} } = {}) {
  const appEvent = new EventEmitter()
  const stateEvent = new EventEmitter()
  const setting = {
    'player.isShowBluetoothLyric': true,
    'player.isShowBluetoothFullLyric': false,
    'player.isS2t': false,
    'player.playbackRate': 1,
    'player.isShowLyricTranslation': false,
    'player.isShowLyricRoma': false,
    'desktopLyric.enable': false,
    ...settingOverrides,
  }
  const playerState = {
    isPlay: true,
    musicInfo: { id: 'a', name: 'Song', singer: 'Singer', album: 'Album' },
    playMusicInfo: { musicInfo: { id: 'a' } },
  }
  const calls = { title: [], lastLyric: [], reload: 0, remote: [] }
  let lineHandler = null
  let remote = remoteImpl ?? (async() => {})
  const noop = () => {}
  const mod = loadModule('src/core/init/player/lyric.ts', {
    '@/core/lyric': {
      init: async() => {},
      toggleTranslation: async() => {},
      toggleRoma: async() => {},
      play: noop,
      pause: noop,
      clearLyric: noop,
      seek: noop,
      setLyric: async() => {},
      setPlaybackRate: async() => {},
    },
    '@/core/common': { updateSetting: value => Object.assign(setting, value) },
    '@/core/desktopLyric': {
      onDesktopLyricPositionChange: noop,
      showDesktopLyric: async() => {},
      onLyricLinePlay: handler => { lineHandler = handler; return noop },
      showRemoteLyric: async isSend => {
        calls.remote.push(isSend)
        return remote(isSend)
      },
    },
    '@/store/player/state': { __esModule: true, default: playerState },
    '@/store/setting/state': { __esModule: true, default: { setting } },
    '@/plugins/player/utils': { updateNowPlayingTitles: titles => { calls.title.push(titles) } },
    '@/core/player/playInfo': { setLastLyric: lrc => { calls.lastLyric.push(lrc) } },
    '@/core/player/player': { reloadLyrics: () => { calls.reload++ } },
  }, { global: { app_event: appEvent, state_event: stateEvent, lx: { gettingUrlId: '' } } })
  return {
    mod,
    appEvent,
    stateEvent,
    setting,
    playerState,
    calls,
    line: text => lineHandler({ text }),
  }
}

test('PL2-11/PL2-26: lyric line events are ignored after bluetooth lyric is disabled or selection is cleared', async() => {
  const h = createInitLyricHarness()
  await h.mod.default(h.setting)
  h.line('line 1')
  await flush()
  assert.equal(h.calls.lastLyric.at(-1), 'line 1')
  assert.equal(h.calls.title.at(-1).title, 'line 1')

  h.setting['player.isShowBluetoothLyric'] = false
  const titleCount = h.calls.title.length
  const lyricCount = h.calls.lastLyric.length
  h.line('late line')
  await flush()
  assert.equal(h.calls.title.length, titleCount, 'late event after disabling must not rewrite title')
  assert.equal(h.calls.lastLyric.length, lyricCount)

  h.setting['player.isShowBluetoothLyric'] = true
  h.playerState.playMusicInfo.musicInfo = null
  h.line('orphan line')
  await flush()
  assert.equal(h.calls.title.length, titleCount, 'empty selection must not publish empty title')
})

test('PL2-24: toggling simplified/traditional conversion reloads the current lyrics', async() => {
  const h = createInitLyricHarness()
  await h.mod.default(h.setting)
  h.stateEvent.emit('configUpdated', ['player.isS2t'])
  assert.equal(h.calls.reload, 1)
  h.stateEvent.emit('configUpdated', ['player.playbackRate'])
  assert.equal(h.calls.reload, 1)
})

test('PL2-25: startup failure of bluetooth lyric rolls back the native sender', async() => {
  const h = createInitLyricHarness({
    settingOverrides: { 'player.isShowBluetoothLyric': true },
    remoteImpl: async isSend => {
      if (isSend) throw new Error('native failed')
    },
  })
  await h.mod.default(h.setting)
  await flush()
  assert.deepEqual(h.calls.remote, [true, false], 'failed enable must roll back with showRemoteLyric(false)')
  assert.equal(h.setting['player.isShowBluetoothLyric'], false)
})

// ---------------------------------------------------------------------------
// G. plugins/lyric.ts（PL2-28 / PL2-29）
// ---------------------------------------------------------------------------
function createLyricPluginHarness() {
  let capturedSubscribe = null
  const instances = []
  let throwNext = false
  class FakeLyric {
    constructor(options) {
      if (throwNext) {
        throwNext = false
        throw new Error('lyric parser init failed')
      }
      this.options = options
      instances.push(this)
    }

    setLyric() {}

    play() {}

    pause() {}

    setPlaybackRate() {}
  }
  const mod = loadModule('src/plugins/lyric.ts', {
    react: {
      useSyncExternalStore(subscribe, getSnapshot) {
        capturedSubscribe = subscribe
        return getSnapshot()
      },
      useEffect: () => {},
      useState: value => [value, () => {}],
    },
    'lrc-file-parser': { __esModule: true, default: FakeLyric },
  })
  return {
    mod,
    instances,
    setThrowNext: value => { throwNext = value },
    getSubscribe: () => capturedSubscribe,
  }
}

test('PL2-28: one throwing lyric subscriber does not block the remaining subscribers', async() => {
  const h = createLyricPluginHarness()
  await h.mod.init()
  h.mod.useLrcPlay(true)
  const subscribe = h.getSubscribe()
  const good = []
  const removeBad = subscribe(() => { throw new Error('bad subscriber') })
  const removeGood = subscribe(() => { good.push(1) })
  h.instances[0].options.onPlay(1, 'line')
  assert.equal(good.length, 1)
  removeBad()
  removeGood()
})

test('PL2-29: a failed lyric parser construction can be retried', async() => {
  const h = createLyricPluginHarness()
  h.setThrowNext(true)
  await assert.rejects(h.mod.init())
  assert.equal(h.instances.length, 0)
  await h.mod.init()
  assert.equal(h.instances.length, 1, 'second init must construct the parser')
})

// ---------------------------------------------------------------------------
// H. useDrag.ts（PL2-33）
// ---------------------------------------------------------------------------
test('PL2-33: dragging before layout is measured is ignored instead of producing NaN/Infinity progress', () => {
  const progresses = []
  const dragStates = []
  const seeks = []
  const mod = loadModule('src/utils/hooks/useDrag.ts', {
    react: { useCallback: fn => fn, useRef: value => ({ current: value }) },
  })
  const api = mod.useDrag(p => seeks.push(p), d => dragStates.push(d), p => progresses.push(p))
  api.onDragStart(0, 0)
  api.onDrag(10)
  api.onDragEnd()
  api.onDragStart(0, 10)
  api.onDragEnd()
  assert.equal(progresses.length, 0, 'no invalid progress may be published')
  assert.equal(seeks.length, 0)
  assert.deepEqual(dragStates, [false, false])
})

// ---------------------------------------------------------------------------
// I. init/player/playInfo.ts（PL2-41）
// ---------------------------------------------------------------------------
test('PL2-41: restore failure is caught and does not reject startup init', async() => {
  const lx = { restorePlayInfo: null }
  const mod = loadModule('src/core/init/player/playInfo.ts', {
    '@/utils/data': { getPlayInfo: async() => { throw new Error('storage broken') } },
    '@/core/list': { getListMusics: async() => [] },
    '@/core/player/player': { playList: async() => {}, play: () => {} },
    '@/core/player/playInfo': { getList: () => [] },
    '@/config/constant': { LIST_IDS: { DOWNLOAD: 'download' } },
  }, { global: { lx }, console: { warn() {}, log() {}, error() {} } })
  await mod.default({})
  assert.equal(lx.restorePlayInfo, null)
})

// ---------------------------------------------------------------------------
// J. 静态回归（组件/设置/流程）
// ---------------------------------------------------------------------------
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('PL2-08/PL2-13: buffer progress keeps polling while Playing and progress resyncs on foreground', () => {
  const hook = read('src/plugins/player/hook.ts')
  assert.match(hook, /case State\.Playing:/)
  assert.match(hook, /stateGeneration !== generation/)
  assert.match(hook, /const startItv = \(\) =>/)
  const storeHook = read('src/store/player/hook.ts')
  assert.match(storeHook, /AppState\.addEventListener\('change'/)
  assert.match(storeHook, /nextState === 'active'\) update\(state\.progress\)/)
})

test('PL2-09/PL2-10/PL2-16/PL2-17: desktop lyric and lyric timeline handle paused loads and clock failures', () => {
  const lyric = read('src/core/lyric.ts')
  assert.match(lyric, /seekDesktopLyric\(Math\.max\(0, playerState\.progress\.nowPlayTime\) \* 1000\)/)
  assert.match(lyric, /const fallbackPlay = \(\) =>/)
  const desktop = read('src/core/desktopLyric.ts')
  assert.match(desktop, /else if \(lrc\) \{/)
  assert.match(desktop, /seek\(Math\.max\(0, playerState\.progress\.nowPlayTime\) \* 1000\)/)
  assert.match(desktop, /get lyric position failed/)
  const progress = read('src/core/init/player/playProgress.ts')
  assert.match(progress, /get position failed/)
})

test('PL2-30/PL2-31/UI2-22: lyric lists cancel first-set timers and clear PlayLine lines when lyrics disappear', () => {
  for (const file of ['src/screens/PlayDetail/Vertical/Lyric.tsx', 'src/screens/PlayDetail/Horizontal/Lyric.tsx']) {
    const source = read(file)
    assert.match(source, /const firstSetTimeoutRef = useRef<NodeJS\.Timeout \| null>\(null\)/, file)
    assert.match(source, /firstSetTimeoutRef\.current = setTimeout\(\(\) => \{/, file)
    assert.match(source, /if \(firstSetTimeoutRef\.current\) \{\s*clearTimeout\(firstSetTimeoutRef\.current\)/, file)
    assert.match(source, /playLineRef\.current\?\.updateLyricLines\(lyricLines\)\s*\n\s*if \(!flatListRef\.current\) return/, file)
    assert.match(source, /playLineRef\.current\?\.setVisible\(false\)/, file)
    assert.match(source, /scrollCancelRef\.current\(\)/, file)
  }
  const playLine = read('src/screens/PlayDetail/components/PlayLine.tsx')
  assert.match(playLine, /lineHeights: \[\.\.\.listLayoutInfo\.lineHeights\]/)
})

test('PL2-21/PL2-22/PL2-23/PL2-35/PL2-37/PL2-40/UI2-04/TB2-04: settings, cover, list watcher and comment button regressions', () => {
  assert.match(read('src/core/init/player/preloadNextMusic.ts'), /preloadMusicInfo\.preProgress = curTime/)
  assert.match(read('src/core/init/player/preloadNextMusic.ts'), /getNextPlayMusicInfo\(\{ clearPlayed: false \}\)/)
  assert.match(read('src/screens/Home/Views/Setting/settings/Player/IsShowBluetoothFullLyric.tsx'), /lyric: ''/)
  assert.match(read('src/core/init/player/playStatus.ts'), /player\.isShowNotificationImage/)
  assert.match(read('src/screens/PlayDetail/components/DesktopLyricBtn.tsx'), /toggle desktop lyric lock failed/)
  assert.match(read('src/screens/Home/Views/Setting/settings/LyricDesktop/IsLockLyric.tsx'), /toggle desktop lyric lock failed/)
  assert.match(read('src/screens/PlayDetail/components/Artwork.tsx'), /useComponentIds/)
  assert.match(read('src/core/init/player/watchList.ts'), /throttleBackgroundTimer\(\(\) => \{[\s\S]*?\}, 0\)/)
  assert.match(read('src/screens/PlayDetail/components/CommentBtn.tsx'), /if \(!current \|\| !source \|\| source === 'bili'\) return null/)
  const pic = read('src/components/player/PlayerBar/components/Pic.tsx')
  assert.doesNotMatch(pic, /setMusicInfo\(\{\s*pic: null,?\s*\}\)/)
  assert.match(pic, /global\.app_event\.picUpdated\(\)/)
  assert.match(read('src/plugins/player/playList.ts'), /mInfo\.pic !== failedArtworkUrl/)
})

test('PL2-11/PL2-24/PL2-25: bluetooth lyric setting is respected by the line handler and settings component awaits disable', () => {
  const initLyric = read('src/core/init/player/lyric.ts')
  assert.match(initLyric, /if \(!settingState\.setting\['player\.isShowBluetoothLyric'\]\) return/)
  assert.match(initLyric, /keys\.includes\('player\.isS2t'\)\) reloadLyrics\(\)/)
  assert.match(initLyric, /void showRemoteLyric\(false\)/)
  const setting = read('src/screens/Home/Views/Setting/settings/Player/IsShowBluetoothLyric.tsx')
  assert.match(setting, /await showRemoteLyric\(false\)/)
  assert.match(read('src/plugins/player/playList.ts'), /player\.isShowBluetoothLyric'\] \? playerState\.lastLyric : undefined/)
})
