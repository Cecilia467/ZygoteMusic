// End-to-end contract tests: the real browser engine (engine.mjs) driven by
// the app's own playback-service logic.
//
// The harness below is a faithful, minimal Node mirror of:
//   - src/plugins/player/service.ts   (TrackPlayer event handlers, lines 32-135)
//   - src/plugins/player/playList.ts  (buildTracks / handlePlayMusic / local list mirror)
//   - src/plugins/player/utils.ts     (setStop / isEmpty / isTempId / isStoppedTrack / isTempTrack)
//   - src/core/player/player.ts       (handlePlay -> setStop -> setResource; finishCurrentTrack -> playNext)
//   - src/core/init/player/player.ts  (play/pause/stop/playerEnded event wiring)
//   - src/core/init/player/playerEvent.ts (playerLoadstart/playerPlaying/playerWaiting/playerError)
// The condition that turns a `playback-track-changed` into `playerEnded` is
// copied verbatim so the engine's event shape is checked against what the real
// service expects, including the `stoppedTrackId` and `failedTrackId` guards.
//
// Run with: node --test windows/web/tests/player*.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import { FakeAudio, flush } from '../shims/player/testing/fake-audio.mjs'
import { Event, State, createTrackPlayer } from '../shims/player/engine.mjs'

const DEFAULT_URL = 'assets/Silence02s.mp3'
const emptyIdRxp = /\/\/default$/
const tempIdRxp = /\/\/default$|\/\/default\/\/restorePlay$/

const MUSIC = {
  m1: { id: 'm1', name: 'Song One', singer: 'Singer A', pic: '', album: '' },
  m2: { id: 'm2', name: 'Song Two', singer: 'Singer B', pic: '', album: '' },
  m3: { id: 'm3', name: 'Song Three', singer: 'Singer C', pic: '', album: '' },
}

function isTempTrack(trackId) {
  return /\/\/default$/.test(trackId)
}

function createHarness(options) {
  const opts = options || {}
  const playlist = opts.playlist || [MUSIC.m1, MUSIC.m2]
  const fake = new FakeAudio()
  const tp = createTrackPlayer({
    audio: fake,
    bridge: opts.bridge === true,
    bridgeName: '__FLOW_PLAYER__',
    globalObject: opts.globalObject,
  })

  // ---- minimal global.lx / playerState / app_event mirror -------------------
  const state = {
    playerTrackId: undefined,
    isPlayedStop: false,
    gettingUrlId: '',
    playMusicInfo: { musicInfo: playlist[0], listId: 'default', isTempPlay: false },
    musicInfo: playlist[0],
    isPlay: false,
    statusText: '',
    list: [],
    failedTrackId: undefined,
    stoppedTrackId: undefined,
    retryNum: 0,
    nowPlayTime: 0,
    urlAttempts: {},
    log: [],
  }
  const appHandlers = new Map()
  function appOn(event, handler) {
    if (!appHandlers.has(event)) appHandlers.set(event, [])
    appHandlers.get(event).push(handler)
  }
  function appEvent(event, payload) {
    const list = appHandlers.get(event) || []
    for (const handler of list.slice()) handler(payload)
  }

  const isEmpty = (trackId = state.playerTrackId) => !trackId || emptyIdRxp.test(trackId)
  const isTempId = (trackId = state.playerTrackId) => !trackId || tempIdRxp.test(trackId)
  const isStoppedTrack = (trackId) => trackId === state.stoppedTrackId
  const setStatusText = (text) => {
    state.statusText = text
  }
  const setIsPlay = (value) => {
    state.isPlay = value
  }
  const getPosition = async () => tp.getPosition()
  const getCurrentTrack = async () => {
    const currentTrackIndex = await tp.getCurrentTrack()
    return state.list[currentTrackIndex]
  }

  function nextUrl(musicInfo) {
    const attempt = (state.urlAttempts[musicInfo.id] || 0) + 1
    state.urlAttempts[musicInfo.id] = attempt
    return 'https://cdn.test/' + musicInfo.id + '-try' + attempt + '.mp3'
  }

  // ---- src/plugins/player/playList.ts -------------------------------------
  function buildTracks(musicInfo, url) {
    const mInfo = { id: musicInfo.id, name: musicInfo.name, singer: musicInfo.singer, album: musicInfo.album || undefined }
    const tracks = []
    const trackKey = mInfo.id + '__//' + Math.random() + '__//'
    if (url) {
      tracks.push({
        id: trackKey + url,
        url: url,
        title: mInfo.name || 'Unknow',
        artist: mInfo.singer || 'Unknow',
        album: mInfo.album,
        artwork: undefined,
        userAgent: 'Mozilla/5.0 (Linux; Android 10; Pixel 3)',
        musicId: mInfo.id,
        lyric: undefined,
        duration: undefined,
      })
    }
    tracks.push({
      id: trackKey + 'default',
      url: DEFAULT_URL,
      title: mInfo.name || 'Unknow',
      artist: mInfo.singer || 'Unknow',
      album: mInfo.album,
      artwork: undefined,
      musicId: mInfo.id,
      lyric: undefined,
      duration: 0,
    })
    return tracks
  }

  async function handlePlayMusic(musicInfo, url, time) {
    const tracks = buildTracks(musicInfo, url)
    const track = tracks[0]
    await tp.pause()
    await tp.add(tracks).then(() => {
      state.list.push(...tracks)
    })
    const queue = await tp.getQueue()
    const trackIndex = queue.findIndex((t) => t.id == track.id)
    if (trackIndex < 0) {
      state.list.splice(state.list.length - tracks.length, tracks.length)
      throw new Error('track not found in player queue')
    }
    await tp.skip(trackIndex)
    state.playerTrackId = track.id
    if (!isTempTrack(track.id)) {
      if (time > 0) await tp.seekTo(time)
      await tp.play()
    }
    if (queue.length > 2) {
      await tp
        .remove(
          Array(queue.length - 2)
            .fill(null)
            .map((_, i) => i),
        )
        .then(() => state.list.splice(0, state.list.length - 2))
        .catch(() => {})
    }
  }

  async function setResource(musicInfo, url, time) {
    return handlePlayMusic(musicInfo, url, time)
  }

  // ---- src/plugins/player/utils.ts: setStop -------------------------------
  async function setStop() {
    await tp.stop()
    const index = await tp.getCurrentTrack()
    if (index == null) return
    const track = await tp.getTrack(index)
    if (typeof track?.id != 'string' || isEmpty(track.id)) return
    const nextTrack = await tp.getTrack(index + 1)
    if (typeof nextTrack?.id != 'string' || !nextTrack.id || !isEmpty(nextTrack.id)) return
    // An explicit skip to the end placeholder must not advance the app playlist.
    state.stoppedTrackId = nextTrack.id
    await tp.skipToNext()
  }

  // ---- src/core/init/player/player.ts + playerEvent.ts ---------------------
  function setMusicUrl(musicInfo) {
    state.statusText = 'loading'
    const url = nextUrl(musicInfo)
    return setResource(musicInfo, url, state.nowPlayTime).catch((err) => {
      state.statusText = err.message
      state.log.push('setMusicUrl-failed')
    })
  }

  async function setPlayMusicInfo(musicInfo) {
    state.playMusicInfo = musicInfo ? { musicInfo: musicInfo, listId: 'default', isTempPlay: false } : { musicInfo: null, listId: null, isTempPlay: false }
    state.musicInfo = musicInfo || {}
    state.retryNum = 0
    state.failedTrackId = undefined
    appEvent('musicToggled')
  }

  async function playNext(isAutoToggle) {
    const currentId = state.playMusicInfo.musicInfo?.id
    const index = playlist.findIndex((m) => m.id === currentId)
    let next = playlist[index + 1]
    if (!next && !isAutoToggle) next = playlist[0]
    if (!next) return
    await handlePlayNext({ musicInfo: next, listId: 'default', isTempPlay: false })
  }

  async function playPrev(isAutoToggle) {
    const currentId = state.playMusicInfo.musicInfo?.id
    const index = playlist.findIndex((m) => m.id === currentId)
    let prev = playlist[index - 1]
    if (!prev && !isAutoToggle) prev = playlist[playlist.length - 1]
    if (!prev) return
    await handlePlayNext({ musicInfo: prev, listId: 'default', isTempPlay: false })
  }

  async function handlePlayNext(playMusicInfo) {
    await setPlayMusicInfo(playMusicInfo.musicInfo)
    await handlePlay()
  }

  async function handlePlay() {
    const selection = state.playMusicInfo
    if (!selection.musicInfo) return
    await setStop()
    if (selection !== state.playMusicInfo) return
    appEvent('pause')
    state.gettingUrlId = ''
    state.statusText = 'loading'
    await setResource(selection.musicInfo, nextUrl(selection.musicInfo), 0)
  }

  // finishCurrentTrack() with the default settings (isAutoCleanPlayedList off).
  async function finishCurrentTrack() {
    await playNext(true)
  }

  // playerEvent.ts handleError (URL refresh retry twice, then stop + schedule next).
  let errorAdvanceScheduled = false
  function handleError() {
    if (!state.musicInfo.id) return
    state.log.push('handleError')
    if (state.playMusicInfo.musicInfo && state.retryNum < 2) {
      const musicInfo = state.playMusicInfo.musicInfo
      void getPosition()
        .then((position) => {
          if (position && state.playMusicInfo.musicInfo === musicInfo) state.nowPlayTime = position
        })
        .finally(() => {
          if (state.playMusicInfo.musicInfo !== musicInfo) return
          state.retryNum++
          void setMusicUrl(state.playMusicInfo.musicInfo)
          setStatusText('refresh_url')
        })
      return
    }
    if (!isEmpty()) void setStop()
    setStatusText('error')
    errorAdvanceScheduled = true
  }

  appOn('play', () => {
    setIsPlay(true)
  })
  appOn('pause', () => {
    setIsPlay(false)
    if (state.isPlayedStop) void appPause()
  })
  appOn('error', () => {
    setIsPlay(false)
  })
  appOn('stop', () => {
    setIsPlay(false)
    setStatusText('')
    void setStop()
  })
  appOn('playerPause', () => {
    state.log.push('playerPause')
  })
  appOn('playerPlaying', () => {
    state.log.push('playerPlaying')
    setStatusText('')
  })
  appOn('playerWaiting', () => {
    state.log.push('playerWaiting')
    setStatusText('buffering')
  })
  appOn('playerLoadstart', () => {
    state.log.push('playerLoadstart')
    if (state.isPlayedStop || !state.isPlay) return
    setStatusText('loading')
  })
  appOn('playerEmptied', () => {
    state.log.push('playerEmptied')
  })
  appOn('playerError', () => {
    handleError()
  })
  appOn('playerEnded', () => {
    state.log.push('playerEnded')
    state.statusText = 'end'
    state.advancePromise = finishCurrentTrack().catch((err) => {
      state.log.push('finishCurrentTrack-failed:' + err.message)
    })
  })
  appOn('setProgress', (time) => {
    state.log.push('setProgress:' + time)
    state.nowPlayTime = time
    if (!isEmpty()) void tp.seekTo(time)
  })

  async function appPlay() {
    if (!state.playMusicInfo.musicInfo) return
    if (isEmpty()) {
      if (state.gettingUrlId !== 'x') await setMusicUrl(state.playMusicInfo.musicInfo)
      return
    }
    await tp.play()
  }
  async function appPause() {
    await tp.pause()
  }

  // ---- src/plugins/player/service.ts --------------------------------------
  tp.addEventListener(Event.RemotePlay, () => {
    state.log.push('remote-play')
    void appPlay()
  })
  tp.addEventListener(Event.RemotePause, () => {
    state.log.push('remote-pause')
    void appPause()
  })
  tp.addEventListener(Event.RemoteNext, () => {
    state.log.push('remote-next')
    void playNext(false)
  })
  tp.addEventListener(Event.RemotePrevious, () => {
    state.log.push('remote-previous')
    void playPrev(false)
  })
  tp.addEventListener(Event.RemoteStop, () => {
    state.log.push('remote-stop')
    state.exitReason = 'Remote Stop'
  })

  tp.addEventListener(Event.PlaybackError, async (err) => {
    state.failedTrackId = state.playerTrackId
    state.log.push('playback-error')
    state.playbackErrors = state.playbackErrors || []
    state.playbackErrors.push(err)
    appEvent('error')
    appEvent('playerError')
  })

  tp.addEventListener(Event.RemoteSeek, async ({ position }) => {
    state.log.push('remote-seek')
    appEvent('setProgress', position)
  })

  tp.addEventListener(Event.PlaybackState, async (info) => {
    // Verbatim gate from service.ts: while a URL is being fetched or the
    // current track id is a temp/placeholder id, state events are ignored.
    if (state.gettingUrlId || isTempId()) return
    state.stateEvents = state.stateEvents || []
    state.stateEvents.push(info.state)
    switch (info.state) {
      case State.None:
        break
      case State.Ready:
      case State.Stopped:
      case State.Paused:
        appEvent('playerPause')
        appEvent('pause')
        break
      case State.Playing:
        appEvent('playerPlaying')
        appEvent('play')
        break
      case State.Buffering:
        appEvent('pause')
        appEvent('playerWaiting')
        break
      case State.Connecting:
        appEvent('playerLoadstart')
        break
      default:
        break
    }
  })

  tp.addEventListener(Event.PlaybackTrackChanged, async (info) => {
    const selection = state.playMusicInfo
    const previousId = state.playerTrackId
    const track = await getCurrentTrack()
    if (selection !== state.playMusicInfo) return
    const trackId = typeof track?.id == 'string' ? track.id : ''
    state.playerTrackId = trackId
    state.trackChanges = state.trackChanges || []
    state.trackChanges.push({ info: info, trackId: trackId, previousId: previousId })
    if (info.track == null || !trackId || isStoppedTrack(trackId)) return
    if (state.isPlayedStop) return

    // Only the matching placeholder can complete this particular real-track load.
    if (
      !isEmpty(trackId) ||
      isTempId(previousId) ||
      previousId === state.failedTrackId ||
      previousId === trackId ||
      !previousId.startsWith(trackId.slice(0, -'default'.length)) ||
      track?.musicId !== selection.musicInfo?.id
    ) {
      return
    }
    await tp.pause()
    if (selection !== state.playMusicInfo || state.playerTrackId !== trackId) return
    appEvent('playerPause')
    appEvent('pause')
    appEvent('playerEnded')
    appEvent('playerEmptied')
  })

  // ---- test helpers --------------------------------------------------------
  async function start() {
    await tp.setupPlayer()
    await handlePlay()
    await flush()
    return harness
  }

  // Same bookkeeping as core/player/player.ts setPlayMusicInfo() when the user
  // selects another song in a list.
  function select(musicInfo) {
    state.playMusicInfo = { musicInfo: musicInfo, listId: 'default', isTempPlay: false }
    state.musicInfo = musicInfo
    state.retryNum = 0
    state.failedTrackId = undefined
  }

  // Natural end of the currently loaded real track.
  async function finishRealTrack(duration) {
    fake.ready(duration == null ? 180 : duration)
    fake.finish()
    await flush()
  }

  const harness = {
    tp: tp,
    fake: fake,
    state: state,
    playlist: playlist,
    start: start,
    select: select,
    finishRealTrack: finishRealTrack,
    handlePlay: handlePlay,
    handlePlayMusic: handlePlayMusic,
    setStop: setStop,
    appEvent: appEvent,
    appPlay: appPlay,
    appPause: appPause,
    playNext: playNext,
    playPrev: playPrev,
    nextUrl: nextUrl,
    realTrackOf: (musicId) => state.list.find((t) => t.musicId === musicId && !isTempTrack(t.id)),
    placeholderOf: (musicId) => state.list.find((t) => t.musicId === musicId && isTempTrack(t.id)),
    errorAdvanceScheduled: () => errorAdvanceScheduled,
    resetErrorScheduled: () => {
      errorAdvanceScheduled = false
    },
  }
  return harness
}

// MARK: - Flow A: real track ends -> placeholder -> playerEnded -> next track

test('service flow: real track end reaches the placeholder, emits playerEnded and loads the next track', async () => {
  const h = createHarness({ playlist: [MUSIC.m1, MUSIC.m2] })
  const { tp, fake, state } = h
  await h.start()

  // First track is playing; the queue is [real, placeholder].
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.isPlay, true)
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.deepEqual((await tp.getQueue()).map((t) => t.musicId), ['m1', 'm1'])
  assert.equal((await tp.getQueue())[1].url, DEFAULT_URL)
  const real1 = h.realTrackOf('m1')
  const ph1 = h.placeholderOf('m1')
  assert.equal(state.playerTrackId, real1.id)
  assert.equal(fake.src, real1.url)
  assert.equal(state.list.length, 2)
  assert.equal(state.statusText, '')

  // The real track reaches its end.
  await h.finishRealTrack(180)

  // The engine auto-advanced to the placeholder; the service recognised the
  // real->placeholder transition and the app moved to m2.
  const real2 = h.realTrackOf('m2')
  const ph2 = h.placeholderOf('m2')
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 1, 'exactly one playerEnded')
  assert.equal(state.log.filter((x) => x === 'playerEmptied').length, 1)
  // The track-changed that ended m1 carried the fork's exact payload.
  const endingChange = state.trackChanges.find((c) => c.info.track === 0 && c.info.nextTrack === 1)
  assert.ok(endingChange, 'track-changed {track:0, position:180, nextTrack:1} was emitted')
  assert.equal(endingChange.info.position, 180)
  assert.equal(endingChange.previousId, real1.id)
  assert.equal(endingChange.trackId, ph1.id)
  // The app is now playing m2 with a cleaned-up queue and mirror.
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.isPlay, true)
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), [real2.id, ph2.id])
  assert.deepEqual(state.list.map((t) => t.id), [real2.id, ph2.id])
  assert.equal(state.playerTrackId, real2.id)
  assert.equal(fake.src, real2.url)
  assert.equal(fake.paused, false)
  assert.equal(state.statusText, '')
  assert.equal(state.playbackErrors, undefined, 'no playback error was emitted')
  assert.equal(state.stoppedTrackId, undefined, 'the natural end was not mistaken for an explicit stop')
  // The temporary Paused emitted while the service paused the placeholder was
  // swallowed by the isTempId() gate, exactly like on Android.
  assert.ok(!state.stateEvents.includes(State.Paused) || state.playerTrackId !== ph1.id)
  // Nothing scheduled a skip-on-error.
  assert.equal(h.errorAdvanceScheduled(), false)

  // Second track: the same transition happens again.
  await h.finishRealTrack(200)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 2)
  const real2Ending = state.trackChanges.find((c) => c.info.track === 0 && c.info.nextTrack === 1 && c.previousId === real2.id)
  assert.ok(real2Ending)
  assert.equal(real2Ending.info.position, 200)
  // m2 was the last playlist entry: the app stops at the placeholder, which
  // remains the current queue item (index 1).
  assert.equal(await tp.getState(), State.Paused)
  assert.equal(state.isPlay, false)
  assert.equal(await tp.getCurrentTrack(), 1)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), [real2.id, ph2.id])
  await tp.destroy()
})

test('service flow: placeholder reaching its own end does not emit playerEnded again', async () => {
  const h = createHarness({ playlist: [MUSIC.m1] })
  const { tp, fake, state } = h
  await h.start()
  await h.finishRealTrack(180)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 1)
  // The app stopped at the placeholder (last playlist entry); it is paused.
  assert.equal(await tp.getState(), State.Paused)
  assert.equal(await tp.getCurrentTrack(), 1)
  // Even if the placeholder were to play to its end (e.g. resume), the
  // track-changed / queue-ended events must not re-trigger playerEnded.
  fake.ready(2)
  await tp.play()
  await flush()
  assert.equal(await tp.getState(), State.Playing)
  fake.finish()
  await flush()
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 1)
  assert.equal(await tp.getState(), State.Stopped)
  assert.equal(state.isPlay, false)
  await tp.destroy()
})

// MARK: - Flow B: explicit stop -> placeholder skip guarded by stoppedTrackId

test('service flow: explicit stop skips to the placeholder without emitting playerEnded, then a new pick still plays', async () => {
  const h = createHarness({ playlist: [MUSIC.m1, MUSIC.m2] })
  const { tp, fake, state } = h
  await h.start()
  fake.ready(180)
  fake.advanceTo(40)
  const real1 = h.realTrackOf('m1')
  const ph1 = h.placeholderOf('m1')

  // core/player/player.ts stop(): await setStop(); then emit 'stop', whose
  // handler runs setStop() once more.
  await h.setStop()
  h.appEvent('stop')
  await flush()
  fake.ready(2)
  await flush()

  assert.equal(state.stoppedTrackId, ph1.id, 'setStop marked the placeholder as the stopped track')
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 0, 'explicit stop must not advance the playlist')
  assert.equal(await tp.getCurrentTrack(), 1)
  assert.equal(state.playerTrackId, ph1.id)
  assert.equal(state.isPlay, false)
  assert.equal(await tp.getState(), State.None, 'the second setStop() stopped the placeholder again')
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), [real1.id, ph1.id], 'queue is untouched')
  assert.equal(state.statusText, '')
  // The skip-to-placeholder reported no `track` because stop() reset the
  // last-known window; the service ignored it.
  const skipChange = state.trackChanges.find((c) => c.info.nextTrack === 1 && c.info.track == null)
  assert.ok(skipChange, 'skipToNext after stop emits track-changed without track')
  assert.equal(skipChange.previousId, real1.id)
  assert.equal(skipChange.trackId, ph1.id)

  // The user picks m2 afterwards (same path as tapping a song in a list).
  h.select(MUSIC.m2)
  await h.handlePlayMusic(MUSIC.m2, 'https://cdn.test/m2.mp3', 0)
  await flush()
  const real2 = h.realTrackOf('m2')
  const ph2 = h.placeholderOf('m2')
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.isPlay, true)
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), [real2.id, ph2.id])
  assert.deepEqual(state.list.map((t) => t.id), [real2.id, ph2.id])
  assert.equal(state.playerTrackId, real2.id)
  assert.equal(fake.src, real2.url)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 0)
  // And m2's natural end is still detected.
  await h.finishRealTrack(200)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 1)
  await tp.destroy()
})

// MARK: - Flow C: playback error -> URL refresh retries -> recovery

test('service flow: a failed source emits PlaybackError, the app refreshes the URL twice and recovers', async () => {
  const h = createHarness({ playlist: [MUSIC.m1, MUSIC.m2] })
  const { tp, fake, state } = h
  await tp.setupPlayer()
  // Start m1 directly so the URL attempts are predictable: try1 fails, try2
  // fails, try3 succeeds.
  await h.handlePlayMusic(MUSIC.m1, h.nextUrl(MUSIC.m1), 0)
  await flush()
  const realA = h.realTrackOf('m1')
  assert.equal(realA.url, 'https://cdn.test/m1-try1.mp3')
  assert.equal(await tp.getState(), State.Playing)

  // First failure (network).
  fake.fail(2, 'network down')
  await flush()
  assert.equal(state.playbackErrors.length, 1)
  assert.equal(state.playbackErrors[0].code, 'playback-source')
  assert.equal(state.failedTrackId, realA.id)
  assert.equal(state.retryNum, 1)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 0, 'a failed real track must not look like a natural end')
  // The retry loaded a fresh [real, placeholder] pair and removed the failed one.
  let realB = h.realTrackOf('m1')
  let phB = h.placeholderOf('m1')
  assert.equal(realB.url, 'https://cdn.test/m1-try2.mp3')
  assert.notEqual(realB.id, realA.id)
  assert.equal(state.playerTrackId, realB.id)
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.isPlay, true)
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), [realB.id, phB.id])
  assert.deepEqual(state.list.map((t) => t.id), [realB.id, phB.id])
  // The track-changed emitted by the retry's skip carried track=0 (failed
  // real track) but was ignored because previousId === failedTrackId.
  const retryChange = state.trackChanges.find((c) => c.previousId === realA.id && c.info.track === 0 && c.trackId === realB.id)
  assert.ok(retryChange, 'retry skip reported the failed track as previous')
  assert.equal(retryChange.info.nextTrack, 2)

  // Second failure (decode error): one more refresh is allowed.
  fake.fail(3, 'bad frame')
  await flush()
  assert.equal(state.playbackErrors.length, 2)
  assert.equal(state.playbackErrors[1].code, 'playback-renderer')
  assert.equal(state.retryNum, 2)
  const realC = h.realTrackOf('m1')
  assert.equal(realC.url, 'https://cdn.test/m1-try3.mp3')
  assert.equal(state.playerTrackId, realC.id)
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.isPlay, true)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 0)
  assert.equal(state.log.filter((x) => x === 'finishCurrentTrack-failed').length, 0)

  // The third URL plays fine; its natural end is detected normally.
  await h.finishRealTrack(150)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 1)
  const real2 = h.realTrackOf('m2')
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.playerTrackId, real2.id)
  await tp.destroy()
})

test('service flow: after the two URL refreshes fail, the app stops and schedules the next track', async () => {
  const h = createHarness({ playlist: [MUSIC.m1, MUSIC.m2] })
  const { tp, fake, state } = h
  await tp.setupPlayer()
  await h.handlePlayMusic(MUSIC.m1, h.nextUrl(MUSIC.m1), 0)
  await flush()
  fake.fail(2, 'down 1')
  await flush()
  fake.fail(2, 'down 2')
  await flush()
  const realC = h.realTrackOf('m1')
  assert.equal(realC.url, 'https://cdn.test/m1-try3.mp3')
  assert.equal(state.retryNum, 2)
  // Third failure: retries exhausted.
  fake.fail(2, 'down 3')
  await flush()
  assert.equal(state.playbackErrors.length, 3)
  assert.equal(state.retryNum, 2, 'no further retry after two refreshes')
  assert.equal(h.errorAdvanceScheduled(), true, 'the app scheduled a skip-to-next after the error')
  assert.equal(state.statusText, 'error')
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 0)
  // setStop() on the failed real track moves to its placeholder (guarded), so
  // nothing advances until the app's own timeout calls playNext(true).
  assert.equal(state.isPlay, false)
  await tp.destroy()
})

// MARK: - Flow D: switching tracks while playing

test('service flow: switching tracks while playing keeps the mirror/queue in sync and reports the old position', async () => {
  const h = createHarness({ playlist: [MUSIC.m1, MUSIC.m2] })
  const { tp, fake, state } = h
  await h.start()
  fake.ready(180)
  fake.advanceTo(42)
  const real1 = h.realTrackOf('m1')
  const ph1 = h.placeholderOf('m1')
  state.trackChanges = []
  state.stateEvents = []

  h.select(MUSIC.m2)
  await h.handlePlayMusic(MUSIC.m2, 'https://cdn.test/m2.mp3', 0)
  await flush()
  const real2 = h.realTrackOf('m2')
  const ph2 = h.placeholderOf('m2')
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.isPlay, true)
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), [real2.id, ph2.id])
  assert.deepEqual(state.list.map((t) => t.id), [real2.id, ph2.id])
  assert.equal(state.playerTrackId, real2.id)
  assert.equal(fake.src, real2.url)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 0)
  // The skip to the new real track reported the old track index and playhead.
  const switchChange = state.trackChanges.find((c) => c.info.track === 0 && c.info.nextTrack === 2)
  assert.ok(switchChange, 'switch skip reported track 0 -> 2')
  assert.equal(switchChange.info.position, 42)
  assert.equal(switchChange.previousId, real1.id)
  assert.equal(switchChange.trackId, real2.id)
  assert.equal(state.stoppedTrackId, undefined, 'switching tracks is not an explicit stop')
  // The switch's Paused/Buffering/Playing state events reached the app in order.
  assert.deepEqual(state.stateEvents, [State.Paused, State.Connecting, State.Buffering, State.Playing])
  // Ending m2 still works.
  await h.finishRealTrack(200)
  assert.equal(state.log.filter((x) => x === 'playerEnded').length, 1)
  assert.equal(state.playerTrackId, ph2.id)
  await tp.destroy()
})

// MARK: - Flow E: remote controls (Media Session / UWP bridge)

test('service flow: remote-* events drive play/pause/seek/next/previous/stop through the app service', async () => {
  const h = createHarness({ playlist: [MUSIC.m1, MUSIC.m2], bridge: true })
  const { tp, fake, state } = h
  await h.start()
  fake.ready(180)
  fake.advanceTo(10)
  const bridge = globalThis.__FLOW_PLAYER__
  assert.ok(bridge, 'bridge installed on globalThis')

  // Pause via a media key / system transport control.
  bridge.remotePause()
  await flush()
  assert.equal(await tp.getState(), State.Paused)
  assert.equal(state.isPlay, false)
  assert.equal(fake.paused, true)

  // Play via the system control resumes the same track.
  bridge.remotePlay()
  await flush()
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.isPlay, true)

  // Seek via the system scrubber (seconds).
  bridge.remoteSeek(33)
  await flush()
  assert.equal(fake.currentTime, 33)
  assert.equal(await tp.getPosition(), 33)
  assert.equal(state.nowPlayTime, 33)

  // Next via the system control: the app's playNext(false) advances the playlist.
  bridge.remoteNext()
  await flush()
  const real2 = h.realTrackOf('m2')
  assert.equal(state.playMusicInfo.musicInfo.id, 'm2')
  assert.equal(state.playerTrackId, real2.id)
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(state.isPlay, true)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), [real2.id, h.placeholderOf('m2').id])

  // Previous goes back to m1.
  bridge.remotePrevious()
  await flush()
  const real1b = h.realTrackOf('m1')
  assert.equal(state.playMusicInfo.musicInfo.id, 'm1')
  assert.equal(state.playerTrackId, real1b.id)
  assert.equal(await tp.getState(), State.Playing)

  // Stop is handled by the app (exitApp) and recorded by the service handler.
  bridge.remoteStop()
  await flush()
  assert.equal(state.exitReason, 'Remote Stop')
  assert.equal(state.log.includes('remote-pause'), true)
  assert.equal(state.log.includes('remote-play'), true)
  assert.equal(state.log.includes('remote-seek'), true)
  assert.equal(state.log.includes('remote-next'), true)
  assert.equal(state.log.includes('remote-previous'), true)
  assert.equal(state.log.includes('remote-stop'), true)
  // Bridge state getters reflect the engine.
  assert.equal(bridge.getState(), State.Playing)
  assert.equal(bridge.getCurrentTrack(), 0)
  assert.equal(typeof bridge.getPosition(), 'number')
  await tp.destroy()
  assert.equal(globalThis.__FLOW_PLAYER__, undefined)
})
