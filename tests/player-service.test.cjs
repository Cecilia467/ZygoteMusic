const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

test('foreground runtime registers playback listeners without Headless JS and only once', async() => {
  const listeners = new Map()
  const emitted = []
  const events = Object.fromEntries(['RemotePlay', 'RemotePause', 'RemoteNext', 'RemotePrevious', 'RemoteStop', 'PlaybackError', 'RemoteSeek', 'PlaybackState', 'PlaybackTrackChanged'].map(key => [key, key]))
  const states = Object.fromEntries(['None', 'Ready', 'Stopped', 'Paused', 'Playing', 'Buffering', 'Connecting'].map(key => [key, key]))
  let headlessRegistrations = 0
  let pauses = 0
  let currentTrackId = 'song__//load__//audio'
  const player = {
    addEventListener(event, callback) { assert.ok(!listeners.has(event)); listeners.set(event, callback) },
    registerPlaybackService() { headlessRegistrations++ },
    pause: async() => { pauses++ },
  }
  const globalState = { lx: { playerStatus: {}, gettingUrlId: '', playerTrackId: 'song', isPlayedStop: false }, app_event: new Proxy({}, { get: (_, key) => (...args) => emitted.push([key, ...args]) }) }
  const imports = {
    'react-native-track-player': { __esModule: true, default: player, State: states, Event: events },
    './utils': { isTempId: (id = globalState.lx.playerTrackId) => !id || id.endsWith('//default'), isEmpty: id => id.endsWith('//default'), isStoppedTrack: id => id === 'stop//default' },
    '@/core/common': { exitApp() {} },
    './playList': { getCurrentTrack: async() => ({ id: currentTrackId, musicId: 'song' }) },
    '@/store/player/state': { playMusicInfo: { musicInfo: { id: 'song' } } },
    '@/core/player/player': { pause: async() => { pauses++ }, play() {}, playNext() {}, playPrev() {} },
  }
  const filename = path.resolve(__dirname, '../src/plugins/player/service.ts')
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText
  const module = { exports: {} }
  vm.runInNewContext(compiled, { module, exports: module.exports, require: name => { assert.ok(name in imports, name); return imports[name] }, global: globalState, console }, { filename })
  module.exports.default()
  module.exports.default()
  assert.equal(headlessRegistrations, 0)
  assert.equal(listeners.size, 9)
  await listeners.get(events.PlaybackState)({ state: states.Playing })
  assert.ok(emitted.some(([event]) => event === 'playerPlaying'))
  assert.ok(emitted.some(([event]) => event === 'play'))
  await listeners.get(events.PlaybackState)({ state: states.Paused })
  assert.ok(emitted.some(([event]) => event === 'pause'))
  await listeners.get(events.RemotePause)()
  assert.equal(pauses, 1)
  await listeners.get(events.PlaybackTrackChanged)({ track: 0 })
  assert.equal(globalState.lx.playerTrackId, 'song__//load__//audio')

  emitted.length = 0
  currentTrackId = 'stop//default'
  await listeners.get(events.PlaybackTrackChanged)({ track: 0, nextTrack: 1 })
  assert.equal(globalState.lx.playerTrackId, 'stop//default')
  assert.deepEqual(emitted, [])
  assert.equal(pauses, 1)

  globalState.lx.playerTrackId = 'song__//load__//audio'
  currentTrackId = 'song__//load__//default'
  await listeners.get(events.PlaybackTrackChanged)({ track: 0, nextTrack: 1 })
  await listeners.get(events.PlaybackTrackChanged)({ track: 0, nextTrack: 1 })
  assert.equal(emitted.filter(([event]) => event === 'playerEnded').length, 1)
  assert.equal(pauses, 2)

  emitted.length = 0
  globalState.lx.playerTrackId = 'song__//fail__//audio'
  await listeners.get(events.PlaybackError)(new Error('test playback error'))
  currentTrackId = 'song__//fail__//default'
  await listeners.get(events.PlaybackTrackChanged)({ track: 0, nextTrack: 1 })
  assert.ok(!emitted.some(([event]) => event === 'playerEnded'))
  assert.equal(pauses, 2)

  globalState.lx.playerTrackId = 'song__//old__//audio'
  currentTrackId = 'song__//other-load__//default'
  await listeners.get(events.PlaybackTrackChanged)({ track: 0, nextTrack: 1 })
  assert.ok(!emitted.some(([event]) => event === 'playerEnded'))
})
