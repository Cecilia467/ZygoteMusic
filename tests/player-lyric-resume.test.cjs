const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const ts = require('typescript')

const savedLyric = '[offset:200]\n[00:00.00]First line\n[00:09.00]Saved line\n[00:20.00]Later line'
const result = lyric => ({ lyric, rawlrcInfo: { lyric } })
const tick = () => new Promise(resolve => setImmediate(resolve))

function deferred() {
  let done
  const promise = new Promise(resolve => { done = resolve })
  return { promise, resolve: done }
}

async function setup() {
  const appEvent = new EventEmitter()
  const stateEvent = new EventEmitter()
  const globals = { app_event: appEvent, state_event: stateEvent, lx: { restorePlayInfo: null }, i18n: { t: key => key } }
  for (const event of ['pause', 'picUpdated', 'lyricUpdated']) appEvent[event] = () => appEvent.emit(event)
  const setting = { 'player.isSavePlayTime': true, 'player.playbackRate': 1 }
  const state = {
    isPlay: false,
    playMusicInfo: { listId: null, musicInfo: null },
    playInfo: { playerListId: null },
    musicInfo: { id: null, lrc: null },
    progress: { nowPlayTime: 0, maxPlayTime: 0 },
    tempPlayList: [],
  }
  const list = ['saved', 'other', 'unavailable'].map(id => ({ id, name: id, source: 'kw', meta: {} }))
  const noop = () => {}
  const asyncNoop = async() => {}
  let lyricResult = () => Promise.resolve(result(savedLyric))
  let position = () => Promise.resolve(9)
  const desktopSeekCalls = []
  let render
  let nextFrame = 0
  const frames = new Map()
  const imports = {
    react: {
      useSyncExternalStore(subscribe, getSnapshot) {
        render = { subscribe, getSnapshot }
        return getSnapshot()
      },
    },
    '@/store/player/state': state,
    '@/store/setting/state': { setting },
    '@/plugins/player': { getPosition: () => position(), isInitialized: () => true, setStop: asyncNoop, initTrackInfo: asyncNoop },
    '@/plugins/player/utils': { updateNowPlayingTitles: asyncNoop },
    '@/core/desktopLyric': {
      playDesktopLyric: asyncNoop,
      seekDesktopLyric: async time => { desktopSeekCalls.push(time) },
      setDesktopLyric: asyncNoop,
      pauseDesktopLyric: asyncNoop,
      setDesktopLyricPlaybackRate: asyncNoop,
      toggleDesktopLyricTranslation: asyncNoop,
      toggleDesktopLyricRoma: asyncNoop,
      onDesktopLyricPositionChange: noop,
      onLyricLinePlay: noop,
    },
    '@/core/common': {},
    '@/core/player/playInfo': {
      getList: () => list,
      setPlayListId: listId => { state.playInfo.playerListId = listId },
      setPlayMusicInfo(listId, musicInfo, isTempPlay) {
        state.playMusicInfo = { listId, musicInfo, isTempPlay }
        stateEvent.emit('playMusicInfoChanged', state.playMusicInfo)
        state.musicInfo = { id: musicInfo?.id ?? null, lrc: null }
        state.progress = { nowPlayTime: 0, maxPlayTime: 0 }
      },
      setMusicInfo: info => Object.assign(state.musicInfo, info),
    },
    '@/core/player/playStatus': { setStatusText: text => { state.statusText = text } },
    '@/core/player/player': { reloadLyrics: noop },
    '@/core/player/progress': { setProgress: (nowPlayTime, maxPlayTime) => { state.progress = { nowPlayTime, maxPlayTime } } },
    '@/core/player/playedList': { clearPlayedList: noop },
    '@/core/player/tempPlayList': { clearTempPlayeList: noop },
    '@/core/music': { getPicPath: async() => '', getLyricInfo: ({ musicInfo }) => lyricResult(musicInfo) },
    '@/utils/message': {},
    '@/utils/common': {},
    './utils': {},
    './playedStop': { setPlayedStop: () => {} },
    'react-native-background-timer': {},
    '@/utils/tools': { debounceBackgroundTimer: () => noop },
    '@/config/constant': {},
    '@/core/list': {},
    '@/core/dislikeList': {},
    '@/store/dislikeList': {},
  }

  function load(filename) {
    const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const module = { exports: {} }
    vm.runInNewContext(compiled, {
      module,
      exports: module.exports,
      require(name) { assert.ok(name in imports, name); return imports[name] },
      global: globals,
      console,
      performance: { now: () => 0 },
      window: {
        requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame },
        cancelAnimationFrame(id) { frames.delete(id) },
      },
    }, { filename })
    return module.exports
  }

  const src = filename => path.resolve(__dirname, '../src', filename)
  imports['lrc-file-parser'] = load(path.join(path.dirname(require.resolve('lrc-file-parser')), 'lrc-file-parser.esm.js'))
  const plugin = imports['@/plugins/lyric'] = load(src('plugins/lyric.ts'))
  const lyric = imports['@/core/lyric'] = load(src('core/lyric.ts'))
  const player = load(src('core/player/player.ts'))
  const init = load(src('core/init/player/lyric.ts')).default
  await init(setting)

  return {
    appEvent,
    state,
    setting,
    lyric,
    player,
    frames,
    desktopSeekCalls,
    setLyricResult: fn => { lyricResult = fn },
    setArtworkResult: fn => { imports['@/core/music'].getPicPath = fn },
    setPosition: fn => { position = fn },
    restore: (time, index = 0) => {
      globals.lx.restorePlayInfo = { time, maxTime: 120, listId: 'list', index }
      return player.playList('list', index)
    },
    clearSelection: () => imports['@/core/player/playInfo'].setPlayMusicInfo(null, null),
    line: (autoUpdate = true) => plugin.useLrcPlay(autoUpdate),
    subscription: () => render,
  }
}

test('cold restore publishes the paused line at the saved position without starting a lyric timer', async() => {
  const app = await setup()
  await app.restore(8.8)
  assert.equal(app.state.progress.nowPlayTime, 8.8)
  assert.equal(app.line().text, 'Saved line')
  assert.equal(app.frames.size, 0)
  await app.lyric.toggleTranslation(true)
  assert.equal(app.line().text, 'Saved line')
  app.appEvent.emit('setProgress', 25)
  assert.equal(app.line().text, 'Later line')
  assert.equal(app.frames.size, 0)
})

test('delayed artwork from a previous selection cannot replace the current background', async() => {
  const app = await setup()
  const old = deferred()
  app.setArtworkResult(() => old.promise)
  await app.restore(9)
  app.setArtworkResult(async() => 'current.jpg')
  await app.restore(0, 1)
  old.resolve('previous.jpg')
  await tick()
  assert.equal(app.state.musicInfo.pic, 'current.jpg')
})

test('cold restore uses zero when saving playback position is disabled', async() => {
  const app = await setup()
  app.setting['player.isSavePlayTime'] = false
  await app.restore(25)
  assert.equal(app.state.progress.nowPlayTime, 0)
  assert.equal(app.line().text, 'First line')
})

test('pause and stop keep the selected line across suspension of the player-bar subscription', async() => {
  const app = await setup()
  await app.restore(0)
  const before = app.line()
  const events = []
  const { subscribe, getSnapshot } = app.subscription()
  const unsubscribe = subscribe(() => events.push(getSnapshot().text))
  app.state.isPlay = true
  app.appEvent.emit('play')
  await tick()
  assert.deepEqual(events, ['Saved line'])
  assert.equal(app.frames.size, 1)
  unsubscribe()
  app.line(false)
  app.state.isPlay = false
  app.appEvent.emit('pause')
  app.appEvent.emit('stop')
  app.state.progress.nowPlayTime = 0
  app.appEvent.emit('lyricUpdated')
  await tick()
  assert.equal(app.line().text, 'Saved line')
  assert.equal(before.text, 'First line')
  assert.equal(app.frames.size, 0)
})

test('changing or clearing selection invalidates old lyric data and a pending native clock read', async() => {
  const app = await setup()
  await app.restore(9)
  const oldPosition = deferred()
  app.setPosition(() => oldPosition.promise)
  app.state.isPlay = true
  app.appEvent.emit('play')
  app.state.isPlay = false
  const newLyrics = deferred()
  app.setLyricResult(() => newLyrics.promise)
  await app.restore(0, 1)
  assert.equal(app.line().text, '')
  newLyrics.resolve(result('[00:00.00]Other song\n[00:10.00]Wrong position'))
  await tick()
  app.state.isPlay = true
  oldPosition.resolve(15)
  await tick()
  assert.equal(app.line().text, 'Other song')
  app.clearSelection()
  assert.equal(app.line().text, '')
})

test('seeking while playing invalidates a pending native clock read from an earlier play event', async() => {
  const app = await setup()
  await app.restore(9)
  const stalePosition = deferred()
  app.setPosition(() => stalePosition.promise)
  app.state.isPlay = true
  app.appEvent.emit('play')
  await tick()
  app.appEvent.emit('setProgress', 25)
  assert.equal(app.line().text, 'Later line')
  stalePosition.resolve(5)
  await tick()
  assert.equal(app.line().text, 'Later line', '迟到位置不得把歌词时间轴拉回拖动前')
})

test('a late lyric fetch for a restored selection cannot overwrite lyrics after reselecting the same song', async() => {
  const app = await setup()
  const oldLyrics = deferred()
  app.setLyricResult(() => oldLyrics.promise)
  await app.restore(9)
  app.setLyricResult(() => Promise.resolve(result('[00:00.00]Current result')))
  await app.restore(0)
  oldLyrics.resolve(result(savedLyric))
  await tick()
  assert.equal(app.line().text, 'Current result')
  assert.equal(app.state.musicInfo.lrc, '[00:00.00]Current result')
  app.setLyricResult(() => Promise.resolve(result('')))
  await app.restore(0, 2)
  assert.equal(app.line().text, '')
})

test('a paused lyric load re-seeks the desktop lyric to the current line instead of leaving it blank', async() => {
  const app = await setup()
  await app.restore(8.8)
  await tick()
  assert.ok(app.desktopSeekCalls.includes(8800), 'paused lyric set should reposition desktop lyric at nowPlayTime')
})

test('play falls back to the stored progress when the native position cannot be read', async() => {
  const app = await setup()
  await app.restore(0)
  app.setPosition(() => Promise.reject(new Error('Unknown position')))
  app.state.isPlay = true
  app.state.progress.nowPlayTime = 20
  app.appEvent.emit('play')
  await tick()
  assert.equal(app.line().text, 'Later line', 'fallback must resume the lyric timeline at nowPlayTime')
})
