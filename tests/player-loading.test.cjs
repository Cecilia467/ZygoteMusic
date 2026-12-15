/**
 * 播放装载链回归测试（独立运行，不依赖 RN 运行时）
 *
 *   node tests/player-loading.test.cjs
 *
 * 覆盖三个最小场景：
 *  1) 解析成功：setResource 调用时 gettingUrlId 已清空（PlaybackState 事件不会被闸门屏蔽），
 *     且在资源装载完成前 setMusicUrl 不会提前结算；
 *  2) setResource reject：错误文案 + error 事件 + 5s 切歌定时器，且全局标记被释放；
 *  3) 旧解析请求返回：被 seq 隔离，不装载新资源、不报错；
 *  4) 解析 pending 期间收到 native 播放事件（state.isPlay=true）：同曲同请求仍须装载，
 *     不能被旧的 diffCurrentMusicInfo（含 isPlay 判定）静默丢弃。
 */
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')

// ---------- 运行时状态 ----------
const texts = []
const errors = []
const timers = []
const resourceCalls = []
const setting = {}
const lists = new Map()
const downloads = []
const removedListMusicCalls = []
let savedPlayInfo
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
global.i18n = { t: (key, params) => (params ? `${key}:${params.time}` : key) }
global.app_event = {
  error: () => { errors.push('error') },
  pause: () => {},
  stop: () => {},
  play: () => {},
  musicToggled: () => {},
  setProgress: () => {},
  picUpdated: () => {},
  lyricUpdated: () => {},
}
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

let getMusicUrlImpl = () => Promise.reject(new Error('not found'))
let setResourceImpl = () => Promise.resolve()

const stubs = {
  '@/plugins/player': {
    isInitialized: () => true,
    initial: async() => {},
    isEmpty: () => true,
    setPause: async() => {},
    setPlay: async() => {},
    setStop: async() => {},
    initTrackInfo: async() => {},
    setResource: (musicInfo, url, time) => {
      resourceCalls.push({
        id: musicInfo.id,
        url,
        time,
        markerAtCall: global.lx.gettingUrlId,
        statusAtCall: state.statusText,
      })
      return setResourceImpl(musicInfo, url, time)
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
  '@/utils/data': { getPlayInfo: async() => savedPlayInfo },
  '@/utils/listManage': { getListMusicSync: id => lists.get(id) ?? [] },
  '@/utils': { arrPush: (arr, values) => arr.push(...values), arrUnshift: (arr, values) => arr.unshift(...values), formatPlayTime2: String },
  '@/store/dislikeList': { state: { dislikeInfo: { names: new Set(), musicNames: new Set(), singerNames: new Set() } } },
  '@/core/music': {
    getMusicUrl: (...args) => getMusicUrlImpl(...args),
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
    removeListMusics: async(listId, ids) => {
      removedListMusicCalls.push({ listId, ids })
      const list = lists.get(listId) ?? []
      lists.set(listId, list.filter(item => !ids.includes(item.id)))
    },
  },
  '@/core/dislikeList': { addDislikeInfo: async() => {} },
}

// ---------- 加载真实 TS 源码（ts 转译 + 依赖打桩） ----------
const originalLoad = Module._load
Module._load = function(request, parent, isMain) {
  if (request === './state' && parent.filename === path.join(ROOT, 'src/store/player/action.ts')) return stubs['@/store/player/state']
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request]
  if (request.startsWith('@/')) request = path.join(ROOT, 'src', request.slice(2))
  return originalLoad.call(this, request, parent, isMain)
}

require.extensions['.ts'] = function(module, filename) {
  const source = fs.readFileSync(filename, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText
  module._compile(output, filename)
}

const player = require(path.join(ROOT, 'src/core/player/player.ts'))

const tick = () => new Promise((resolve) => setImmediate(resolve))
const music = (id) => ({ id, name: id, singer: '', album: '', source: 'kw', meta: {}, interval: '03:00' })

function reset() {
  texts.length = 0
  errors.length = 0
  timers.length = 0
  resourceCalls.length = 0
  lists.clear()
  downloads.length = 0
  removedListMusicCalls.length = 0
  savedPlayInfo = null
  delete setting['player.togglePlayMethod']
  delete setting['player.isSavePlayTime']
  delete setting['player.isAutoCleanPlayedList']
  state.playMusicInfo = { listId: 'list', musicInfo: null, isTempPlay: false }
  state.playInfo.playerListId = 'list'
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
  getMusicUrlImpl = () => Promise.reject(new Error('not found'))
  setResourceImpl = () => Promise.resolve()
}

// 1) 解析成功 + 事件闸门不被屏蔽 + 等待资源装载
async function caseSuccess() {
  reset()
  const a = music('a1')
  state.playMusicInfo.musicInfo = a
  let releaseResource = () => {}
  setResourceImpl = () => new Promise((resolve) => { releaseResource = resolve })
  getMusicUrlImpl = async() => 'https://example.com/a1.mp3'

  let settled = false
  const pending = player.setMusicUrl(a, false).then(() => { settled = true })

  await tick()
  assert.equal(resourceCalls.length, 1, '应调用一次 setResource')
  assert.equal(resourceCalls[0].url, 'https://example.com/a1.mp3')
  assert.equal(
    resourceCalls[0].markerAtCall,
    '',
    'setResource 调用时 gettingUrlId 必须已清空，否则 service.ts 的 PlaybackState 闸门会吞掉 play 事件',
  )
  assert.equal(resourceCalls[0].statusAtCall, 'player__loading', '装载阶段应显示 loading')
  assert.equal(global.lx.gettingUrlId, '', '装载期间全局标记必须为空')
  assert.equal(settled, false, '资源装载完成前 setMusicUrl 不得提前结算')
  assert.equal(errors.length, 0, '成功路径不应触发 error 事件')

  releaseResource()
  await pending
  assert.equal(settled, true, '装载完成后 setMusicUrl 应结算')
  assert.equal(global.lx.gettingUrlId, '', '成功结算后全局标记应保持为空')
}

// 2) setResource reject：错误状态 + 5s 切歌 + 标记释放
async function caseApplyReject() {
  reset()
  const b = music('b1')
  state.playMusicInfo.musicInfo = b
  setResourceImpl = async() => { throw new Error('apply failed') }
  getMusicUrlImpl = async() => 'https://example.com/b1.mp3'

  await player.setMusicUrl(b, false)

  assert.equal(errors.length, 1, '装载失败应触发一次 error 事件')
  assert.equal(state.statusText, 'apply failed', '应展示装载失败原因')
  assert.equal(global.lx.gettingUrlId, '', '装载失败后必须释放全局标记')
  const nextTimer = timers.filter((t) => !t.cleared && t.delay === 5000)
  assert.equal(nextTimer.length, 1, '失败后应只安排一次 5s 后切歌')
}

// 3) 旧解析请求返回：seq 隔离，不装载、不报错
async function caseStaleParse() {
  reset()
  const a = music('a1')
  const b = music('b1')
  state.playMusicInfo.musicInfo = a
  const resolvers = []
  getMusicUrlImpl = () => new Promise((resolve) => { resolvers.push(resolve) })

  const first = player.setMusicUrl(a, false)
  await tick()
  state.playMusicInfo.musicInfo = b
  const second = player.setMusicUrl(b, false)
  await tick()
  assert.equal(resolvers.length, 2, '两次请求都应到达 getMusicUrl')

  // 旧请求（a）晚到
  resolvers[0]('https://example.com/a1.mp3')
  await tick()
  await tick()
  assert.equal(resourceCalls.length, 0, '旧请求返回不得装载资源')
  assert.equal(errors.length, 0, '旧请求过期应静默，不得报错')
  await first

  // 新请求（b）正常返回
  resolvers[1]('https://example.com/b1.mp3')
  await second
  assert.equal(resourceCalls.length, 1, '只有最新请求可以装载资源')
  assert.equal(resourceCalls[0].id, 'b1', '装载的必须是当前歌曲')
}

// 4) 解析 pending 期间 native 事件把 isPlay 置 true：同曲同请求仍须装载
//    （旧实现 diffCurrentMusicInfo 含 playerState.isPlay，会把它当作“已换歌”而静默丢弃 URL）
async function casePlayingDuringResolve() {
  reset()
  const a = music('a1')
  state.playMusicInfo.musicInfo = a
  const resolvers = []
  getMusicUrlImpl = () => new Promise((resolve) => { resolvers.push(resolve) })

  const pending = player.setMusicUrl(a, false)
  await tick()
  assert.equal(resolvers.length, 1, '请求应处于 pending')

  // 模拟 native PlaybackState → 'Playing' 事件：解析尚未返回时 isPlay 已为 true
  state.isPlay = true
  resolvers[0]('https://example.com/a1.mp3')
  await pending

  assert.equal(resourceCalls.length, 1, 'isPlay=true 不得丢弃同曲同请求的解析结果')
  assert.equal(resourceCalls[0].id, 'a1')
  assert.equal(resourceCalls[0].url, 'https://example.com/a1.mp3')
  assert.equal(errors.length, 0, '正常装载不应触发 error 事件')
  assert.equal(state.statusText, 'player__loading')
  assert.equal(global.lx.gettingUrlId, '', '结算后全局标记应为空')
}

async function caseRestoreProgress() {
  for (const enabled of [true, false]) {
    reset()
    const track = music('saved-song')
    lists.set('list', [track])
    setting['player.isSavePlayTime'] = enabled
    global.lx.restorePlayInfo = { listId: 'list', index: 0, time: 45, maxTime: 180 }
    getMusicUrlImpl = async() => 'https://example.com/saved.mp3'

    await player.playList('list', 0)
    assert.equal(state.progress.nowPlayTime, enabled ? 45 : 0)
    assert.equal(state.progress.maxPlayTime, 180)
    assert.equal(state.progress.progress, enabled ? 0.25 : 0)
    assert.equal(resourceCalls.length, 0, 'restore should await a later play request')
    player.play()
    await tick()
    assert.equal(resourceCalls[0].time, enabled ? 45 : 0, 'resolved audio should start at the restored position')
  }
}

async function caseRestoreDownload() {
  reset()
  const track = { id: 'downloaded', progress: {}, metadata: { musicInfo: music('downloaded') } }
  downloads.push(track)
  setting['player.isSavePlayTime'] = true
  savedPlayInfo = { listId: 'download', index: 0, time: 32, maxTime: 180 }
  const restorePlayInfo = require(path.join(ROOT, 'src/core/init/player/playInfo.ts')).default
  await restorePlayInfo(setting)
  assert.equal(state.playMusicInfo.musicInfo, track)
  assert.equal(state.progress.nowPlayTime, 32)
}

async function caseShuffleSelection() {
  reset()
  const [a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('list', [a, b, c])
  lists.set('other', [a])
  setting['player.togglePlayMethod'] = 'random'
  const playedIds = () => state.playedList.map(entry => entry.musicInfo.id)

  await player.playList('list', 0)
  await player.playListById('list', 'b')
  assert.deepEqual(playedIds(), ['a', 'b'])

  setting['player.isAutoCleanPlayedList'] = true
  await player.playList('list', 2)
  assert.deepEqual(playedIds(), ['c'])
  await player.playNext()
  assert.deepEqual(playedIds(), ['c', 'a'], 'next should keep history and reuse previously cleared songs')
  await player.playListById('list', 'b')
  assert.deepEqual(playedIds(), ['b'])
  await player.playListById('missing', 'missing')
  assert.equal(state.playInfo.playerListId, 'list')
  assert.deepEqual(playedIds(), ['b'])

  setting['player.isAutoCleanPlayedList'] = false
  await player.playList('other', 0)
  assert.deepEqual(playedIds(), ['a'], 'switching playlists should start a fresh shuffle history')
}

async function caseQueueCompletion() {
  reset()
  const [a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('list', [a, b, c])
  setting['player.togglePlayMethod'] = 'listLoop'
  setting['player.isAutoCleanPlayedList'] = true
  await player.playList('list', 0)
  await player.playNext(true) // Error and load-timeout skips share this path.
  assert.equal(state.playMusicInfo.musicInfo, b)
  assert.deepEqual([...state.completedQueueIds], [])
  await player.playPrev()
  assert.equal(state.playMusicInfo.musicInfo, a)
  await player.finishCurrentTrack()
  assert.equal(state.playInfo.playIndex, 1)
  await player.playPrev()
  assert.equal(state.playMusicInfo.musicInfo, c, 'manual previous wraps to an uncompleted track')
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b, 'list loop wraps over the remaining songs')
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b, 'the finished track stays selected so the player remains usable')
  assert.equal(await player.getNextPlayMusicInfo(), null)
  assert.deepEqual([...state.completedQueueIds], ['a', 'c', 'b'])
  assert.deepEqual(lists.get('list'), [a, b, c], 'source list stays untouched')
  await player.playListById('list', 'a')
  assert.deepEqual([...state.completedQueueIds], [], 'explicit source selection starts a fresh queue')
}

async function caseQueueModes() {
  const [a, b] = ['a', 'b'].map(music)
  for (const mode of ['none', 'singleLoop', 'list']) {
    reset()
    lists.set('list', [a, b])
    setting['player.togglePlayMethod'] = mode
    setting['player.isAutoCleanPlayedList'] = true
    await player.playList('list', mode === 'list' ? 1 : 0)
    await player.finishCurrentTrack()
    assert.equal(state.playMusicInfo.musicInfo, mode === 'list' ? b : a, mode)
    assert.deepEqual([...state.completedQueueIds], mode === 'singleLoop' ? [] : [mode === 'list' ? 'b' : 'a'])
  }

  reset()
  lists.set('list', [a, b])
  setting['player.togglePlayMethod'] = 'listLoop'
  await player.playList('list', 1)
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, a)
  assert.deepEqual([...state.completedQueueIds], [])

  reset()
  lists.set('list', [a, b])
  setting['player.togglePlayMethod'] = 'random'
  setting['player.isAutoCleanPlayedList'] = true
  await player.playList('list', 0)
  assert.equal((await player.getNextPlayMusicInfo()).musicInfo, b)
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b)
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b, 'shuffle exhaustion keeps the finished track selected')
  await player.playList('list', 1)
  assert.equal((await player.getNextPlayMusicInfo()).musicInfo, a)
}

async function caseQueueDownloadsAndTemporary() {
  reset()
  const [a, pending, b] = ['a', 'pending', 'b'].map(id => ({ id, progress: {}, isComplate: id !== 'pending', metadata: { musicInfo: music(id) } }))
  downloads.push(a, pending, b)
  setting['player.togglePlayMethod'] = 'listLoop'
  setting['player.isAutoCleanPlayedList'] = true
  await player.playList('download', 0)
  require(path.join(ROOT, 'src/core/player/tempPlayList.ts')).addTempPlayList([{ listId: 'download', musicInfo: b }])
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b)
  assert.equal(state.playMusicInfo.isTempPlay, true)
  assert.equal(state.playInfo.playerPlayIndex, 0)
  assert.deepEqual(state.tempPlayList, [])
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b, 'temporary completion keeps the distinct source queue entry')
  assert.equal(state.playMusicInfo.isTempPlay, false)
  assert.equal(state.playInfo.playIndex, 2)
  assert.deepEqual([...state.completedQueueIds], ['a'])
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b, 'the finished download stays selected')
  assert.deepEqual(downloads, [a, pending, b])
}

async function caseTrialListCompletion() {
  reset()
  const [a, b, c] = ['a', 'b', 'c'].map(music)
  lists.set('default', [a, b, c])
  lists.set('love', [a])
  lists.set('userlist', [a, b])
  setting['player.togglePlayMethod'] = 'list'
  setting['player.isAutoCleanPlayedList'] = true
  await player.playList('default', 0)
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b)
  assert.equal(state.playInfo.playIndex, 0, 'remove the finished song without shifting the successor anchor')
  assert.deepEqual(lists.get('default'), [b, c])

  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, c)
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, c, 'the finished trial track stays selected')
  assert.deepEqual(lists.get('default'), [])
  assert.deepEqual(lists.get('love'), [a])
  assert.deepEqual(lists.get('userlist'), [a, b])
  assert.deepEqual(removedListMusicCalls, ['a', 'b', 'c'].map(id => ({ listId: 'default', ids: [id] })))
}

async function caseTrialListWithPlayLater() {
  reset()
  const [a, b, c, queued] = ['a', 'b', 'c', 'queued'].map(music)
  lists.set('default', [a, b, c])
  setting['player.togglePlayMethod'] = 'list'
  setting['player.isAutoCleanPlayedList'] = true
  await player.playList('default', 0)
  require(path.join(ROOT, 'src/core/player/tempPlayList.ts')).addTempPlayList([{ listId: null, musicInfo: queued }])
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, queued)
  assert.equal(state.playMusicInfo.isTempPlay, true)
  assert.equal(state.playInfo.playerPlayIndex, -1)
  assert.deepEqual(lists.get('default'), [b, c])
  await player.finishCurrentTrack()
  assert.equal(state.playMusicInfo.musicInfo, b, 'resume at the successor after the play-later entry')
  assert.equal(state.playMusicInfo.isTempPlay, false)
  assert.deepEqual(removedListMusicCalls, [{ listId: 'default', ids: ['a'] }])
}

async function caseTrialListCleanupGuards() {
  const [a, b] = ['a', 'b'].map(music)
  for (const [enabled, mode] of [[false, 'list'], [true, 'singleLoop']]) {
    reset()
    lists.set('default', [a, b])
    setting['player.togglePlayMethod'] = mode
    setting['player.isAutoCleanPlayedList'] = enabled
    await player.playList('default', 0)
    await player.finishCurrentTrack()
    assert.equal(state.playMusicInfo.musicInfo, enabled ? a : b)
    assert.deepEqual(lists.get('default'), [a, b])
    assert.deepEqual(removedListMusicCalls, [])
  }

  reset()
  lists.set('default', [a, b])
  setting['player.togglePlayMethod'] = 'list'
  setting['player.isAutoCleanPlayedList'] = true
  await player.playList('default', 0)
  await player.playNext(true) // Load errors use this path, while manual Next passes false.
  await player.playNext()
  assert.equal(state.playMusicInfo.musicInfo, a)
  assert.deepEqual(lists.get('default'), [a, b])
  assert.deepEqual(removedListMusicCalls, [])
}

async function caseQueueRestore() {
  const restorePlayInfo = require(path.join(ROOT, 'src/core/init/player/playInfo.ts')).default
  for (const index of [1, -1, 0]) {
    reset()
    const [a, b] = ['a', 'b'].map(id => ({ id, progress: {}, isComplate: true, metadata: { musicInfo: music(id) } }))
    downloads.push(a, b)
    setting['player.isAutoCleanPlayedList'] = true
    setting['player.isSavePlayTime'] = true
    setting['player.togglePlayMethod'] = 'listLoop'
    savedPlayInfo = { listId: 'download', index, time: 29, maxTime: 180, completedQueueIds: ['a'] }
    await restorePlayInfo(setting)
    assert.equal(state.playMusicInfo.musicInfo, index === 1 ? b : null)
    if (index === 1) {
      assert.equal(state.progress.nowPlayTime, 29)
      assert.deepEqual([...state.completedQueueIds], ['a'])
      await player.finishCurrentTrack()
      assert.equal(state.playMusicInfo.musicInfo, b, 'the finished restored track stays selected')
    }
  }
}

async function main() {
  await caseSuccess()
  await caseApplyReject()
  await caseStaleParse()
  await casePlayingDuringResolve()
  await caseRestoreProgress()
  await caseRestoreDownload()
  await caseShuffleSelection()
  await caseQueueCompletion()
  await caseQueueModes()
  await caseQueueDownloadsAndTemporary()
  await caseTrialListCompletion()
  await caseTrialListWithPlayLater()
  await caseTrialListCleanupGuards()
  await caseQueueRestore()
  console.log('player-loading regression: 14/14 cases passed')
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
