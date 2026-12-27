// Unit tests for the browser TrackPlayer engine (windows/web/shims/player/engine.mjs).
// Run with: node --test windows/web/tests/player*.test.mjs
//
// No DOM is required: the engine talks to an HTMLAudioElement-like object and
// the tests inject FakeAudio. Event names/payloads are asserted against the
// fork's Android native behaviour (see engine.mjs header + README.md).

import test from 'node:test'
import assert from 'node:assert/strict'

import { FakeAudio, flush, namedError } from '../shims/player/testing/fake-audio.mjs'
import { Capability, Event, RepeatMode, State, createTrackPlayer } from '../shims/player/engine.mjs'

const TRACK_EVENTS = [
  Event.PlaybackState,
  Event.PlaybackTrackChanged,
  Event.PlaybackQueueEnded,
  Event.PlaybackError,
  Event.RemotePlay,
  Event.RemotePause,
  Event.RemoteStop,
  Event.RemoteNext,
  Event.RemotePrevious,
  Event.RemoteSeek,
]

function realTrack(key, url, extra) {
  return Object.assign(
    {
      id: key + '__//0.123__//' + url,
      url: url,
      title: 'Song ' + key,
      artist: 'Singer',
      musicId: key,
      duration: 0,
    },
    extra || {},
  )
}

function placeholderTrack(key, url) {
  return {
    id: key + '__//0.123__//default',
    url: url === undefined ? 'assets/Silence02s.mp3' : url,
    title: 'Song ' + key,
    artist: 'Singer',
    musicId: key,
    duration: 0,
  }
}

function plainTrack(id, extra) {
  return Object.assign({ id: id, url: 'https://example.test/' + id + '.mp3', title: id, musicId: id, duration: 0 }, extra || {})
}

async function createEngine(audioOptions, config) {
  const fake = new FakeAudio(audioOptions)
  const tp = createTrackPlayer(Object.assign({ audio: fake }, config || {}))
  const events = []
  for (const name of TRACK_EVENTS) {
    tp.addEventListener(name, function (payload) {
      events.push({ name: name, payload: payload })
    })
  }
  await tp.setupPlayer()
  return { fake: fake, tp: tp, events: events }
}

function states(events) {
  return events.filter((e) => e.name === Event.PlaybackState).map((e) => e.payload.state)
}

function named(events, name) {
  return events.filter((e) => e.name === name).map((e) => e.payload)
}

function lastNamed(events, name) {
  const list = named(events, name)
  return list[list.length - 1]
}

function clear(events) {
  events.length = 0
}

// MARK: - setup / queue basics

test('setupPlayer is lazy, idempotent and starts from an empty None state', async () => {
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake })
  assert.equal(await tp.getState(), State.None)
  assert.equal(await tp.getCurrentTrack(), null)
  assert.deepEqual(await tp.getQueue(), [])
  assert.equal(await tp.getPosition(), 0)
  assert.equal(await tp.getDuration(), 0)
  await tp.setupPlayer({ maxBuffer: 1000 })
  await tp.setupPlayer({ maxBuffer: 1000 })
  assert.equal(await tp.getState(), State.None)
  assert.equal(fake.listenerCount('playing'), 1)
  assert.equal(fake.preload, 'auto')
  await tp.destroy()
})

test('native UWP audio failure falls back once to HTMLAudio and retries the track', async() => {
  const listeners = new Set()
  const native = {
    src: '',
    paused: true,
    ended: false,
    readyState: 0,
    currentTime: 0,
    duration: NaN,
    error: null,
    volume: 1,
    playbackRate: 1,
    defaultPlaybackRate: 1,
    addEventListener(type, fn) { if (type === 'error') listeners.add(fn) },
    removeEventListener(type, fn) { if (type === 'error') listeners.delete(fn) },
    load() {},
    play() { return Promise.resolve() },
    pause() {},
    removeAttribute() {},
    dispose() {},
  }
  const fallback = new FakeAudio()
  const fakeGlobal = {
    Audio: function () { return fallback },
    __ZYGOTE_CREATE_AUDIO__: function () { return native },
    __ZYGOTE_NATIVE_AUDIO_ACTIVE__: true,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
  }
  const tp = createTrackPlayer({ globalObject: fakeGlobal })
  const states = []
  tp.addEventListener(Event.PlaybackState, (e) => { states.push(e.state) })
  await tp.setupPlayer()
  await tp.add([plainTrack('native-fallback')])
  await tp.play()
  await flush()
  assert.ok(native.src.endsWith('native-fallback.mp3'), 'native adapter received the source first')
  for (const fn of Array.from(listeners)) fn({ type: 'error', target: native })
  await flush(20)
  assert.equal(fakeGlobal.__ZYGOTE_NATIVE_AUDIO_ACTIVE__, false)
  assert.ok(fallback.src.endsWith('native-fallback.mp3'), 'HTMLAudio fallback loaded the same track')
  assert.ok(fallback.playCalls > 0, 'HTMLAudio fallback started playback')
  assert.ok(states.includes(State.Playing), 'engine reached Playing through the fallback')
  await tp.destroy()
})

test('setupPlayer rejects when no HTMLAudioElement is available', async () => {
  const tp = createTrackPlayer({ globalObject: {} })
  await assert.rejects(() => tp.setupPlayer(), /audio_unavailable/)
})

test('add() clones tracks, resolves asset URLs and sets the current item on an empty queue', async () => {
  const { fake, tp } = await createEngine()
  const real = realTrack('a', 'https://cdn.test/a.mp3')
  const ph = placeholderTrack('a', { uri: 'assets/silence.mp3' })
  const added = await tp.add([real, ph])
  assert.equal(added, 0)
  // Native ExoPlayer's current item becomes the first added item.
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.equal(await tp.getState(), State.None, 'adding does not start loading')
  assert.equal(fake.loadCalls, 0)
  const queue = await tp.getQueue()
  assert.equal(queue.length, 2)
  assert.equal(queue[1].url, 'assets/silence.mp3', 'asset URL objects are unwrapped')
  // Returned tracks are copies: mutating them must not corrupt the queue.
  queue[0].url = 'mutated'
  assert.equal((await tp.getTrack(0)).url, 'https://cdn.test/a.mp3')
  assert.equal(real.url, 'https://cdn.test/a.mp3')
  // Single-track add and empty add.
  assert.equal(await tp.add(plainTrack('b')), 2)
  assert.equal(await tp.add([]), undefined)
  assert.equal((await tp.getQueue()).length, 3)
  assert.equal(await tp.getTrack(99), null)
  assert.equal(await tp.getTrack(-1), null)
  assert.equal(await tp.getTrack(1.5), null)
  await tp.destroy()
})

test('add() supports insertBeforeIndex and rejects out-of-range indexes', async () => {
  const { tp } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b')])
  assert.equal(await tp.add(plainTrack('x'), 1), 1)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), ['a', 'x', 'b'])
  await assert.rejects(() => tp.add(plainTrack('y'), 9), /index_out_of_bounds/)
  await assert.rejects(() => tp.add(plainTrack('y'), -2), /index_out_of_bounds/)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), ['a', 'x', 'b'])
  await tp.destroy()
})

// MARK: - load / play / pause

test('skip + play drives Connecting -> Paused -> Playing and exposes media progress', async () => {
  const { fake, tp, events } = await createEngine()
  const real = realTrack('a', 'https://cdn.test/a.mp3')
  await tp.add([real, placeholderTrack('a')])
  await tp.skip(0)
  // First load: no previous track has been reported yet, so the event has no `track`.
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ position: -1, nextTrack: 0 }])
  assert.deepEqual(states(events), [State.Connecting])
  assert.equal(fake.src, 'https://cdn.test/a.mp3')
  assert.equal(await tp.getCurrentTrack(), 0)
  // Paused load: metadata/canplay moves Connecting -> Paused.
  fake.ready(180)
  assert.deepEqual(states(events), [State.Connecting, State.Paused])
  assert.equal(await tp.getDuration(), 180)
  assert.equal(await tp.getPosition(), 0)
  // play() resumes: the browser's `playing` event moves Paused -> Playing.
  clear(events)
  await tp.play()
  await flush()
  assert.deepEqual(states(events), [State.Playing])
  assert.equal(await tp.getState(), State.Playing)
  // Position/buffered/duration are reported in seconds.
  fake.advanceTo(42.5)
  fake.setBuffered([[0, 60]])
  assert.equal(await tp.getPosition(), 42.5)
  assert.equal(await tp.getBufferedPosition(), 60)
  assert.equal(await tp.getDuration(), 180)
  // Track duration, when known, wins over the element duration (native behaviour).
  await tp.updateMetadataForTrack(0, { duration: 200 })
  assert.equal(await tp.getDuration(), 200)
  await tp.destroy()
})

test('play() on a fresh queue with play intent emits Buffering then Playing', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([realTrack('a', 'https://cdn.test/a.mp3')])
  // The app normally calls skip() first, but play() alone must load the item.
  // Call play() without awaiting so the synchronous Buffering event can be observed.
  const playing = tp.play()
  assert.deepEqual(states(events), [State.Buffering])
  assert.equal(fake.src, 'https://cdn.test/a.mp3')
  await playing
  await flush()
  assert.deepEqual(states(events), [State.Buffering, State.Playing])
  await tp.destroy()
})

test('play() while a paused source is still loading reports Buffering (play intent flips)', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  assert.deepEqual(states(events), [State.Connecting])
  clear(events)
  const playing = tp.play()
  assert.deepEqual(states(events), [State.Buffering])
  await playing
  await flush()
  assert.deepEqual(states(events), [State.Buffering, State.Playing])
  fake.finish()
  assert.equal(await tp.getState(), State.Stopped)
  await tp.destroy()
})

test('pause() emits Paused once and play() resumes without a spurious Buffering', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([realTrack('a', 'https://cdn.test/a.mp3')])
  await tp.skip(0)
  fake.ready(120)
  await tp.play()
  await flush()
  clear(events)
  await tp.pause()
  assert.deepEqual(states(events), [State.Paused])
  assert.equal(fake.paused, true)
  assert.equal(await tp.getState(), State.Paused)
  // Pausing again is a no-op.
  await tp.pause()
  assert.deepEqual(states(events), [State.Paused])
  // Resume from a ready paused source: Playing directly.
  clear(events)
  await tp.play()
  await flush()
  assert.deepEqual(states(events), [State.Playing])
  // pause() before any load (state None) emits nothing, like the native player.
  const second = await createEngine()
  await second.tp.pause()
  assert.deepEqual(second.events, [])
  await tp.destroy()
  await second.tp.destroy()
})

test('external pause (browser/OS) is reported as Paused and clears play intent', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(100)
  await tp.play()
  await flush()
  clear(events)
  // Simulate the OS/browser pausing the element without going through TrackPlayer.
  fake.pause()
  assert.deepEqual(states(events), [State.Paused])
  assert.equal(await tp.getState(), State.Paused)
  // play() resumes again.
  clear(events)
  await tp.play()
  await flush()
  assert.deepEqual(states(events), [State.Playing])
  await tp.destroy()
})

test('waiting emits Buffering; stalled is ignored; playing resumes', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(100)
  await tp.play()
  await flush()
  clear(events)
  fake.simulateWaiting()
  assert.deepEqual(states(events), [State.Buffering])
  fake.emit('stalled')
  assert.deepEqual(states(events), [State.Buffering], 'stalled alone must not change state')
  fake.simulatePlaying()
  assert.deepEqual(states(events), [State.Buffering, State.Playing])
  assert.equal(await tp.getState(), State.Playing)
  // waiting while paused is ignored.
  await tp.pause()
  clear(events)
  fake.simulateWaiting()
  assert.deepEqual(states(events), [])
  await tp.destroy()
})

// MARK: - natural end / placeholder / queue end

test('natural end of a real track auto-advances to the placeholder and emits the fork track-changed shape', async () => {
  const { fake, tp, events } = await createEngine()
  const real = realTrack('m1', 'https://cdn.test/m1.mp3')
  const ph = placeholderTrack('m1')
  await tp.add([real, ph])
  await tp.skip(0)
  fake.ready(180)
  await tp.play()
  await flush()
  clear(events)
  fake.finish()
  // This is exactly what service.ts relies on to emit playerEnded:
  // current index is already the placeholder, `track` is the real index and
  // `position` is the finished track's duration in seconds.
  const changed = named(events, Event.PlaybackTrackChanged)
  assert.equal(changed.length, 1)
  assert.deepEqual(changed[0], { track: 0, position: 180, nextTrack: 1 })
  assert.equal(await tp.getCurrentTrack(), 1)
  assert.equal(fake.src, 'assets/Silence02s.mp3')
  // Native keeps PLAYING across the seamless auto-advance (no state event).
  assert.deepEqual(states(events), [])
  await flush()
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(named(events, Event.PlaybackQueueEnded).length, 0)
  // The service then pauses the placeholder: Playing -> Paused.
  await tp.pause()
  assert.deepEqual(states(events), [State.Paused])
  assert.equal(await tp.getState(), State.Paused)
  assert.equal(fake.paused, true)
  await tp.destroy()
})

test('natural end of the last track emits Stopped, track-changed without nextTrack and queue-ended', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([realTrack('m1', 'https://cdn.test/m1.mp3'), placeholderTrack('m1')])
  await tp.skip(0)
  fake.ready(180)
  await tp.play()
  await flush()
  // Advance to the placeholder and let it load / play.
  fake.finish()
  await flush()
  fake.ready(2)
  clear(events)
  fake.finish()
  assert.deepEqual(states(events), [State.Stopped])
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 1, position: 2 }])
  assert.deepEqual(named(events, Event.PlaybackQueueEnded), [{ track: 1, position: 2 }])
  assert.equal(await tp.getState(), State.Stopped)
  assert.equal(await tp.getCurrentTrack(), 1, 'current item is kept at queue end')
  await tp.destroy()
})

test('a single-track queue ending emits Stopped + track-changed + queue-ended', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(30)
  await tp.play()
  await flush()
  clear(events)
  fake.finish()
  assert.deepEqual(states(events), [State.Stopped])
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 0, position: 30 }])
  assert.deepEqual(named(events, Event.PlaybackQueueEnded), [{ track: 0, position: 30 }])
  await tp.destroy()
})

// MARK: - repeat modes

test('RepeatMode.Track restarts the current track without track-changed or state events', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([realTrack('a', 'https://cdn.test/a.mp3'), plainTrack('b')])
  await tp.setRepeatMode(RepeatMode.Track)
  assert.equal(await tp.getRepeatMode(), RepeatMode.Track)
  await tp.skip(0)
  fake.ready(10)
  await tp.play()
  await flush()
  const playCallsBefore = fake.playCalls
  clear(events)
  fake.finish()
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.equal(fake.currentTime, 0)
  assert.equal(fake.playCalls, playCallsBefore + 1, 'play() is issued again for the loop')
  await flush()
  assert.equal(await tp.getState(), State.Playing)
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [])
  assert.deepEqual(named(events, Event.PlaybackQueueEnded), [])
  assert.deepEqual(states(events), [])
  await tp.destroy()
})

test('RepeatMode.Queue wraps from the last track to the first', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b')])
  await tp.setRepeatMode(RepeatMode.Queue)
  await tp.skip(1)
  fake.ready(20)
  await tp.play()
  await flush()
  clear(events)
  fake.finish()
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 1, position: 20, nextTrack: 0 }])
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.equal(fake.src, 'https://example.test/a.mp3')
  await flush()
  assert.equal(await tp.getState(), State.Playing)
  assert.deepEqual(named(events, Event.PlaybackQueueEnded), [])
  await tp.destroy()
})

test('RepeatMode.Off advances through the queue and stops at the end', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b')])
  await tp.setRepeatMode(RepeatMode.Off)
  await tp.skip(0)
  fake.ready(10)
  await tp.play()
  await flush()
  clear(events)
  fake.finish()
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 0, position: 10, nextTrack: 1 }])
  assert.equal(await tp.getCurrentTrack(), 1)
  await flush()
  fake.ready(20)
  clear(events)
  fake.finish()
  assert.deepEqual(states(events), [State.Stopped])
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 1, position: 20 }])
  assert.deepEqual(named(events, Event.PlaybackQueueEnded), [{ track: 1, position: 20 }])
  await tp.destroy()
})

// MARK: - skip

test('skip(index) reports previous/next indexes and position, and rejects invalid indexes', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b'), plainTrack('c')])
  await tp.skip(0)
  fake.ready(100)
  await tp.play()
  await flush()
  fake.advanceTo(12.5)
  clear(events)
  const skipping = tp.skip(2)
  // Playing + skip => Buffering while the new source starts, then Playing.
  assert.deepEqual(states(events), [State.Buffering])
  await skipping
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 0, position: 12.5, nextTrack: 2 }])
  assert.equal(await tp.getCurrentTrack(), 2)
  assert.equal(fake.src, 'https://example.test/c.mp3')
  await flush()
  assert.deepEqual(states(events), [State.Buffering, State.Playing])
  // Skipping to the current item restarts it and emits no track-changed.
  fake.advanceTo(7)
  clear(events)
  await tp.skip(2)
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [])
  assert.equal(fake.currentTime, 0)
  // Invalid indexes reject with the native error code and change nothing.
  await assert.rejects(() => tp.skip(3), /index_out_of_bounds/)
  await assert.rejects(() => tp.skip(-1), /index_out_of_bounds/)
  await assert.rejects(() => tp.skip(1.5), /index_out_of_bounds/)
  assert.equal(await tp.getCurrentTrack(), 2)
  await tp.destroy()
})

test('skip while paused loads with Connecting and settles on Paused once ready', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b')])
  await tp.skip(0)
  fake.ready(100)
  clear(events)
  await tp.skip(1)
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 0, position: 0, nextTrack: 1 }])
  assert.deepEqual(states(events), [State.Connecting])
  fake.ready(50)
  assert.deepEqual(states(events), [State.Connecting, State.Paused])
  assert.equal(fake.paused, true)
  await tp.destroy()
})

test('skipToNext / skipToPrevious follow the repeat mode and native error codes', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b')])
  await tp.skip(0)
  fake.ready(10)
  // Off: no previous at index 0.
  await assert.rejects(() => tp.skipToPrevious(), /no_previous_track/)
  await tp.skipToNext()
  assert.equal(await tp.getCurrentTrack(), 1)
  fake.ready(10)
  // Off: nothing after the last item.
  await assert.rejects(() => tp.skipToNext(), /queue_exhausted/)
  // Queue: next wraps, previous wraps.
  await tp.setRepeatMode(RepeatMode.Queue)
  clear(events)
  await tp.skipToNext()
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 1, position: 0, nextTrack: 0 }])
  await tp.skipToPrevious()
  assert.equal(await tp.getCurrentTrack(), 1)
  // Track: both directions restart the current item without a track-changed.
  await tp.setRepeatMode(RepeatMode.Track)
  clear(events)
  await tp.skipToNext()
  assert.equal(await tp.getCurrentTrack(), 1)
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [])
  await tp.skipToPrevious()
  assert.equal(await tp.getCurrentTrack(), 1)
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [])
  await tp.destroy()
})

// MARK: - stop / reset

test('stop() emits None, keeps the current index, rewinds to 0 and resets last-known track', async () => {
  const { fake, tp, events } = await createEngine()
  const real = realTrack('m1', 'https://cdn.test/m1.mp3')
  const ph = placeholderTrack('m1')
  await tp.add([real, ph])
  await tp.skip(0)
  fake.ready(180)
  await tp.play()
  await flush()
  fake.advanceTo(30)
  clear(events)
  await tp.stop()
  assert.deepEqual(states(events), [State.None], 'native stop() reports STATE_NONE, not STATE_STOPPED')
  assert.equal(await tp.getState(), State.None)
  assert.equal(await tp.getCurrentTrack(), 0, 'current index survives stop()')
  assert.equal(fake.currentTime, 0)
  assert.equal(fake.paused, true)
  assert.equal(named(events, Event.PlaybackTrackChanged).length, 0)
  assert.equal(named(events, Event.PlaybackQueueEnded).length, 0)
  // setStop() in src/plugins/player/utils.ts then inspects the current and next track.
  assert.equal((await tp.getTrack(0)).id, real.id)
  assert.equal((await tp.getTrack(1)).id, ph.id)
  // Because stop() reset the last-known window, skipToNext reports no `track`.
  await tp.skipToNext()
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ position: -1, nextTrack: 1 }])
  assert.equal(await tp.getCurrentTrack(), 1)
  assert.deepEqual(states(events), [State.None, State.Connecting])
  fake.ready(2)
  assert.deepEqual(states(events), [State.None, State.Connecting, State.Paused])
  await tp.destroy()
})

test('stop() while already stopped/None is a no-op; stop() on a paused track emits None', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.stop()
  assert.deepEqual(events, [])
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(10)
  assert.deepEqual(states(events), [State.Connecting, State.Paused])
  clear(events)
  await tp.stop()
  assert.deepEqual(states(events), [State.None])
  clear(events)
  await tp.stop()
  assert.deepEqual(events, [])
  await tp.destroy()
})

test('reset() stops playback, clears the queue and reports the removed previous track', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b')])
  await tp.skip(0)
  fake.ready(60)
  await tp.play()
  await flush()
  fake.advanceTo(15)
  clear(events)
  await tp.reset()
  assert.deepEqual(states(events), [State.None])
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 0, position: 15 }])
  assert.equal(await tp.getCurrentTrack(), null)
  assert.deepEqual(await tp.getQueue(), [])
  assert.equal(await tp.getState(), State.None)
  assert.equal(fake.src, '')
  assert.equal(fake.paused, true)
  // reset() on an empty player does not invent a previous track.
  clear(events)
  await tp.reset()
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ position: 0 }])
  await tp.destroy()
})

// MARK: - remove / removeUpcomingTracks

test('remove() drops indexes before the current track and keeps current/loaded indexes consistent', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b'), plainTrack('c'), plainTrack('d')])
  await tp.skip(2)
  fake.ready(100)
  await tp.play()
  await flush()
  clear(events)
  await tp.remove([0, 1])
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), ['c', 'd'])
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.equal(fake.src, 'https://example.test/c.mp3', 'audio is not interrupted by removing earlier items')
  assert.deepEqual(events, [], 'remove() emits no playback events')
  // Ending c now auto-advances to d (index 1) and reports track 0 -> 1.
  fake.finish()
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 0, position: 100, nextTrack: 1 }])
  assert.equal(await tp.getCurrentTrack(), 1)
  await tp.destroy()
})

test('remove() never removes the current index and ignores invalid indexes', async () => {
  const { tp } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b'), plainTrack('c')])
  await tp.skip(1)
  await tp.remove([1])
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), ['a', 'b', 'c'])
  await tp.remove([0, 1, 2, 99, -1])
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), ['b'], 'everything except the current track is removed')
  assert.equal(await tp.getCurrentTrack(), 0)
  await tp.remove([])
  await tp.remove(5)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), ['b'])
  await tp.destroy()
})

test('removeUpcomingTracks() keeps the current item and everything before it', async () => {
  const { tp } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b'), plainTrack('c'), plainTrack('d')])
  await tp.skip(1)
  await tp.removeUpcomingTracks()
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), ['a', 'b'])
  assert.equal(await tp.getCurrentTrack(), 1)
  await tp.destroy()
})

test('adding before the current item shifts current/last-known indexes', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('b'), plainTrack('c')])
  await tp.skip(0)
  fake.ready(10)
  clear(events)
  await tp.add(plainTrack('a'), 0)
  assert.deepEqual((await tp.getQueue()).map((t) => t.id), ['a', 'b', 'c'])
  assert.equal(await tp.getCurrentTrack(), 1, 'the same track (b) is still current')
  fake.finish()
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ track: 1, position: 10, nextTrack: 2 }])
  await tp.destroy()
})

// MARK: - errors

test('network/decode/unsupported media errors emit PlaybackError then None', async () => {
  const cases = [
    { code: 2, expected: 'playback-source' },
    { code: 3, expected: 'playback-renderer' },
    { code: 4, expected: 'playback-source' },
  ]
  for (const entry of cases) {
    const { fake, tp, events } = await createEngine()
    await tp.add([realTrack('m1', 'https://cdn.test/m1.mp3'), placeholderTrack('m1')])
    await tp.skip(0)
    await tp.play()
    fake.fail(entry.code, 'boom ' + entry.code)
    await flush()
    const errors = named(events, Event.PlaybackError)
    assert.equal(errors.length, 1, 'exactly one PlaybackError for code ' + entry.code)
    assert.equal(errors[0].code, entry.expected)
    assert.equal(errors[0].message, 'boom ' + entry.code)
    const stateList = states(events)
    assert.equal(stateList[stateList.length - 1], State.None, 'error leaves the player in None')
    assert.equal(await tp.getState(), State.None)
    // PlaybackError is emitted before the state change (manager.onError then onStateChange).
    const errorIndex = events.findIndex((e) => e.name === Event.PlaybackError)
    const noneIndex = events.findIndex((e, i) => i > errorIndex && e.name === Event.PlaybackState && e.payload.state === State.None)
    assert.ok(noneIndex > errorIndex)
    // A failed source is never auto-advanced by the engine itself.
    assert.equal(await tp.getCurrentTrack(), 0)
    assert.deepEqual(named(events, Event.PlaybackTrackChanged).filter((e) => e.nextTrack != null), [{ position: -1, nextTrack: 0 }])
    await tp.destroy()
  }
})

test('MEDIA_ERR_ABORTED is ignored and a failure is only reported once per load', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.fail(1, 'aborted')
  assert.equal(named(events, Event.PlaybackError).length, 0)
  assert.equal(await tp.getState(), State.Connecting, 'abort leaves the loading state alone')
  // A second error event for the same load must not emit again.
  fake.fail(2, 'network')
  fake.emit('error')
  assert.equal(named(events, Event.PlaybackError).length, 1)
  await tp.destroy()
})

test('play() rejection with NotSupportedError reports PlaybackError and None', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(10)
  // Make the element reject play() as unsupported while audio.error stays null.
  fake.error = { code: 4, message: 'unsupported' }
  fake.blockPlay = true
  fake.blockPlayName = 'NotSupportedError'
  // play() checks this.error first and would reject with NotSupportedError anyway.
  clear(events)
  await tp.play()
  await flush()
  const errors = named(events, Event.PlaybackError)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'playback-source')
  assert.equal(await tp.getState(), State.None)
  await tp.destroy()
})

test('errors on the end-placeholder are suppressed and do not trigger PlaybackError', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([realTrack('m1', 'https://cdn.test/m1.mp3'), placeholderTrack('m1')])
  await tp.skip(0)
  fake.ready(180)
  await tp.play()
  await flush()
  fake.finish()
  await flush()
  clear(events)
  assert.equal(await tp.getCurrentTrack(), 1)
  fake.fail(4, 'placeholder decode failed')
  await flush()
  assert.deepEqual(named(events, Event.PlaybackError), [], 'placeholder failures never reach the app retry loop')
  assert.equal(await tp.getState(), State.Paused)
  await tp.destroy()
})

test('a real track with an empty URL fails like a source error', async () => {
  const { tp, events } = await createEngine()
  await tp.add([plainTrack('a', { url: '' })])
  await tp.skip(0)
  assert.equal(named(events, Event.PlaybackError).length, 1)
  assert.equal(named(events, Event.PlaybackError)[0].code, 'playback-source')
  assert.equal(await tp.getState(), State.None)
  await tp.destroy()
})

test('a placeholder with an empty URL settles to Paused silently', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([placeholderTrack('m1', '')])
  await tp.skip(0)
  fake.ready(2)
  await tp.play()
  await flush()
  assert.deepEqual(named(events, Event.PlaybackError), [])
  assert.deepEqual(states(events), [], 'a URL-less placeholder never starts loading and never errors')
  assert.equal(await tp.getState(), State.None)
  assert.equal(fake.src, '')
  await tp.destroy()
})

// MARK: - autoplay policy

test('blocked autoplay stays Paused (no error) and resumes on the next user gesture', async () => {
  const listeners = new Map()
  const fakeWindow = {
    addEventListener: function (type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    removeEventListener: function (type, fn) {
      const list = listeners.get(type) || []
      const index = list.indexOf(fn)
      if (index >= 0) list.splice(index, 1)
    },
    setTimeout: function (fn, ms) {
      return setTimeout(fn, ms)
    },
  }
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake, globalObject: fakeWindow })
  const events = []
  tp.addEventListener(Event.PlaybackState, (p) => events.push(p.state))
  tp.addEventListener(Event.PlaybackError, (p) => events.push(p))
  await tp.setupPlayer()
  await tp.add([plainTrack('a')])
  clear(events)
  fake.blockPlay = true
  // Initial load with play intent: Buffering is emitted, then the blocked
  // play() rejection settles the player on Paused without an error event.
  const playing = tp.play()
  assert.deepEqual(events, [State.Buffering])
  await playing
  await flush()
  assert.equal(await tp.getState(), State.Paused)
  assert.deepEqual(events, [State.Buffering, State.Paused], 'no PlaybackError, no Playing, just Paused')
  assert.equal((listeners.get('click') || []).length, 1, 'a gesture retry is armed')
  // The next click (not handled by the app) resumes playback within the gesture.
  fake.blockPlay = false
  const clickHandlers = (listeners.get('click') || []).slice()
  for (const handler of clickHandlers) handler({ type: 'click' })
  await flush()
  assert.equal(await tp.getState(), State.Playing)
  assert.equal((listeners.get('click') || []).length, 0, 'gesture listeners are removed after use')
  await tp.destroy()
})

test('a tap on the play button that calls play() directly is not resumed twice', async () => {
  const listeners = new Map()
  const fakeWindow = {
    addEventListener: function (type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    removeEventListener: function (type, fn) {
      const list = listeners.get(type) || []
      const index = list.indexOf(fn)
      if (index >= 0) list.splice(index, 1)
    },
    setTimeout: function (fn, ms) {
      return setTimeout(fn, ms)
    },
  }
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake, globalObject: fakeWindow })
  await tp.setupPlayer()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(100)
  fake.blockPlay = true
  await tp.play()
  await flush()
  assert.equal(await tp.getState(), State.Paused)
  // The user taps the play button: the app's click handler calls play() first,
  // then the window-level retry listener runs.
  fake.blockPlay = false
  await tp.play()
  const callsAfterPlay = fake.playCalls
  for (const handler of (listeners.get('click') || []).slice()) handler({ type: 'click' })
  await flush()
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(fake.playCalls, callsAfterPlay, 'retry sees the pending play and does nothing')
  await tp.destroy()
})

test('pausing after a blocked autoplay disarms the gesture retry', async () => {
  const listeners = new Map()
  const fakeWindow = {
    addEventListener: function (type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    removeEventListener: function (type, fn) {
      const list = listeners.get(type) || []
      const index = list.indexOf(fn)
      if (index >= 0) list.splice(index, 1)
    },
    setTimeout: function (fn, ms) {
      return setTimeout(fn, ms)
    },
  }
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake, globalObject: fakeWindow })
  await tp.setupPlayer()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(100)
  fake.blockPlay = true
  await tp.play()
  await flush()
  await tp.pause()
  assert.equal((listeners.get('click') || []).length, 0)
  fake.blockPlay = false
  const calls = fake.playCalls
  await flush()
  assert.equal(fake.playCalls, calls)
  assert.equal(await tp.getState(), State.Paused)
  await tp.destroy()
})

// MARK: - seek / progress

test('seekTo() before metadata is remembered and applied once the source is ready', async () => {
  const { fake, tp, events } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  await tp.seekTo(37.5)
  assert.equal(await tp.getPosition(), 37.5, 'the requested target is reported while loading')
  fake.ready(180)
  assert.equal(fake.currentTime, 37.5, 'the pending seek is applied on loadedmetadata')
  assert.equal(await tp.getPosition(), 37.5)
  // Subsequent seeks update the element immediately.
  await tp.seekTo(90)
  assert.equal(fake.currentTime, 90)
  assert.equal(await tp.getPosition(), 90)
  // Negative and non-finite targets are ignored/clamped like the native path.
  await tp.seekTo(-5)
  assert.equal(fake.currentTime, 0)
  await tp.seekTo(NaN)
  assert.equal(fake.currentTime, 0)
  assert.deepEqual(named(events, Event.PlaybackError), [])
  await tp.destroy()
})

test('seekTo() on an empty queue is a no-op', async () => {
  const { fake, tp } = await createEngine()
  await tp.seekTo(10)
  assert.equal(fake.currentTime, 0)
  assert.equal(fake.loadCalls, 0)
  await tp.destroy()
})

test('buffered position follows ranges, clamps to duration and handles empty TimeRanges', async () => {
  const { fake, tp } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  assert.equal(await tp.getBufferedPosition(), 0)
  fake.ready(100)
  assert.equal(await tp.getBufferedPosition(), 0)
  fake.setBuffered([[0, 40]])
  fake.advanceTo(10)
  assert.equal(await tp.getBufferedPosition(), 40)
  // After a seek, the browser may keep two ranges; the one containing the
  // playhead wins, otherwise the furthest buffered end is reported.
  fake.setBuffered([[0, 20], [50, 70]])
  fake.advanceTo(60)
  assert.equal(await tp.getBufferedPosition(), 70)
  fake.advanceTo(30)
  assert.equal(await tp.getBufferedPosition(), 70)
  // Never report more than the duration, so useBufferProgress() can detect
  // buffered == duration and stop polling.
  fake.setBuffered([[0, 105]])
  fake.advanceTo(5)
  assert.equal(await tp.getBufferedPosition(), 100)
  fake.setBuffered([])
  assert.equal(await tp.getBufferedPosition(), 0)
  await tp.destroy()
})

test('getPosition() falls back to 0 for non-finite element positions', async () => {
  const { fake, tp } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(10)
  fake._currentTime = NaN
  assert.equal(await tp.getPosition(), 0)
  await tp.destroy()
})

// MARK: - volume / rate

test('volume and rate are applied to the element, clamped for the element and remembered', async () => {
  const { fake, tp } = await createEngine()
  assert.equal(await tp.getVolume(), 1)
  assert.equal(await tp.getRate(), 1)
  await tp.setVolume(0.35)
  assert.equal(fake.volume, 0.35)
  assert.equal(await tp.getVolume(), 0.35)
  await tp.setVolume(2)
  assert.equal(fake.volume, 1, 'HTMLMediaElement.volume is clamped to [0,1]')
  assert.equal(await tp.getVolume(), 2, 'the logical value matches what was set, like native getVolume')
  await tp.setVolume(-1)
  assert.equal(fake.volume, 0)
  await tp.setVolume(0.8)
  await tp.setRate(1.5)
  assert.equal(fake.playbackRate, 1.5)
  assert.equal(fake.defaultPlaybackRate, 1.5)
  assert.equal(await tp.getRate(), 1.5)
  await tp.setRate(0)
  await tp.setRate(NaN)
  assert.equal(await tp.getRate(), 1.5, 'invalid rates are ignored')
  // Settings survive loading the next source (rate is re-applied after load()).
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  assert.equal(fake.volume, 0.8)
  assert.equal(fake.playbackRate, 1.5)
  await tp.destroy()
})

// MARK: - metadata / options / cache / misc

test('updateNowPlayingMetadata / updateNowPlayingTitles / clearNowPlayingMetadata resolve and track state', async () => {
  const { tp, events } = await createEngine()
  await tp.updateOptions({ capabilities: [Capability.Play, Capability.Pause, Capability.Stop, Capability.SeekTo, Capability.SkipToNext, Capability.SkipToPrevious] })
  await tp.updateNowPlayingMetadata({ title: 'Song', artist: 'Singer', album: 'Album', artwork: 'https://img.test/a.jpg', duration: 180 }, true)
  await tp.updateNowPlayingTitles({ title: 'lyric line', artist: 'Song - Singer' })
  await tp.updateNowPlayingMetadata({ title: 'Song', artist: 'Singer', artwork: { uri: 'https://img.test/b.jpg' } }, true)
  await tp.clearNowPlayingMetadata()
  await tp.clearNowPlayingMetadata()
  await tp.updateNowPlayingTitles({ title: 'after clear' })
  assert.deepEqual(events, [], 'metadata calls do not emit playback events')
  await tp.destroy()
})

test('updateMetadataForTrack merges metadata, unwraps artwork and rejects out-of-range indexes', async () => {
  const { tp } = await createEngine()
  await tp.add([plainTrack('a'), plainTrack('b')])
  await tp.updateMetadataForTrack(1, { title: 'New title', artwork: { uri: 'https://img.test/b.jpg' }, duration: 55 })
  const track = await tp.getTrack(1)
  assert.equal(track.title, 'New title')
  assert.equal(track.artwork, 'https://img.test/b.jpg')
  assert.equal(track.duration, 55)
  assert.equal(track.url, 'https://example.test/b.mp3')
  await assert.rejects(() => tp.updateMetadataForTrack(5, { title: 'x' }), /index_out_of_bounds/)
  await assert.rejects(() => tp.updateMetadataForTrack(-1, { title: 'x' }), /index_out_of_bounds/)
  // getDuration prefers the updated track duration once it is current.
  await tp.skip(1)
  assert.equal(await tp.getDuration(), 55)
  await tp.destroy()
})

test('cache APIs resolve to native-like empty values on web', async () => {
  const { tp } = await createEngine()
  assert.equal(await tp.isCached('https://cdn.test/a.mp3'), false)
  assert.equal(await tp.getCacheSize(), 0)
  assert.equal(await tp.clearCache(), undefined)
  await tp.destroy()
})

test('listener errors are contained and subscriptions can be removed', async () => {
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake })
  const seen = []
  const bad = tp.addEventListener(Event.PlaybackState, function () {
    throw new Error('listener boom')
  })
  const good = tp.addEventListener(Event.PlaybackState, function (payload) {
    seen.push(payload.state)
  })
  const errors = []
  const originalError = console.error
  console.error = function () {
    errors.push(Array.from(arguments))
  }
  try {
    await tp.setupPlayer()
    await tp.add([plainTrack('a')])
    await tp.skip(0)
  } finally {
    console.error = originalError
  }
  assert.deepEqual(seen, [State.Connecting])
  assert.equal(errors.length, 1)
  good.remove()
  bad.remove()
  bad.remove()
  fake.ready(10)
  assert.deepEqual(seen, [State.Connecting], 'removed listeners no longer fire')
  await tp.destroy()
})

test('destroy() releases the element, clears the queue and leaves the API inert; setup can run again', async () => {
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake })
  const events = []
  tp.addEventListener(Event.PlaybackState, (p) => events.push(p.state))
  await tp.setupPlayer()
  await tp.add([plainTrack('a'), plainTrack('b')])
  await tp.skip(0)
  fake.ready(30)
  await tp.play()
  await flush()
  await tp.destroy()
  assert.equal(fake.listenerCount('playing'), 0, 'element listeners are detached')
  assert.equal(fake.removedAttributes.indexOf('src') >= 0, true)
  assert.equal(await tp.getState(), State.None)
  assert.equal(await tp.getCurrentTrack(), null)
  assert.deepEqual(await tp.getQueue(), [])
  assert.equal(await tp.getDuration(), 0)
  assert.equal(await tp.getPosition(), 0)
  assert.equal(await tp.getRate(), 0)
  assert.equal(await tp.getRepeatMode(), RepeatMode.Off)
  // Inert after destroy (mirrors the library's isSetupedPlayer guards).
  await tp.play()
  await tp.pause()
  await tp.stop()
  await tp.seekTo(10)
  await tp.setVolume(0.5)
  await tp.setRate(2)
  assert.equal(await tp.getTrack(0), null)
  assert.equal(await tp.getCurrentTrack(), null)
  // A fresh setupPlayer starts clean.
  clear(events)
  await tp.setupPlayer()
  assert.equal(fake.listenerCount('playing'), 1)
  await tp.add([plainTrack('c')])
  await tp.skip(0)
  fake.ready(5)
  assert.equal(await tp.getCurrentTrack(), 0)
  assert.deepEqual(events, [State.Connecting, State.Paused])
  await tp.destroy()
})

test('every getter returns a Promise like the fork JS wrapper (hook.ts calls getState().then)', async () => {
  const { fake, tp } = await createEngine()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(42)
  await tp.play()
  await flush()
  // The native module is async; src/plugins/player/hook.ts does
  // `TrackPlayer.getState().then(...)` and useBufferProgress awaits Promise.all
  // of getBufferedPosition/getDuration. Every public getter must be thenable.
  const getters = {
    getState: undefined,
    getPosition: undefined,
    getDuration: undefined,
    getBufferedPosition: undefined,
    getVolume: undefined,
    getRate: undefined,
    getRepeatMode: undefined,
    getTrack: 0,
    getQueue: undefined,
    getCurrentTrack: undefined,
    isCached: 'https://example.test/a.mp3',
    getCacheSize: undefined,
  }
  for (const name of Object.keys(getters)) {
    const result = tp[name](getters[name])
    assert.equal(typeof result.then, 'function', name + '() returns a thenable')
    assert.ok(result instanceof Promise, name + '() returns a Promise')
    await result
  }
  // Exact hook.ts:177 pattern: `void TrackPlayer.getState().then(state => ...)`.
  const viaThen = await new Promise((resolve) => {
    tp.getState().then((state) => resolve(state))
  })
  assert.equal(viaThen, State.Playing)
  // hook.ts:82 Promise.all([getPosition(), getDuration(), getBufferedPosition()]).
  fake.setBuffered([[0, 30]])
  const [position, duration, buffered] = await Promise.all([tp.getPosition(), tp.getDuration(), tp.getBufferedPosition()])
  assert.equal(position, 0)
  assert.equal(duration, 42)
  assert.equal(buffered, 30)
  // playList.ts:236 `await TrackPlayer.getState() == State.Playing`.
  assert.equal((await tp.getState()) === State.Playing, true)
  await tp.destroy()
  // After destroy the getters still return Promises with the library defaults.
  const afterDestroy = await Promise.all([tp.getState(), tp.getPosition(), tp.getDuration(), tp.getBufferedPosition(), tp.getVolume(), tp.getRate(), tp.getRepeatMode(), tp.getTrack(0), tp.getQueue(), tp.getCurrentTrack(), tp.isCached('x'), tp.getCacheSize()])
  assert.deepEqual(afterDestroy, [State.None, 0, 0, 0, 1, 0, RepeatMode.Off, null, [], null, false, 0])
})

test('registerPlaybackService runs the factory and its handler on a later tick', async () => {
  const { tp } = await createEngine()
  let ran = false
  tp.registerPlaybackService(function () {
    return function () {
      ran = true
    }
  })
  assert.equal(ran, false)
  await flush()
  assert.equal(ran, true)
  await tp.destroy()
})

// MARK: - Media Session (optional integration)

test('Media Session handlers emit remote-* events and metadata is mirrored when available', async () => {
  const handlers = {}
  const session = {
    metadata: null,
    playbackState: 'none',
    setActionHandler: function (action, handler) {
      handlers[action] = handler
    },
    setPositionState: function (state) {
      this.positionState = state
    },
  }
  class FakeMediaMetadata {
    constructor(init) {
      Object.assign(this, init)
    }
  }
  const fakeGlobal = {
    navigator: { mediaSession: session },
    MediaMetadata: FakeMediaMetadata,
    setTimeout: function (fn, ms) {
      return setTimeout(fn, ms)
    },
  }
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake, globalObject: fakeGlobal })
  const events = []
  for (const name of [Event.RemotePlay, Event.RemotePause, Event.RemoteStop, Event.RemoteNext, Event.RemotePrevious, Event.RemoteSeek]) {
    tp.addEventListener(name, (payload) => events.push({ name: name, payload: payload }))
  }
  await tp.setupPlayer()
  for (const action of ['play', 'pause', 'stop', 'previoustrack', 'nexttrack', 'seekto']) {
    assert.equal(typeof handlers[action], 'function', 'handler for ' + action)
  }
  handlers.play()
  handlers.pause()
  handlers.stop()
  handlers.nexttrack()
  handlers.previoustrack()
  handlers.seekto({ seekTime: 42 })
  handlers.seekto({})
  assert.deepEqual(events, [
    { name: Event.RemotePlay, payload: {} },
    { name: Event.RemotePause, payload: {} },
    { name: Event.RemoteStop, payload: {} },
    { name: Event.RemoteNext, payload: {} },
    { name: Event.RemotePrevious, payload: {} },
    { name: Event.RemoteSeek, payload: { position: 42 } },
  ])
  await tp.add([realTrack('a', 'https://cdn.test/a.mp3')])
  await tp.skip(0)
  fake.ready(180)
  await tp.play()
  await flush()
  assert.equal(session.playbackState, 'playing')
  await tp.updateNowPlayingMetadata({ title: 'Song', artist: 'Singer', album: 'Album', artwork: 'https://img.test/a.jpg' }, true)
  assert.equal(session.metadata.title, 'Song')
  assert.equal(session.metadata.artist, 'Singer')
  assert.deepEqual(session.metadata.artwork, [{ src: 'https://img.test/a.jpg' }])
  await tp.updateNowPlayingTitles({ title: 'lyric line' })
  assert.equal(session.metadata.title, 'lyric line')
  assert.equal(session.metadata.artist, 'Singer')
  await tp.pause()
  assert.equal(session.playbackState, 'paused')
  await tp.clearNowPlayingMetadata()
  assert.equal(session.metadata, null)
  await tp.destroy()
  assert.equal(session.metadata, null)
  assert.equal(session.playbackState, 'none')
  assert.equal(handlers.play, null, 'action handlers are released on destroy')
})

test('the engine works when navigator.mediaSession is missing (EdgeHTML 15)', async () => {
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake, globalObject: { navigator: {}, setTimeout: (fn, ms) => setTimeout(fn, ms) } })
  const events = []
  tp.addEventListener(Event.PlaybackState, (p) => events.push(p.state))
  await tp.setupPlayer()
  await tp.add([plainTrack('a')])
  await tp.skip(0)
  fake.ready(10)
  await tp.play()
  await flush()
  assert.deepEqual(events, [State.Connecting, State.Paused, State.Playing])
  await tp.destroy()
})

// MARK: - native bridge

test('the optional __ZYGOTE_PLAYER__ bridge dispatches remote commands and exposes state', async () => {
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake, bridge: true, bridgeName: '__TEST_ZYGOTE_PLAYER__' })
  assert.equal(globalThis.__TEST_ZYGOTE_PLAYER__, undefined, 'bridge is only installed by setupPlayer')
  const events = []
  tp.addEventListener(Event.RemoteNext, (p) => events.push({ name: 'next', payload: p }))
  tp.addEventListener(Event.RemoteSeek, (p) => events.push({ name: 'seek', payload: p }))
  tp.addEventListener(Event.RemoteStop, (p) => events.push({ name: 'stop', payload: p }))
  await tp.setupPlayer()
  const bridge = globalThis.__TEST_ZYGOTE_PLAYER__
  assert.ok(bridge)
  assert.equal(bridge.version, 1)
  bridge.remoteNext()
  bridge.remoteSeek(12.5)
  bridge.remoteSeek('bad')
  bridge.remoteStop()
  assert.deepEqual(events, [
    { name: 'next', payload: {} },
    { name: 'seek', payload: { position: 12.5 } },
    { name: 'stop', payload: {} },
  ])
  const notifications = []
  const unsubscribe = bridge.subscribe((message) => notifications.push(message))
  await tp.add([plainTrack('a'), plainTrack('b')])
  await tp.skip(0)
  fake.ready(60)
  await tp.play()
  await flush()
  assert.equal(bridge.getState(), State.Playing)
  assert.equal(bridge.isPlaying(), true)
  assert.equal(bridge.getCurrentTrack(), 0)
  assert.equal(bridge.getQueue().length, 2)
  assert.equal(bridge.getDuration(), 60)
  assert.ok(notifications.some((n) => n.type === Event.PlaybackState && n.data.state === State.Playing))
  assert.ok(notifications.some((n) => n.type === Event.PlaybackTrackChanged && n.data.nextTrack === 0))
  unsubscribe()
  const count = notifications.length
  await tp.pause()
  assert.equal(notifications.length, count, 'unsubscribed bridge listener is not called')
  await tp.destroy()
  assert.equal(globalThis.__TEST_ZYGOTE_PLAYER__, undefined, 'destroy removes the bridge')
})
