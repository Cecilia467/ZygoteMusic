const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const ts = require('typescript')

function setup() {
  const appEvent = new EventEmitter()
  const stateEvent = new EventEmitter()
  const state = {
    isPlay: false,
    playMusicInfo: { listId: 'list', musicInfo: { id: 'song', interval: '03:00' }, isTempPlay: false },
    playInfo: { playIndex: 0, playerListId: 'list', playerPlayIndex: 0 },
    completedQueueIds: new Set(),
    musicInfo: { id: 'song' },
    progress: { nowPlayTime: 0, maxPlayTime: 0 },
  }
  const setting = { 'player.isSavePlayTime': true, 'player.playbackRate': 1 }
  let handleScreenChange
  let position = 10
  let currentTrack = { musicId: 'song', id: 'real' }
  let deferredSave
  let nextIntervalId = 0
  const intervals = new Map()
  const saves = []
  const seeks = []
  const imports = {
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default' } },
    '@/core/list': { updateListMusics: async() => {} },
    '@/core/player/playInfo': { getList: () => [{ id: 'song' }, { id: 'next-song' }] },
    '@/core/player/progress': {
      setMaxplayTime: time => { state.progress.maxPlayTime = time },
      setNowPlayTime: time => { state.progress.nowPlayTime = time },
      setProgress: (time, maxTime) => { state.progress = { nowPlayTime: time, maxPlayTime: maxTime } },
    },
    '@/plugins/player': {
      setCurrentTime: async time => { seeks.push(time) },
      getDuration: async() => 180,
      getPosition: async() => position,
      isEmpty: () => currentTrack.id === 'placeholder',
    },
    '@/plugins/player/playList': { getCurrentTrack: async() => currentTrack },
    '@/utils/common': { formatPlayTime2: String },
    '@/utils/data': { savePlayInfo: async info => { saves.push(JSON.parse(JSON.stringify(info))) } },
    '@/utils/tools': { throttleBackgroundTimer: fn => (...args) => { deferredSave = () => fn(...args) } },
    'react-native-background-timer': {
      setInterval: fn => { intervals.set(++nextIntervalId, fn); return nextIntervalId },
      clearInterval: id => { intervals.delete(id) },
    },
    '@/store/player/state': state,
    '@/store/setting/state': { setting },
    '@/utils/nativeModules/utils': { onScreenStateChange: fn => { handleScreenChange = fn } },
    'react-native': { AppState: { addEventListener() {} } },
  }
  const filename = path.resolve(__dirname, '../src/core/init/player/playProgress.ts')
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    require: name => { assert.ok(name in imports, name); return imports[name] },
    global: { lx: { restorePlayInfo: null }, app_event: appEvent, state_event: stateEvent },
  }, { filename })
  module.exports.default()

  return {
    appEvent,
    stateEvent,
    state,
    setting,
    intervals,
    saves,
    seeks,
    setScreen: value => handleScreenChange(value),
    setPosition: value => { position = value },
    setTrack: track => { currentTrack = track },
    flushSave: () => deferredSave?.(),
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

test('screen-off playback updates saved progress and disabling the setting clears saved time', async() => {
  const app = setup()
  app.state.isPlay = true
  app.appEvent.emit('play')
  await tick()
  app.flushSave()
  assert.deepEqual(app.saves.at(-1), { listId: 'list', index: 0, time: 10, maxTime: 180 })

  app.setScreen('OFF')
  assert.equal(app.intervals.size, 1)
  app.setPosition(60)
  for (const sample of app.intervals.values()) sample()
  await tick()
  app.flushSave()
  assert.deepEqual(app.saves.at(-1), { listId: 'list', index: 0, time: 60, maxTime: 180 })

  app.setting['player.isSavePlayTime'] = false
  app.stateEvent.emit('configUpdated', ['player.isSavePlayTime'])
  assert.equal(app.intervals.size, 0)
  app.flushSave()
  assert.deepEqual(app.saves.at(-1), { listId: 'list', index: 0, time: 0, maxTime: 180 })
})

test('temporary playback and stale samples preserve the last resumable selection', async() => {
  const app = setup()
  app.state.isPlay = true
  app.appEvent.emit('play')
  await tick()
  app.flushSave()
  const saved = app.saves.at(-1)
  app.state.playMusicInfo = { listId: 'other', musicInfo: { id: 'temp' }, isTempPlay: true }
  app.appEvent.emit('musicToggled')
  app.flushSave()
  assert.equal(app.saves.length, 1)
  assert.equal(app.saves.at(-1), saved)

  app.setTrack({ musicId: 'temp', id: 'placeholder' })
  app.appEvent.emit('setProgress', 25)
  assert.equal(app.state.progress.nowPlayTime, 25)
  assert.deepEqual(app.seeks, [])
  assert.equal(app.saves.length, 1)
})


test('completed queue exclusions persist using source indices and suppress restoration of consumed anchors', () => {
  const app = setup()
  app.setting['player.isAutoCleanPlayedList'] = true
  app.state.completedQueueIds.add('song')
  app.state.playMusicInfo = { listId: 'other', musicInfo: { id: 'temporary' }, isTempPlay: true }
  app.appEvent.emit('musicToggled')
  assert.deepEqual(app.saves.at(-1), { listId: 'list', index: -1, time: 0, maxTime: 0, completedQueueIds: ['song'] })

  app.state.playMusicInfo = { listId: 'list', musicInfo: { id: 'next-song' }, isTempPlay: false }
  app.state.playInfo.playIndex = app.state.playInfo.playerPlayIndex = 1
  app.appEvent.emit('musicToggled')
  assert.deepEqual(app.saves.at(-1), { listId: 'list', index: 1, time: 0, maxTime: 0, completedQueueIds: ['song'] })

  app.state.completedQueueIds.add('next-song')
  app.state.playMusicInfo = { listId: null, musicInfo: null, isTempPlay: false }
  app.state.playInfo.playIndex = -1
  app.stateEvent.emit('playInfoChanged')
  assert.deepEqual(app.saves.at(-1), { listId: 'list', index: -1, time: 0, maxTime: 0, completedQueueIds: ['song', 'next-song'] })
})

test('trial list removal persists the successor at its new index and clears the exhausted selection', () => {
  const app = setup()
  app.setting['player.isAutoCleanPlayedList'] = true
  app.state.playInfo.playerListId = 'default'
  app.state.playMusicInfo = { listId: 'default', musicInfo: { id: 'next-song' }, isTempPlay: false }
  app.state.playInfo.playIndex = app.state.playInfo.playerPlayIndex = 1
  app.appEvent.emit('musicToggled')
  assert.deepEqual(app.saves.at(-1), { listId: 'default', index: 1, time: 0, maxTime: 0 })

  app.state.playInfo.playIndex = app.state.playInfo.playerPlayIndex = 0
  app.stateEvent.emit('playInfoChanged')
  assert.deepEqual(app.saves.at(-1), { listId: 'default', index: 0, time: 0, maxTime: 0 })

  app.state.playMusicInfo = { listId: null, musicInfo: null, isTempPlay: false }
  app.state.playInfo.playIndex = -1
  app.stateEvent.emit('playInfoChanged')
  assert.deepEqual(app.saves.at(-1), { listId: 'default', index: -1, time: 0, maxTime: 0 })
})

test('temporary playback keeps the interrupted anchor position when persisting the resumable anchor', () => {
  const app = setup()
  app.setting['player.isAutoCleanPlayedList'] = true
  app.state.tempPlayAnchorTime = 30
  app.state.progress.maxPlayTime = 180
  app.state.completedQueueIds.add('other')
  app.state.playMusicInfo = { listId: 'other', musicInfo: { id: 'temporary' }, isTempPlay: true }
  app.appEvent.emit('musicToggled')
  app.flushSave()
  assert.deepEqual(app.saves.at(-1), {
    time: 30,
    maxTime: 180,
    listId: 'list',
    index: 0,
    completedQueueIds: ['other'],
  })
})
