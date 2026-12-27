/**
 * F-24: 随机播放清理“已播放列表”中已从歌单删除的条目时不能边遍历边 splice 跳过紧随其后的有效历史。
 * F-17(补充): handlePlay 在初始化未成功（isInitialized 仍为 false）时不得继续 setStop/setResource。
 *
 * 与 tests/player-loading.test.cjs 相同的加载方式：真实 TS 源码 + 依赖打桩。
 */
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')

const texts = []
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

global.lx = {
  isPlayedStop: false,
  gettingUrlId: '',
  restorePlayInfo: null,
  playerStatus: { isInitialized: true, isIniting: false },
}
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

let isInitializedImpl = () => true
let initialImpl = async() => {}
let setResourceImpl = async() => {}

const stubs = {
  '@/plugins/player': {
    isInitialized: () => isInitializedImpl(),
    initial: (...args) => initialImpl(...args),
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
    setStatusText: (val) => {
      state.statusText = val
      texts.push(val)
    },
    setIsPlay: (val) => { state.isPlay = val },
  },
  '@/store/player/state': { __esModule: true, default: state },
  '@/store/setting/state': { __esModule: true, default: { setting } },
  '@/store/download/state': { __esModule: true, default: { downloadList: downloads } },
  '@/utils/data': { getPlayInfo: async() => null },
  '@/utils/listManage': { getListMusicSync: id => lists.get(id) ?? [] },
  '@/utils': { arrPush: (arr, values) => arr.push(...values), arrUnshift: (arr, values) => arr.unshift(...values), formatPlayTime2: String },
  '@/store/dislikeList': { state: { dislikeInfo: { names: new Set(), musicNames: new Set(), singerNames: new Set() } } },
  '@/core/music': {
    getMusicUrl: async() => { throw new Error('not found') },
    getPicPath: async() => '',
    getLyricInfo: async() => ({ lyric: '', rawlrcInfo: { lyric: '' } }),
  },
  '@/utils/message': {
    requestMsg: {
      fail: '请求异常',
      timeout: '请求超时',
      cancelRequest: '取消http请求',
      tooManyRequests: '服务器繁忙',
    },
  },
  '@/utils/common': { getRandom: () => 0 },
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
    removeListMusics: async() => {},
  },
  '@/core/dislikeList': { addDislikeInfo: async() => {} },
}

const originalLoad = Module._load
Module._load = function(request, parent, isMain) {
  if (request === './state' && parent && parent.filename === path.join(ROOT, 'src/store/player/action.ts')) return stubs['@/store/player/state']
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request]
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

const tick = () => new Promise(resolve => setImmediate(resolve))
const music = (id) => ({ id, name: id, singer: '', album: '', source: 'kw', meta: {}, interval: '03:00' })
const entry = (m, listId = 'list') => ({ musicInfo: m, listId, isTempPlay: false })
const playedIds = () => state.playedList.map(item => item.musicInfo.id)

function reset() {
  texts.length = 0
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
  isInitializedImpl = () => true
  initialImpl = async() => {}
  setResourceImpl = async() => {}
  player.resetRandomNextMusicInfo()
}

async function caseGetNextSkipsDeletedNeighbor() {
  reset()
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(music)
  lists.set('list', [a, c, d])
  setting['player.togglePlayMethod'] = 'random'
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playedList = [entry(a), entry(b), entry(c), entry(d)]

  const next = await player.getNextPlayMusicInfo()
  assert.equal(next.musicInfo.id, 'c', '删除已失效的 B 后，紧随其后的有效历史 C 必须成为下一首，而不是被跳过')
  assert.deepEqual(playedIds(), ['a', 'c', 'd'], '失效条目 B 应从已播放列表移除，其余保持顺序')
}

async function caseGetNextRemovesConsecutiveDeleted() {
  reset()
  const [a, b, x, c, d] = ['a', 'b', 'x', 'c', 'd'].map(music)
  lists.set('list', [a, c, d])
  setting['player.togglePlayMethod'] = 'random'
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playedList = [entry(a), entry(b), entry(x), entry(c), entry(d)]

  const next = await player.getNextPlayMusicInfo()
  assert.equal(next.musicInfo.id, 'c')
  assert.deepEqual(playedIds(), ['a', 'c', 'd'], '连续多个失效条目都应被移除，且不能跳过 C')
}

async function casePlayNextSkipsDeletedNeighbor() {
  reset()
  const [a, b, x, c, d] = ['a', 'b', 'x', 'c', 'd'].map(music)
  lists.set('list', [a, c, d])
  setting['player.togglePlayMethod'] = 'random'
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playedList = [entry(a), entry(b), entry(x), entry(c), entry(d)]

  await player.playNext()
  assert.equal(state.playMusicInfo.musicInfo.id, 'c', '随机模式下“下一首”应播放 C')
  assert.deepEqual(playedIds(), ['a', 'c', 'd'])
  assert.equal(setStopCalls.length, 1, '正常播放下一首仍应停止旧资源')
}

async function casePlayPrevKeepsWorking() {
  reset()
  const [a, x, b, c, d, e] = ['a', 'x', 'b', 'c', 'd', 'e'].map(music)
  lists.set('list', [a, c, d, e])
  setting['player.togglePlayMethod'] = 'random'
  state.playMusicInfo = { listId: 'list', musicInfo: c, isTempPlay: false }
  state.playedList = [entry(a), entry(x), entry(b), entry(c), entry(d), entry(e)]

  await player.playPrev()
  assert.equal(state.playMusicInfo.musicInfo.id, 'a', '倒序查找应跳过连续失效条目并回到 A')
  assert.deepEqual(playedIds(), ['a', 'c', 'd', 'e'])
}

async function casePlayNextFallsBackWhenNoHistoryLeft() {
  reset()
  const [a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('list', [a, c])
  setting['player.togglePlayMethod'] = 'random'
  state.playMusicInfo = { listId: 'list', musicInfo: a, isTempPlay: false }
  state.playedList = [entry(a), entry(b)]

  const next = await player.getNextPlayMusicInfo()
  assert.deepEqual(playedIds(), ['a'], '即使后面没有有效历史，失效条目也要被清理')
  assert.ok(next == null || next.musicInfo.id !== 'b', '不得返回已从歌单删除的 B')
}

async function caseHandlePlayStopsWhenNotInitialized() {
  reset()
  const [a] = ['a'].map(music)
  lists.set('list', [a])
  setting['player.togglePlayMethod'] = 'listLoop'
  isInitializedImpl = () => false
  let initialCalls = 0
  initialImpl = async() => { initialCalls++ }

  await player.playList('list', 0)
  assert.equal(initialCalls, 1, '未初始化时应尝试初始化')
  assert.equal(setStopCalls.length, 0, '初始化未成功时不得继续对未建立的播放器调用 setStop')
  assert.equal(resourceCalls.length, 0)
}

async function main() {
  await caseGetNextSkipsDeletedNeighbor()
  await caseGetNextRemovesConsecutiveDeleted()
  await casePlayNextSkipsDeletedNeighbor()
  await casePlayPrevKeepsWorking()
  await casePlayNextFallsBackWhenNoHistoryLeft()
  await caseHandlePlayStopsWhenNotInitialized()
  console.log('flows-b player regression: 6/6 cases passed')
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
