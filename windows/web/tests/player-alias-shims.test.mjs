// Smoke tests for the actual Vite alias targets:
//   react-native-track-player  -> windows/web/shims/react-native-track-player.ts
//   react-native-background-timer -> windows/web/shims/react-native-background-timer.ts
//   @/utils/nativeModules/lyricDesktop -> windows/web/shims/player/lyricDesktop.ts
//
// Node >= 23.6 can import these .ts wrappers directly (type stripping), so this
// file checks that the exports the app imports are really reachable through
// the same modules Vite aliases, and that the default TrackPlayer singleton
// boots with only a global `Audio` constructor (no DOM).
//
// Run with: node --test windows/web/tests/player*.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import TrackPlayer, {
  Capability,
  Event,
  PitchAlgorithm,
  RatingType,
  RepeatMode,
  State,
  TrackType,
  createTrackPlayer,
} from '../shims/react-native-track-player.ts'
import BackgroundTimer from '../shims/react-native-background-timer.ts'
import * as lyricDesktop from '../shims/player/lyricDesktop.ts'
import { FakeAudio, flush } from '../shims/player/testing/fake-audio.mjs'

const TRACK_PLAYER_METHODS = [
  'setupPlayer',
  'destroy',
  'registerPlaybackService',
  'addEventListener',
  'add',
  'remove',
  'removeUpcomingTracks',
  'skip',
  'skipToNext',
  'skipToPrevious',
  'updateOptions',
  'updateMetadataForTrack',
  'clearNowPlayingMetadata',
  'updateNowPlayingMetadata',
  'updateNowPlayingTitles',
  'reset',
  'play',
  'pause',
  'stop',
  'seekTo',
  'setVolume',
  'setRate',
  'setRepeatMode',
  'getVolume',
  'getRate',
  'getTrack',
  'getQueue',
  'getCurrentTrack',
  'getDuration',
  'getBufferedPosition',
  'getPosition',
  'getState',
  'getRepeatMode',
  'isCached',
  'getCacheSize',
  'clearCache',
]

test('react-native-track-player alias exports the full fork API and constants', () => {
  for (const name of TRACK_PLAYER_METHODS) {
    assert.equal(typeof TrackPlayer[name], 'function', 'TrackPlayer.' + name)
  }
  assert.equal(typeof createTrackPlayer, 'function')
  // Constants match the fork's Android native values (see engine.mjs header).
  assert.equal(State.None, 0)
  assert.equal(State.Stopped, 1)
  assert.equal(State.Ready, 2)
  assert.equal(State.Paused, 2)
  assert.equal(State.Playing, 3)
  assert.equal(State.Buffering, 6)
  assert.equal(State.Connecting, 8)
  assert.equal(RepeatMode.Off, 0)
  assert.equal(RepeatMode.Track, 1)
  assert.equal(RepeatMode.Queue, 2)
  assert.equal(Event.PlaybackState, 'playback-state')
  assert.equal(Event.PlaybackError, 'playback-error')
  assert.equal(Event.PlaybackQueueEnded, 'playback-queue-ended')
  assert.equal(Event.PlaybackTrackChanged, 'playback-track-changed')
  assert.equal(Event.RemotePlay, 'remote-play')
  assert.equal(Event.RemotePause, 'remote-pause')
  assert.equal(Event.RemoteStop, 'remote-stop')
  assert.equal(Event.RemoteNext, 'remote-next')
  assert.equal(Event.RemotePrevious, 'remote-previous')
  assert.equal(Event.RemoteSeek, 'remote-seek')
  // Capabilities: the six the app passes to updateOptions().
  for (const name of ['Play', 'Pause', 'Stop', 'SeekTo', 'SkipToNext', 'SkipToPrevious']) {
    assert.equal(typeof Capability[name], 'number', 'Capability.' + name)
  }
  assert.equal(typeof TrackType.Default, 'string')
  assert.equal(typeof PitchAlgorithm.Music, 'number')
  assert.equal(typeof RatingType.Heart, 'number')
})

test('react-native-background-timer alias exposes the native API surface', () => {
  for (const name of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'runBackgroundTimer', 'stopBackgroundTimer', 'start', 'stop', 'backgroundClockMethod']) {
    assert.equal(typeof BackgroundTimer[name], 'function', 'BackgroundTimer.' + name)
  }
  // The four methods the app actually calls return numeric ids.
  let fired = false
  const id = BackgroundTimer.setTimeout(function () {
    fired = true
  }, 1)
  assert.equal(typeof id, 'number')
  assert.ok(id > 0)
  BackgroundTimer.clearTimeout(id)
  const intervalId = BackgroundTimer.setInterval(function () {}, 1000)
  assert.equal(typeof intervalId, 'number')
  BackgroundTimer.clearInterval(intervalId)
  assert.equal(fired, false)
})

test('lyricDesktop alias exposes every symbol imported by src/core/desktopLyric.ts and core/common.ts', () => {
  const expected = [
    'setSendLyricTextEvent',
    'showDesktopLyricView',
    'hideDesktopLyricView',
    'play',
    'pause',
    'setLyric',
    'setPlaybackRate',
    'toggleTranslation',
    'toggleRoma',
    'toggleLock',
    'setColor',
    'setAlpha',
    'setTextSize',
    'setShowToggleAnima',
    'setSingleLine',
    'setPosition',
    'setMaxLineNum',
    'setWidth',
    'setLyricTextPosition',
    'checkOverlayPermission',
    'openOverlayPermissionActivity',
    'onPositionChange',
    'onLyricLinePlay',
  ]
  for (const name of expected) assert.equal(typeof lyricDesktop[name], 'function', 'lyricDesktop.' + name)
})

test('the default singleton boots from a global Audio constructor and installs __ZYGOTE_PLAYER__', async () => {
  const created = []
  class GlobalFakeAudio extends FakeAudio {
    constructor() {
      super()
      created.push(this)
    }
  }
  const previousAudio = globalThis.Audio
  globalThis.Audio = GlobalFakeAudio
  try {
    assert.equal(globalThis.__ZYGOTE_PLAYER__, undefined, 'importing the shim has no global side effects')
    const states = []
    const trackChanges = []
    const remote = []
    const sub1 = TrackPlayer.addEventListener(Event.PlaybackState, (p) => states.push(p.state))
    const sub2 = TrackPlayer.addEventListener(Event.PlaybackTrackChanged, (p) => trackChanges.push(p))
    const sub3 = TrackPlayer.addEventListener(Event.RemoteNext, (p) => remote.push(p))
    // Registering listeners before setupPlayer must work (service.ts does this).
    await TrackPlayer.setupPlayer({ maxBuffer: 1000, handleAudioFocus: true, audioOffload: false, autoUpdateMetadata: false })
    assert.equal(created.length, 1, 'setupPlayer created one HTMLAudioElement via global Audio')
    const fake = created[0]
    await TrackPlayer.updateOptions({ capabilities: [Capability.Play, Capability.Pause] })
    await TrackPlayer.add([
      { id: 'm1__//0.5__//https://cdn.test/m1.mp3', url: 'https://cdn.test/m1.mp3', musicId: 'm1', duration: 0 },
      { id: 'm1__//0.5__//default', url: 'assets/Silence02s.mp3', musicId: 'm1', duration: 0 },
    ])
    await TrackPlayer.skip(0)
    fake.ready(180)
    await TrackPlayer.play()
    await flush()
    assert.deepEqual(states, [State.Connecting, State.Paused, State.Playing])
    assert.equal(await TrackPlayer.getState(), State.Playing)
    assert.equal(await TrackPlayer.getDuration(), 180)
    assert.equal(await TrackPlayer.getPosition(), 0)
    assert.equal(trackChanges[0].nextTrack, 0)

    // The optional native bridge is installed by setupPlayer.
    const bridge = globalThis.__ZYGOTE_PLAYER__
    assert.ok(bridge)
    assert.equal(bridge.getState(), State.Playing)
    assert.equal(bridge.getCurrentTrack(), 0)
    assert.equal(bridge.getQueue().length, 2)
    bridge.remoteNext()
    assert.deepEqual(remote, [{}])
    const seen = []
    const off = bridge.subscribe((message) => seen.push(message))
    await TrackPlayer.pause()
    assert.ok(seen.some((m) => m.type === Event.PlaybackState && m.data.state === State.Paused))
    off()

    // Natural end reaches the placeholder and reports the fork's payload.
    await TrackPlayer.play()
    await flush()
    fake.finish()
    await flush()
    const ending = trackChanges[trackChanges.length - 1]
    assert.deepEqual(ending, { track: 0, position: 180, nextTrack: 1 })
    assert.equal(await TrackPlayer.getCurrentTrack(), 1)

    await TrackPlayer.destroy()
    assert.equal(globalThis.__ZYGOTE_PLAYER__, undefined)
    sub1.remove()
    sub2.remove()
    sub3.remove()
    assert.equal(await TrackPlayer.getState(), State.None)
  } finally {
    if (previousAudio === undefined) delete globalThis.Audio
    else globalThis.Audio = previousAudio
    delete globalThis.__ZYGOTE_PLAYER__
  }
})
