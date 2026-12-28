/**
 * 播放器审计修复回归测试（PL-01..PL-26 中可单测的条目）。
 * 与 tests/flows-b-player.test.cjs 相同的加载方式：真实 TS 源码 + 依赖打桩。
 * 只读测试，不依赖 RN 运行时。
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
  for (let i = 0; i < 6; i++) await tick()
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
// A. player.ts 核心队列/定时器（PL-01/03/04/05/07/20/21）
// ---------------------------------------------------------------------------
const timers = []
const resourceCalls = []
const setStopCalls = []
const setting = {}
const lists = new Map()
const downloads = []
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
}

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

let getMusicUrlImpl = async() => 'http://real'
let getRandomImpl = (min) => min
let setResourceImpl = async() => {}

const playerStubs = {
  '@/plugins/player': {
    isInitialized: () => true,
    initial: async() => {},
    isEmpty: () => true,
    setPause: async() => {},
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
  '@/store/dislikeList': { state: { dislikeInfo: { names: new Set(), musicNames: new Set(), singerNames: new Set() } } },
  '@/core/music': {
    getMusicUrl: (...args) => getMusicUrlImpl(...args),
    getPicPath: async() => '',
    getLyricInfo: async() => ({ lyric: '', rawlrcInfo: { lyric: '' } }),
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
  '@/core/list': { addListMusics: async() => {}, removeListMusics: async() => {} },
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

const music = id => ({ id, name: id, singer: '', album: '', source: 'kw', meta: {}, interval: '03:00' })
const entry = (m, listId = 'list') => ({ musicInfo: m, listId, isTempPlay: false })

function reset() {
  timers.length = 0
  resourceCalls.length = 0
  setStopCalls.length = 0
  lists.clear()
  downloads.length = 0
  for (const key of Object.keys(setting)) delete setting[key]
  state.playMusicInfo = { listId: 'list', musicInfo: null, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  state.playedList = []
  state.completedQueueIds = new Set()
  state.tempPlayList = []
  state.statusText = ''
  state.isPlay = false
  state.musicInfo.id = null
  state.progress.nowPlayTime = 0
  global.lx.isPlayedStop = false
  global.lx.gettingUrlId = ''
  global.lx.restorePlayInfo = null
  getMusicUrlImpl = async() => 'http://real'
  getRandomImpl = (min) => min
  setResourceImpl = async() => {}
  player.resetRandomNextMusicInfo()
}

test('PL-01: successful manual resume after a URL failure cancels the pending 5s auto-next', async() => {
  reset()
  const [a, b] = ['a', 'b'].map(music)
  lists.set('list', [a, b])
  setting['player.togglePlayMethod'] = 'listLoop'
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  let fail = true
  getMusicUrlImpl = async() => {
    if (fail) throw new Error('network')
    return 'http://a'
  }
  await player.setMusicUrl(a)
  const delayTimer = timers.find(t => t.delay === 5000 && !t.cleared)
  assert.ok(delayTimer, 'failure should arm the 5s auto-next timer')

  fail = false
  player.play() // user resumes; isEmpty() -> setMusicUrl() again
  await flush()
  assert.ok(resourceCalls.length >= 1, 'resume should load the resource')
  assert.equal(delayTimer.cleared, true, 'recovered playback must cancel the pending auto-next')
  if (!delayTimer.cleared) delayTimer.fn()
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 'a', 'the recovered song must not be skipped')
})

test('PL-03: play-later started from an empty player keeps the selection when the last temp song ends', async() => {
  reset()
  const a = music('a')
  lists.set('list', [a])
  state.playMusicInfo = { listId: null, musicInfo: null, isTempPlay: false }
  state.playInfo = { playerListId: null, playIndex: -1, playerPlayIndex: -1 }
  state.tempPlayList = [{ musicInfo: a, listId: 'list', isTempPlay: true }]
  await player.playNext()
  await flush()
  assert.equal(state.playMusicInfo.isTempPlay, true)
  assert.equal(state.playInfo.playerListId, null)
  const stopsAfterStart = setStopCalls.length

  await player.finishCurrentTrack()
  await flush()
  assert.equal(state.playMusicInfo.musicInfo && state.playMusicInfo.musicInfo.id, 'a', 'selection must be kept')
  assert.equal(setStopCalls.length, stopsAfterStart, 'queue end must not stop/clear the player again')
})

test('PL-04: autoClean + singleLoop deleting the current song advances instead of replaying the removed song', async() => {
  reset()
  const [a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('list', [a, c]) // b was removed
  setting['player.togglePlayMethod'] = 'singleLoop'
  setting['player.isAutoCleanPlayedList'] = true
  state.playMusicInfo = { listId: 'list', musicInfo: b, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 1, playerPlayIndex: 1 }
  const { playIndex } = playInfo.updatePlayIndex()
  assert.equal(playIndex, -1)
  await player.playNext(true)
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 'c')
})

test('PL-05: singleLoop deleting the current song advances to the next song (not the previous one)', async() => {
  reset()
  const [a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('list', [a, c]) // b was removed
  setting['player.togglePlayMethod'] = 'singleLoop'
  state.playMusicInfo = { listId: 'list', musicInfo: b, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 1, playerPlayIndex: 1 }
  playInfo.updatePlayIndex()
  await player.playNext(true)
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 'c')
})

test('PL-05: getNextPlayMusicInfo (preload / paused advance) in singleLoop also skips a removed current song', async() => {
  reset()
  const [a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('list', [a, c]) // b was removed
  setting['player.togglePlayMethod'] = 'singleLoop'
  state.playMusicInfo = { listId: 'list', musicInfo: b, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 1, playerPlayIndex: 1 }
  playInfo.updatePlayIndex()
  const next = await player.getNextPlayMusicInfo()
  assert.equal(next.musicInfo.id, 'c')
})

test('PL-07: temp-play anchor is relocated by song id after the anchor list removes an earlier song', async() => {
  reset()
  const [x, y, z] = ['x', 'y', 'z'].map(music)
  const t = music('t')
  lists.set('list', [x, y, z])
  lists.set('other', [t])
  setting['player.togglePlayMethod'] = 'listLoop'
  state.playMusicInfo = { listId: 'list', musicInfo: y, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 1, playerPlayIndex: 1 }

  playInfo.setPlayMusicInfo('other', t, true) // temp song interrupts anchor y
  assert.equal(state.playInfo.playerPlayIndex, 1)
  lists.set('list', [y, z]) // x removed before the anchor
  playInfo.updatePlayIndex()
  assert.equal(state.playInfo.playerPlayIndex, 0, 'anchor y must be relocated to its new index')

  await player.playNext(true)
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 'z', 'next after anchor y must be z')
})

test('PL-20: a cancelled URL request (null result) still releases gettingUrlId', async() => {
  reset()
  const a = music('a')
  lists.set('list', [a])
  setting['player.togglePlayMethod'] = 'listLoop'
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playInfo = { playerListId: 'list', playIndex: 0, playerPlayIndex: 0 }
  getMusicUrlImpl = async() => { throw new Error('cancel') }
  await player.setMusicUrl(a)
  await flush()
  assert.equal(global.lx.gettingUrlId, '', 'a cancelled request must not leave the global gate stuck')
  assert.equal(resourceCalls.length, 0)
})

test('PL-21: next in random mode does not fall back to the oldest history entry when the current song is not in history', async() => {
  reset()
  const [p, q, r, s] = ['p', 'q', 'r', 's'].map(music)
  const t = music('t')
  lists.set('list', [p, q, r, s])
  lists.set('other', [t])
  setting['player.togglePlayMethod'] = 'random'
  state.playMusicInfo = { listId: 'other', musicInfo: t, isTempPlay: true }
  state.playInfo = { playerListId: 'list', playIndex: -1, playerPlayIndex: 2 } // anchor r, not in played history
  state.playedList = [entry(p), entry(q)]
  getRandomImpl = (min, max) => Math.min(max - 1, 1)
  await player.playNext(true)
  await flush()
  assert.equal(state.playMusicInfo.musicInfo.id, 's', 'should pick the random candidate, not the oldest played song p')
})

// ---------------------------------------------------------------------------
// B. playerEvent.ts（PL-02/18/19）
// ---------------------------------------------------------------------------
function createPlayerEventHarness() {
  const appEvent = new EventEmitter()
  const timers = []
  const calls = { playNext: [], setMusicUrl: [], status: [], stop: 0, now: [] }
  calls.exit = 0
  const lx = { isPlayedStop: false }
  const state = {
    isPlay: false,
    musicInfo: { id: 'a' },
    playMusicInfo: { musicInfo: { id: 'a' } },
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
  const mod = loadModule('src/core/init/player/playerEvent.ts', {
    '@/core/player/player': {
      playNext: (auto) => { calls.playNext.push(auto) },
      setMusicUrl: (musicInfo, refresh) => { calls.setMusicUrl.push([musicInfo, refresh]) },
    },
    '@/core/player/playStatus': { setStatusText: (text) => { calls.status.push(text) } },
    '@/plugins/player': {
      getPosition: async() => 0,
      isEmpty: () => true,
      setStop: async() => { calls.stop++ },
    },
    '@/utils/tools': { isActive: () => true },
    'react-native-background-timer': { __esModule: true, default: bt },
    '@/store/player/state': { __esModule: true, default: state },
    '@/core/player/progress': { setNowPlayTime: (time) => { calls.now.push(time) } },
    '@/core/player/timeoutExit': { exitForTimeout: () => { calls.exit++ } },
  }, { global: { lx, app_event: appEvent, i18n: { t: key => key } } })
  mod.default()
  return {
    appEvent,
    timers,
    calls,
    state,
    lx,
    fire(delay) {
      for (const timer of timers) {
        if (!timer.cleared && timer.delay === delay) {
          timer.cleared = true
          timer.fn()
        }
      }
    },
  }
}

test('PL-02/PL-19: playback recovery clears the error auto-next timer and resets the retry budget', async() => {
  const h = createPlayerEventHarness()
  for (let i = 0; i < 3; i++) {
    h.appEvent.emit('playerError')
    await flush()
  }
  assert.equal(h.calls.setMusicUrl.length, 2, 'two URL refreshes before giving up')
  assert.equal(h.calls.playNext.length, 0)
  assert.ok(h.timers.some(t => t.delay === 5000 && !t.cleared), 'giving up should arm the 5s auto-next')

  h.appEvent.emit('playerPlaying')
  await flush()
  assert.ok(h.timers.filter(t => t.delay === 5000).every(t => t.cleared), 'successful playback must cancel the auto-next')
  assert.equal(h.calls.playNext.length, 0)

  // A later error on the same song must get retries again (retryNum was reset on success)
  h.appEvent.emit('playerError')
  await flush()
  assert.equal(h.calls.setMusicUrl.length, 3, 'retry budget must be available again after a successful play')
  assert.equal(h.calls.playNext.length, 0)
})

test('PL-18: a successful play resets the loading-timeout refresh budget for the same song', async() => {
  const h = createPlayerEventHarness()
  h.appEvent.emit('playerWaiting')
  h.fire(25000)
  assert.equal(h.calls.setMusicUrl.length, 1, 'first stall refreshes the URL')
  assert.equal(h.calls.playNext.length, 0)
  h.appEvent.emit('playerPlaying')
  await flush()

  h.appEvent.emit('playerWaiting')
  h.fire(25000)
  assert.equal(h.calls.setMusicUrl.length, 2, 'a later stall on the same song should refresh again')
  assert.equal(h.calls.playNext.length, 0, 'must not skip the song on the first stall after recovery')
})

// ---------------------------------------------------------------------------
// C. watchList.ts（PL-06）
// ---------------------------------------------------------------------------
test('PL-06: removing the current song while paused does not start playing the next one', async() => {
  const appEvent = new EventEmitter()
  const calls = { playNext: 0, setPlayMusicInfo: [], setStop: 0, resetRandom: 0 }
  const state = { isPlay: false, playInfo: { playerListId: 'list', playIndex: 0 }, playMusicInfo: { listId: 'list', musicInfo: { id: 'a' }, isTempPlay: false } }
  const nextInfo = { listId: 'list', musicInfo: { id: 'b' }, isTempPlay: false }
  const mod = loadModule('src/core/init/player/watchList.ts', {
    '@/core/player/player': {
      playNext: () => { calls.playNext++; state.playMusicInfo = { listId: 'list', musicInfo: { id: 'b' }, isTempPlay: false } },
      getNextPlayMusicInfo: async() => nextInfo,
      resetRandomNextMusicInfo: () => { calls.resetRandom++ },
    },
    '@/core/player/playInfo': {
      updatePlayIndex: () => ({ playIndex: -1 }),
      setPlayMusicInfo: (...args) => { calls.setPlayMusicInfo.push(args) },
    },
    '@/core/player/tempPlayList': { removeTempPlayList: () => {} },
    '@/plugins/player': { setStop: async() => { calls.setStop++ } },
    '@/utils/tools': { throttleBackgroundTimer: fn => () => { fn() } },
    '@/store/player/state': { __esModule: true, default: state },
    '@/store/setting/state': { __esModule: true, default: { setting: {} } },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default' } },
  }, { global: { app_event: appEvent } })
  mod.default()
  appEvent.emit('myListMusicUpdate', ['list'])
  await flush()
  assert.equal(calls.playNext, 0, 'paused removal must not auto-play')
  assert.equal(calls.setPlayMusicInfo.length, 1, 'paused removal should move the selection to the next song')
  assert.equal(calls.setPlayMusicInfo[0][1].id, 'b')
  assert.equal(calls.setStop, 1, 'the removed song resource should be unloaded while staying paused')
  assert.equal(calls.resetRandom, 1)

  state.isPlay = true
  appEvent.emit('myListMusicUpdate', ['list'])
  await flush()
  assert.equal(calls.playNext, 1, 'playing removal still advances')
  assert.equal(calls.setPlayMusicInfo.length, 1, 'playing removal uses playNext, not the paused path')
})

// ---------------------------------------------------------------------------
// D. service.ts（PL-11）
// ---------------------------------------------------------------------------
test('PL-11: while waiting to exit after playback ends, Buffering/Paused do not exit early; Stopped does', async() => {
  const listeners = new Map()
  const exits = []
  const states = Object.fromEntries(['None', 'Ready', 'Stopped', 'Paused', 'Playing', 'Buffering', 'Connecting'].map(key => [key, key]))
  const events = Object.fromEntries(['RemotePlay', 'RemotePause', 'RemoteNext', 'RemotePrevious', 'RemoteStop', 'PlaybackError', 'RemoteSeek', 'PlaybackState', 'PlaybackTrackChanged'].map(key => [key, key]))
  const player = {
    addEventListener(event, callback) { listeners.set(event, callback) },
    pause: async() => {},
  }
  const lx = { playerStatus: {}, gettingUrlId: '', playerTrackId: 'song__//load__//audio', isPlayedStop: true }
  const mod = loadModule('src/plugins/player/service.ts', {
    'react-native-track-player': { __esModule: true, default: player, State: states, Event: events },
    './utils': { isTempId: () => false, isEmpty: id => /\/\/default$/.test(id), isStoppedTrack: () => false },
    '@/core/common': { exitApp: (reason) => { exits.push(reason) } },
    './playList': { getCurrentTrack: async() => ({ id: 'song__//load__//audio', musicId: 'song' }) },
    '@/core/player/player': { pause: async() => {}, play: () => {}, playNext: () => {}, playPrev: () => {} },
    '@/store/player/state': { __esModule: true, default: { playMusicInfo: { musicInfo: { id: 'song' } } } },
  }, { global: { lx, app_event: new Proxy({}, { get: () => () => {} }) } })
  mod.default()
  const emit = (name, payload) => listeners.get(name)(payload)
  await emit(events.PlaybackState, { state: states.Buffering })
  assert.equal(exits.length, 0, 'buffering must not exit the app')
  await emit(events.PlaybackState, { state: states.Paused })
  assert.equal(exits.length, 0, 'pausing must not exit the app')
  await emit(events.PlaybackState, { state: states.Stopped })
  assert.equal(exits.length, 1, 'a real stop should exit while waiting for playback end')
})

// ---------------------------------------------------------------------------
// E. playList.ts（PL-12/14）
// ---------------------------------------------------------------------------
function createPlayListHarness() {
  const timers = []
  const metas = []
  const setting = { 'player.isShowNotificationImage': true, 'player.isShowBluetoothFullLyric': false }
  const playerState = { musicInfo: { id: null, pic: null, lrc: null }, lastLyric: undefined }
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
      metas.push({ title: meta.title, artwork: meta.artwork, isPlaying })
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
    timers,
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

test('PL-12: a new song without artwork must not inherit the previous song cover', async() => {
  const h = createPlayListHarness()
  h.playerState.musicInfo = musicMeta('A', 'coverA.jpg')
  h.mod.delayUpdateMusicInfo(h.playerState.musicInfo)
  await flush()
  h.fireTimers()
  await flush()

  h.playerState.musicInfo = musicMeta('B', null)
  h.mod.delayUpdateMusicInfo(h.playerState.musicInfo)
  await flush()
  h.fireTimers()
  await flush()
  const last = h.metas.at(-1)
  assert.equal(last.title, 'Song B')
  assert.equal(last.artwork, undefined, 'song B has no artwork and must not show song A cover')
})

test('PL-14: a pause->play burst updates metadata to the final playing state even if an old state sample resolves late', async() => {
  const h = createPlayListHarness()
  const info = musicMeta('A', 'coverA.jpg')
  h.playerState.musicInfo = info
  // Seed the native queue so updateMetaData finds a current track.
  await h.mod.initTrackInfo({ id: 'A', name: 'Song A', singer: 'S', album: 'A', source: 'kw', meta: {} }, info)
  await flush()
  h.fireTimers()
  await flush()
  h.metas.length = 0

  const pausePromise = h.mod.updateMetaData(info, false)
  const playPromise = h.mod.updateMetaData(info, true)
  await Promise.all([pausePromise, playPromise])
  await flush()
  h.fireTimers()
  await flush()
  const last = h.metas.at(-1)
  assert.ok(last, 'metadata should be published')
  assert.equal(last.isPlaying, true, 'final notification state must be playing')
})

// ---------------------------------------------------------------------------
// F. init/player/lyric.ts（PL-13）
// ---------------------------------------------------------------------------
test('PL-13: an empty lyric line must not blank the notification title', async() => {
  const appEvent = new EventEmitter()
  const stateEvent = new EventEmitter()
  const titleCalls = []
  const lastLyricCalls = []
  let lineHandler = null
  const playerState = {
    isPlay: true,
    musicInfo: { name: 'Song', singer: 'Singer', album: 'Album' },
    playMusicInfo: { musicInfo: { id: 'a' } },
  }
  const mod = loadModule('src/core/init/player/lyric.ts', {
    '@/core/lyric': {
      init: async() => {},
      toggleTranslation: async() => {},
      toggleRoma: async() => {},
      play: () => {},
      pause: () => {},
      clearLyric: () => {},
      seek: () => {},
      setLyric: async() => {},
      setPlaybackRate: async() => {},
    },
    '@/core/common': { updateSetting: () => {} },
    '@/core/desktopLyric': {
      onDesktopLyricPositionChange: () => {},
      showDesktopLyric: async() => {},
      onLyricLinePlay: (handler) => { lineHandler = handler; return () => {} },
      showRemoteLyric: async() => {},
    },
    '@/store/player/state': { __esModule: true, default: playerState },
    '@/store/setting/state': { __esModule: true, default: { setting: { 'player.isShowBluetoothLyric': true } } },
    '@/core/player/player': { reloadLyrics: () => {} },
    '@/plugins/player/utils': { updateNowPlayingTitles: (titles) => { titleCalls.push(titles) } },
    '@/core/player/playInfo': { setLastLyric: (lyric) => { lastLyricCalls.push(lyric) } },
  }, { global: { app_event: appEvent, state_event: stateEvent } })
  await mod.default({
    'player.playbackRate': 1,
    'player.isShowLyricTranslation': false,
    'player.isShowLyricRoma': false,
    'desktopLyric.enable': false,
    'player.isShowBluetoothLyric': false,
  })
  assert.equal(typeof lineHandler, 'function')
  lineHandler({ text: '' })
  await flush()
  assert.equal(lastLyricCalls.at(-1), undefined, 'empty text must clear the last lyric')
  assert.equal(titleCalls.at(-1).title, 'Song', 'empty lyric must fall back to the song name')
})

// ---------------------------------------------------------------------------
// G. init/player/playStatus.ts（PL-15）
// ---------------------------------------------------------------------------
test('PL-15: selecting a new song while paused refreshes the notification metadata', async() => {
  const appEvent = new EventEmitter()
  const updates = []
  const playerState = {
    isPlay: false,
    playMusicInfo: { musicInfo: { id: 'a' } },
    musicInfo: { id: 'a', name: 'A' },
  }
  const mod = loadModule('src/core/init/player/playStatus.ts', {
    '@/plugins/player': { updateMetaData: (...args) => { updates.push(args) } },
    '@/store/player/state': { __esModule: true, default: playerState },
  }, { global: { app_event: appEvent } })
  mod.default()
  appEvent.emit('musicToggled')
  await flush()
  assert.equal(updates.length, 1)
  assert.equal(updates[0][1], false)
  assert.equal(updates[0][2], true, 'paused selection should force a metadata refresh')

  playerState.isPlay = true
  appEvent.emit('musicToggled')
  await flush()
  assert.equal(updates.length, 1, 'playing selections are refreshed by play/pause events')
})

// ---------------------------------------------------------------------------
// H. init/player/playProgress.ts（PL-22）
// ---------------------------------------------------------------------------
test('PL-22: a song without interval is written to the list only once across repeated play events', async() => {
  const appEvent = new EventEmitter()
  const stateEvent = new EventEmitter()
  const listUpdates = []
  const intervals = new Map()
  const state = {
    isPlay: false,
    playMusicInfo: { listId: 'list', musicInfo: { id: 'song', interval: null, source: 'kw' }, isTempPlay: false },
    playInfo: { playIndex: 0, playerListId: 'list', playerPlayIndex: 0 },
    completedQueueIds: new Set(),
    musicInfo: { id: 'song' },
    progress: { nowPlayTime: 0, maxPlayTime: 0 },
  }
  const setting = { 'player.isSavePlayTime': false, 'player.playbackRate': 1 }
  const mod = loadModule('src/core/init/player/playProgress.ts', {
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default' } },
    '@/core/list': { updateListMusics: async(infos) => { listUpdates.push(infos) } },
    '@/core/player/playInfo': { getList: () => [{ id: 'song' }, { id: 'next-song' }] },
    '@/core/player/progress': {
      setMaxplayTime: time => { state.progress.maxPlayTime = time },
      setNowPlayTime: time => { state.progress.nowPlayTime = time },
      setProgress: (time, maxTime) => { state.progress = { nowPlayTime: time, maxPlayTime: maxTime } },
    },
    '@/plugins/player': {
      setCurrentTime: async() => {},
      getDuration: async() => 180,
      getPosition: async() => 10,
      isEmpty: () => false,
    },
    '@/plugins/player/playList': { getCurrentTrack: async() => ({ musicId: 'song', id: 'real' }) },
    '@/utils/common': { formatPlayTime2: String },
    '@/utils/data': { savePlayInfo: async() => {} },
    '@/utils/tools': { throttleBackgroundTimer: fn => (...args) => { fn(...args) } },
    'react-native-background-timer': {
      setInterval: (fn) => { intervals.set(intervals.size + 1, fn); return intervals.size },
      clearInterval: (id) => { intervals.delete(id) },
    },
    '@/store/player/state': state,
    '@/store/setting/state': { setting },
    '@/utils/nativeModules/utils': { onScreenStateChange: () => {} },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
  }, { global: { lx: { restorePlayInfo: null }, app_event: appEvent, state_event: stateEvent } })
  mod.default()
  state.isPlay = true
  appEvent.emit('play')
  await flush()
  assert.equal(listUpdates.length, 1, 'first play resolves the missing interval')
  assert.equal(state.playMusicInfo.musicInfo.interval, '180')
  appEvent.emit('play')
  await flush()
  assert.equal(listUpdates.length, 1, 'later play events must not rewrite the list again')
})

// ---------------------------------------------------------------------------
// I. useDrag.ts（PL-25）
// ---------------------------------------------------------------------------
test('PL-25: a terminated drag resets the dragging state and ignores later move events', () => {
  const dragStates = []
  const progresses = []
  const seeks = []
  const mod = loadModule('src/utils/hooks/useDrag.ts', {
    react: { useCallback: fn => fn, useRef: value => ({ current: value }) },
  })
  const api = mod.useDrag(p => seeks.push(p), d => dragStates.push(d), p => progresses.push(p))
  assert.equal(typeof api.onDragCancel, 'function')
  api.onLayout({ nativeEvent: { layout: { width: 100 } } })
  api.onDragStart(0, 50)
  assert.equal(progresses.at(-1), 0.5)
  api.onDragCancel()
  assert.equal(dragStates.at(-1), false)
  const count = progresses.length
  api.onDrag(80)
  assert.equal(progresses.length, count, 'moves after cancel must be ignored')
  assert.equal(seeks.length, 0, 'cancel must not seek')
})

// ---------------------------------------------------------------------------
// J. 组件逻辑的静态回归（PL-09/10/23/26、UI-26）
// ---------------------------------------------------------------------------
test('PL-09/10/23: lyric lists keep the current line on lyric refresh, cancel stale timers and recover from scrollToIndex failures', () => {
  for (const file of ['src/screens/PlayDetail/Vertical/Lyric.tsx', 'src/screens/PlayDetail/Horizontal/Lyric.tsx']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8')
    assert.doesNotMatch(source, /handleScrollToActive\(0\)/, `${file}: must not jump back to line 0 when the lyric lines change`)
    assert.match(source, /if \(delayScrollTimeout\.current\) clearTimeout\(delayScrollTimeout\.current\)/, `${file}: must cancel the pending line-scroll timer`)
    assert.match(source, /scrollToOffset\(\{ offset: Math\.max\(0, info\.averageItemLength \* info\.index\), animated: false \}\)/, `${file}: scrollToIndex failure must first scroll near the target`)
    assert.match(source, /if \(scrollRetryRef\.current\.count > 8\) return/, `${file}: retries must be bounded`)
    assert.match(source, /if \(!isPauseScrollRef\.current\) handleScrollToActive\(\)/, `${file}: auto-scroll must not fight a user drag`)
  }
})

test('PL-26: the horizontal play detail only keeps the screen awake when a song is selected and no comment page is open', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/screens/PlayDetail/Horizontal/index.tsx'), 'utf8')
  assert.match(source, /hasMusic && !commonState\.componentIds\.comment && AppState\.currentState === 'active'/)
  assert.match(source, /\}, \[hasMusic\]\)/)
})

test('UI-26: long-pressing the player-bar title on non-home pages must not switch the home tab', () => {
  const title = fs.readFileSync(path.join(ROOT, 'src/components/player/PlayerBar/components/Title.tsx'), 'utf8')
  assert.match(title, /export default function Title\(\{ isHome \}: \{ isHome: boolean \}\)/)
  assert.match(title, /const handleLongPress = \(\) => \{\s*if \(!isHome\) return/)
  const bar = fs.readFileSync(path.join(ROOT, 'src/components/player/PlayerBar/index.tsx'), 'utf8')
  assert.match(bar, /<Title isHome=\{isHome\} \/>/)
})
