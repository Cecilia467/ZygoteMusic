// Tests for local-media URL resolution in the player engine.
//
// Local music / downloaded songs reach the engine as paths like
// `temp:/download/x.mp3`, `local:/...` or `pick:<hex>:/song.mp3` which an
// HTMLAudioElement cannot load. native/index.ts installs
//   window.__ZYGOTE_RESOLVE_MEDIA_URL__(url): Promise<string>
//   window.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__(url): boolean
//   window.__ZYGOTE_RELEASE_MEDIA_URL__(url?): void
// and the engine awaits the resolver before assigning audio.src (see
// README.md "Local media (temp:/local:/pick: paths)"). These tests inject fake
// hooks on globalThis and drive a FakeAudio element.
//
// Run with: node --test windows/web/tests/player*.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import { FakeAudio, flush } from '../shims/player/testing/fake-audio.mjs'
import { Event, State, createTrackPlayer } from '../shims/player/engine.mjs'

const HOOK_NAMES = ['__ZYGOTE_RESOLVE_MEDIA_URL__', '__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__', '__ZYGOTE_RELEASE_MEDIA_URL__']
const LOCAL_PATTERN = /^(temp:|local:|pick:|file:)/

function deferred() {
  let resolveFn
  let rejectFn
  const promise = new Promise(function (resolve, reject) {
    resolveFn = resolve
    rejectFn = reject
  })
  return { promise: promise, resolve: resolveFn, reject: rejectFn }
}

function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms)
  })
}

// Installs fake host hooks for one test; always removed afterwards.
function installHooks(t, behavior) {
  const calls = { needs: [], resolve: [], release: [] }
  const options = behavior || {}
  globalThis.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__ = function (url) {
    calls.needs.push(String(url))
    if (typeof options.needs === 'function') return options.needs(url)
    return LOCAL_PATTERN.test(String(url))
  }
  globalThis.__ZYGOTE_RESOLVE_MEDIA_URL__ = function (url) {
    calls.resolve.push(String(url))
    if (typeof options.resolve === 'function') return options.resolve(String(url), calls)
    return Promise.resolve('blob:https://app.test/resolved-' + calls.resolve.length)
  }
  globalThis.__ZYGOTE_RELEASE_MEDIA_URL__ = function (url) {
    calls.release.push(url === undefined ? '<all>' : String(url))
  }
  t.after(function () {
    for (const name of HOOK_NAMES) delete globalThis[name]
  })
  return calls
}

function localTrack(id, path, extra) {
  return Object.assign({ id: 'm1__//' + id + '__//' + path, url: path, title: 'Local ' + id, artist: 'Singer', musicId: 'm1', duration: 0 }, extra || {})
}

function remotePlaceholder(id, url) {
  return { id: 'm1__//' + id + '__//default', url: url || 'https://cdn.test/silence.mp3', title: 'Local', artist: 'Singer', musicId: 'm1', duration: 0 }
}

async function createEngine(config) {
  const fake = new FakeAudio()
  const tp = createTrackPlayer(Object.assign({ audio: fake }, config || {}))
  const events = []
  for (const name of [Event.PlaybackState, Event.PlaybackTrackChanged, Event.PlaybackQueueEnded, Event.PlaybackError]) {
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

// MARK: - happy path

test('a local track is resolved before audio.src is assigned; queue/state events stay synchronous', async (t) => {
  const gate = deferred()
  const calls = installHooks(t, {
    resolve: function (url) {
      assert.equal(url, 'temp:/download/song.mp3')
      return gate.promise
    },
  })
  const { fake, tp, events } = await createEngine()
  await tp.add([localTrack('a', 'temp:/download/song.mp3'), remotePlaceholder('a')])

  // skip() keeps its synchronous bookkeeping: track-changed + Connecting are
  // emitted immediately and the host resolver is asked for the local path.
  const skipping = tp.skip(0)
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ position: -1, nextTrack: 0 }])
  assert.deepEqual(states(events), [State.Connecting])
  assert.equal(calls.resolve.length, 1)
  assert.equal(calls.resolve[0], 'temp:/download/song.mp3')
  // Nothing was handed to the element yet: the raw temp: path must never reach audio.src.
  assert.equal(fake.src, '')
  assert.equal(fake.loadCalls, 0)
  assert.equal(fake.playCalls, 0)
  // Position/duration/buffered read as "not loaded yet", not the previous source.
  assert.equal(await tp.getPosition(), 0)
  assert.equal(await tp.getDuration(), 0)
  assert.equal(await tp.getBufferedPosition(), 0)
  assert.equal(await tp.getState(), State.Connecting)
  await skipping
  await flush()
  assert.equal(fake.src, '', 'still waiting for the resolver')

  // Play intent while the local file is being read: Connecting -> Buffering,
  // but the element is NOT asked to play the old/empty source.
  const playing = tp.play()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering])
  await playing
  await flush()
  assert.equal(fake.src, '')
  assert.equal(fake.playCalls, 0, 'play() waits for the resolved URL')
  assert.equal(await tp.getState(), State.Buffering)

  // Resolver completes with a cached blob: URL -> source is assigned and plays.
  gate.resolve('blob:https://app.test/local-a')
  await flush()
  assert.equal(fake.src, 'blob:https://app.test/local-a')
  assert.equal(fake.loadCalls, 1)
  assert.equal(fake.playCalls, 1)
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.Playing])
  assert.equal(await tp.getState(), State.Playing)
  // No track-changed was emitted for the resolution; the queue is unchanged.
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [{ position: -1, nextTrack: 0 }])
  assert.equal(await tp.getCurrentTrack(), 0)

  // Once loaded, the element drives duration/progress/buffered as usual.
  fake.ready(240)
  fake.advanceTo(12)
  fake.setBuffered([[0, 30]])
  assert.equal(await tp.getDuration(), 240)
  assert.equal(await tp.getPosition(), 12)
  assert.equal(await tp.getBufferedPosition(), 30)

  // Natural end: the remote placeholder does NOT go through the resolver.
  fake.finish()
  await flush()
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [
    { position: -1, nextTrack: 0 },
    { track: 0, position: 240, nextTrack: 1 },
  ])
  assert.equal(fake.src, 'https://cdn.test/silence.mp3')
  assert.equal(calls.resolve.length, 1, 'remote placeholder URL is loaded directly')
  assert.equal(await tp.getCurrentTrack(), 1)
  await tp.destroy()
})

test('the resolved URL may be a data: URL or another asset shape; hooks returning needs=false bypass resolution', async (t) => {
  const calls = installHooks(t, {
    resolve: function (url) {
      return Promise.resolve('data:audio/wav;base64,UklGRg==')
    },
  })
  const { fake, tp } = await createEngine()
  await tp.add([localTrack('a', 'pick:ab12cd:/music/a.mp3')])
  await tp.skip(0)
  await flush()
  assert.equal(fake.src, 'data:audio/wav;base64,UklGRg==')
  assert.equal(calls.resolve[0], 'pick:ab12cd:/music/a.mp3')

  // A URL the host predicate says is direct is passed to the element unchanged
  // and the resolver is never invoked for it.
  const before = calls.resolve.length
  await tp.add([{ id: 'remote', url: 'https://cdn.test/direct.mp3', musicId: 'm2', duration: 0 }])
  await tp.skip(1)
  assert.equal(fake.src, 'https://cdn.test/direct.mp3')
  assert.equal(calls.resolve.length, before)
  await tp.destroy()
})

// MARK: - failures

test('resolver rejection on a real track emits PlaybackError(playback-source) then None, once', async (t) => {
  const gate = deferred()
  installHooks(t, {
    resolve: function () {
      return gate.promise
    },
  })
  const { fake, tp, events } = await createEngine()
  await tp.add([localTrack('a', 'temp:/download/missing.mp3'), remotePlaceholder('a')])
  await tp.skip(0)
  const playing = tp.play()
  await playing
  assert.deepEqual(states(events), [State.Connecting, State.Buffering])
  // The bridge/FS read fails after playback was requested.
  gate.reject(new Error('Media file is empty or missing: temp:/download/missing.mp3'))
  await flush()
  const errors = named(events, Event.PlaybackError)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'playback-source')
  assert.equal(errors[0].message, 'Media file is empty or missing: temp:/download/missing.mp3')
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.None])
  const errorIndex = events.findIndex((e) => e.name === Event.PlaybackError)
  const noneIndex = events.findIndex((e, i) => i > errorIndex && e.name === Event.PlaybackState && e.payload.state === State.None)
  assert.ok(noneIndex > errorIndex, 'PlaybackError is emitted before the state change to None')
  assert.equal(await tp.getState(), State.None)
  assert.equal(fake.src, '', 'the raw local path never reaches audio.src')
  assert.equal(fake.playCalls, 0)
  assert.equal(await tp.getCurrentTrack(), 0, 'the failed track stays current for the app retry logic')
  await tp.destroy()
})

test('an immediately-rejected resolver reports one error per load attempt; a later play() retries', async (t) => {
  let attempts = 0
  installHooks(t, {
    resolve: function () {
      attempts++
      return Promise.reject(new Error('Media file is empty or missing: temp:/download/missing.mp3'))
    },
  })
  const { fake, tp, events } = await createEngine()
  await tp.add([localTrack('a', 'temp:/download/missing.mp3'), remotePlaceholder('a')])
  // skip() alone starts the load; the rejection is delivered on the microtask
  // queue, so awaiting skip() already observes the PlaybackError.
  await tp.skip(0)
  await flush()
  assert.equal(attempts, 1)
  assert.equal(named(events, Event.PlaybackError).length, 1)
  assert.equal(await tp.getState(), State.None)
  // A new play() intent is a new load attempt (like the app's retry path) and
  // reports its own single error.
  await tp.play()
  await flush()
  assert.equal(attempts, 2)
  assert.equal(named(events, Event.PlaybackError).length, 2)
  assert.equal(await tp.getState(), State.None)
  assert.equal(fake.src, '')
  assert.equal(fake.playCalls, 0)
  await tp.destroy()
})

test('a synchronous throw from the resolver is reported like a rejection', async (t) => {
  installHooks(t, {
    resolve: function () {
      throw new Error('bridge unavailable')
    },
  })
  const { fake, tp, events } = await createEngine()
  await tp.add([localTrack('a', 'local:/music/a.flac'), remotePlaceholder('a')])
  await tp.skip(0)
  const errors = named(events, Event.PlaybackError)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'playback-source')
  assert.equal(errors[0].message, 'bridge unavailable')
  assert.equal(await tp.getState(), State.None)
  assert.equal(fake.src, '')
  await tp.destroy()
})

test('a failed local placeholder is suppressed (no PlaybackError, settles to Paused)', async (t) => {
  installHooks(t, {
    resolve: function () {
      return Promise.reject(new Error('missing placeholder'))
    },
  })
  const { fake, tp, events } = await createEngine()
  await tp.add([{ id: 'm1__//a__//default', url: 'temp:/download/silence.mp3', musicId: 'm1', duration: 0 }])
  await tp.skip(0)
  await flush()
  assert.deepEqual(named(events, Event.PlaybackError), [])
  assert.deepEqual(states(events), [State.Connecting, State.Paused])
  assert.equal(await tp.getState(), State.Paused)
  assert.equal(fake.src, '')
  await tp.destroy()
})

test('a hung resolver times out into PlaybackError(playback-source) and a late result is ignored', async (t) => {
  const gate = deferred()
  installHooks(t, {
    resolve: function () {
      return gate.promise
    },
  })
  const { fake, tp, events } = await createEngine({ mediaUrlTimeoutMs: 40 })
  await tp.add([localTrack('a', 'temp:/download/slow.flac'), remotePlaceholder('a')])
  await tp.skip(0)
  await tp.play()
  assert.equal(named(events, Event.PlaybackError).length, 0)
  await sleep(90)
  await flush()
  const errors = named(events, Event.PlaybackError)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'playback-source')
  assert.match(errors[0].message, /Timed out resolving media URL: temp:\/download\/slow\.flac/)
  assert.equal(await tp.getState(), State.None)
  assert.equal(fake.src, '')
  assert.equal(fake.playCalls, 0)
  // The read finishes later; it must not start playback after the timeout.
  gate.resolve('blob:https://app.test/late')
  await flush()
  assert.equal(fake.src, '')
  assert.equal(fake.playCalls, 0)
  assert.equal(await tp.getState(), State.None)
  await tp.destroy()
})

// MARK: - races / cancellation

test('a stale resolution is ignored when skip() moved to another local track', async (t) => {
  const gates = { 'temp:/a.mp3': deferred(), 'temp:/b.mp3': deferred() }
  installHooks(t, {
    resolve: function (url) {
      return gates[url].promise
    },
  })
  const { fake, tp, events } = await createEngine()
  await tp.add([localTrack('a', 'temp:/a.mp3'), localTrack('b', 'temp:/b.mp3', { id: 'm1__//b__//temp:/b.mp3' })])
  await tp.skip(0)
  await tp.play()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering])
  assert.equal(fake.playCalls, 0)

  // User skips to b while a is still being read.
  await tp.skip(1)
  assert.deepEqual(states(events), [State.Connecting, State.Buffering], 'still Buffering under play intent')
  assert.equal(await tp.getCurrentTrack(), 1)
  assert.deepEqual(named(events, Event.PlaybackTrackChanged), [
    { position: -1, nextTrack: 0 },
    { track: 0, position: 0, nextTrack: 1 },
  ])

  // a resolves late: it must not touch audio.src or start playing.
  gates['temp:/a.mp3'].resolve('blob:https://app.test/a')
  await flush()
  assert.equal(fake.src, '')
  assert.equal(fake.playCalls, 0)
  assert.equal(await tp.getState(), State.Buffering)

  // b resolves: only b's blob URL is loaded and playback starts.
  gates['temp:/b.mp3'].resolve('blob:https://app.test/b')
  await flush()
  assert.equal(fake.src, 'blob:https://app.test/b')
  assert.equal(fake.playCalls, 1)
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.Playing])
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(await tp.getCurrentTrack(), 1)
  await tp.destroy()
})

test('pause() during resolution loads the resolved source paused and never plays it', async (t) => {
  const gate = deferred()
  installHooks(t, { resolve: () => gate.promise })
  const { fake, tp, events } = await createEngine()
  await tp.add([localTrack('a', 'temp:/a.mp3')])
  await tp.skip(0)
  await tp.play()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering])
  await tp.pause()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.Paused])
  gate.resolve('blob:https://app.test/a')
  await flush()
  assert.equal(fake.src, 'blob:https://app.test/a', 'the resolved source is still attached')
  assert.equal(fake.playCalls, 0, 'paused: no play() is issued')
  assert.equal(fake.paused, true)
  assert.equal(await tp.getState(), State.Paused)
  fake.ready(120)
  assert.equal(await tp.getDuration(), 120)
  assert.equal(await tp.getPosition(), 0)
  // A later explicit play() starts the already-resolved source normally.
  await tp.play()
  await flush()
  assert.equal(fake.playCalls, 1)
  assert.equal(await tp.getState(), State.Playing)
  await tp.destroy()
})

test('stop() during resolution discards the pending read and leaves the player stopped', async (t) => {
  const gate = deferred()
  installHooks(t, { resolve: () => gate.promise })
  const { fake, tp, events } = await createEngine()
  await tp.add([localTrack('a', 'temp:/a.mp3'), remotePlaceholder('a')])
  await tp.skip(0)
  await tp.play()
  await tp.stop()
  assert.equal(await tp.getState(), State.None)
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.None])
  gate.resolve('blob:https://app.test/a')
  await flush()
  assert.equal(fake.src, '', 'a stopped load must not attach the late source')
  assert.equal(fake.playCalls, 0)
  assert.equal(await tp.getState(), State.None)
  assert.equal(await tp.getCurrentTrack(), 0, 'stop() keeps the current index')
  // Playing again re-resolves the local path and starts from scratch.
  const second = deferred()
  installHooks(t, { resolve: () => second.promise })
  await tp.play()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.None, State.Buffering])
  second.resolve('blob:https://app.test/a2')
  await flush()
  assert.equal(fake.src, 'blob:https://app.test/a2')
  assert.equal(await tp.getState(), State.Playing)
  await tp.destroy()
})

test('destroy() during resolution drops the pending read', async (t) => {
  const gate = deferred()
  installHooks(t, { resolve: () => gate.promise })
  const { fake, tp } = await createEngine()
  await tp.add([localTrack('a', 'temp:/a.mp3')])
  await tp.skip(0)
  await tp.play()
  await tp.destroy()
  gate.resolve('blob:https://app.test/a')
  await flush()
  assert.equal(fake.src, '')
  assert.equal(fake.playCalls, 0)
  assert.equal(await tp.getState(), State.None)
  assert.equal(await tp.getCurrentTrack(), null)
})

test('the previous source is paused immediately while a local file is being read', async (t) => {
  const gate = deferred()
  installHooks(t, {
    resolve: function (url) {
      if (url === 'temp:/b.mp3') return gate.promise
      return Promise.resolve('blob:https://app.test/a')
    },
  })
  const { fake, tp, events } = await createEngine()
  await tp.add([localTrack('a', 'temp:/a.mp3'), localTrack('b', 'temp:/b.mp3', { id: 'm1__//b__//temp:/b.mp3' })])
  await tp.skip(0)
  await flush()
  await tp.play()
  await flush()
  fake.ready(100)
  fake.advanceTo(30)
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(fake.paused, false)

  // Switch to b: the old source is paused right away, and the stale old
  // duration/position are not reported for the new track while it resolves.
  const skipping = tp.skip(1)
  assert.equal(fake.paused, true, 'old source paused while the new local file is read')
  assert.equal(await tp.getPosition(), 0)
  assert.equal(await tp.getDuration(), 0)
  assert.equal(await tp.getBufferedPosition(), 0)
  await skipping
  await flush()
  assert.equal(await tp.getState(), State.Buffering)
  assert.equal(fake.src, 'blob:https://app.test/a', 'element still holds the old blob until b resolves')

  gate.resolve('blob:https://app.test/b')
  await flush()
  assert.equal(fake.src, 'blob:https://app.test/b')
  assert.equal(await tp.getState(), State.Playing)
  assert.ok(states(events).includes(State.Buffering))
  await tp.destroy()
})

// MARK: - seek during resolution

test('seekTo() during resolution is applied to the resolved source, never to the old element state', async (t) => {
  const gate = deferred()
  installHooks(t, { resolve: () => gate.promise })
  const { fake, tp } = await createEngine()
  await tp.add([localTrack('a', 'temp:/a.mp3')])
  await tp.skip(0)
  // User drags the progress bar while the file is still being read.
  await tp.seekTo(37.5)
  assert.equal(await tp.getPosition(), 37.5, 'the requested target is reported while resolving')
  assert.equal(fake.currentTime, 0, 'the old/empty element is not seeked')
  gate.resolve('blob:https://app.test/a')
  await flush()
  assert.equal(fake.src, 'blob:https://app.test/a')
  assert.equal(await tp.getPosition(), 37.5, 'the pending target survives until metadata is available')
  // Metadata arrives: the pending seek is applied to the new source.
  fake.ready(180)
  assert.equal(fake.currentTime, 37.5)
  assert.equal(await tp.getPosition(), 37.5)
  await tp.play()
  await flush()
  assert.equal(await tp.getState(), State.Playing)
  assert.equal(await tp.getPosition(), 37.5)
  await tp.destroy()
})

// MARK: - blob URL release

test('remove() releases cached blob URLs of removed local tracks that are no longer referenced', async (t) => {
  const calls = installHooks(t, {
    resolve: function (url, c) {
      return Promise.resolve('blob:https://app.test/' + url.replace(/[^a-z0-9]/gi, '-'))
    },
  })
  const { tp } = await createEngine()
  const a = localTrack('a', 'temp:/download/a.flac')
  const b = localTrack('b', 'temp:/download/b.flac', { id: 'm1__//b__//temp:/download/b.flac' })
  const phA = remotePlaceholder('a')
  const phB = remotePlaceholder('b')
  await tp.add([a, phA, b, phB])
  await tp.skip(2)
  await flush()
  await tp.play()
  await flush()
  assert.equal(calls.release.length, 0)
  // playList.ts cleanup after a track switch: remove([0, 1]) -> [b, phB].
  await tp.remove([0, 1])
  assert.deepEqual((await tp.getQueue()).map((x) => x.url), ['temp:/download/b.flac', 'https://cdn.test/silence.mp3'])
  assert.deepEqual(calls.release, ['temp:/download/a.flac'], 'only the removed local track is released; remote placeholders and the current track are not')
  // Removing the placeholder of the current track does nothing to blob URLs.
  await tp.remove([1])
  assert.deepEqual(calls.release, ['temp:/download/a.flac'])
  await tp.destroy()
  assert.deepEqual(calls.release, ['temp:/download/a.flac', '<all>'], 'destroy releases every cached local blob URL')
})

test('remove() keeps a blob URL that is still referenced by another queue item', async (t) => {
  const calls = installHooks(t, {
    resolve: function (url, c) {
      return Promise.resolve('blob:https://app.test/same')
    },
  })
  const { tp } = await createEngine()
  // Two entries pointing at the same local file (e.g. the same song twice).
  await tp.add([
    localTrack('a', 'temp:/same.flac'),
    remotePlaceholder('a'),
    localTrack('a2', 'temp:/same.flac', { id: 'm1__//a2__//temp:/same.flac' }),
    remotePlaceholder('a2', 'https://cdn.test/silence2.mp3'),
  ])
  await tp.skip(2)
  await flush()
  await tp.play()
  await flush()
  await tp.remove([0, 1])
  assert.deepEqual((await tp.getQueue()).map((x) => x.url), ['temp:/same.flac', 'https://cdn.test/silence2.mp3'])
  assert.deepEqual(calls.release, [], 'the raw path is still used by the remaining queue item')
  // Move to the placeholder (the current item can never be removed), then drop
  // the last queue reference to the local file: now its blob URL is released.
  await tp.skip(1)
  await flush()
  await tp.remove([0])
  assert.deepEqual((await tp.getQueue()).map((x) => x.url), ['https://cdn.test/silence2.mp3'])
  assert.deepEqual(calls.release, ['temp:/same.flac'])
  await tp.destroy()
  assert.deepEqual(calls.release, ['temp:/same.flac', '<all>'])
})

test('reset() releases every cached local blob URL; remote-only queues never call release', async (t) => {
  const calls = installHooks(t)
  const { tp } = await createEngine()
  await tp.add([localTrack('a', 'temp:/a.mp3'), remotePlaceholder('a')])
  await tp.skip(0)
  await flush()
  await tp.reset()
  assert.deepEqual(calls.release, ['<all>'])

  const remote = await createEngine()
  await remote.tp.add([{ id: 'r1', url: 'https://cdn.test/r1.mp3', musicId: 'r1', duration: 0 }, { id: 'r2', url: 'https://cdn.test/r2.mp3', musicId: 'r2', duration: 0 }])
  await remote.tp.skip(0)
  await flush()
  await remote.tp.remove([1])
  assert.deepEqual(calls.release, ['<all>'], 'remote-only remove does not release anything')
  await remote.tp.destroy()
  assert.deepEqual(calls.release, ['<all>', '<all>'], 'destroy releases all even for remote-only queues')
  await tp.destroy()
})

test('file:// paths are released under both raw and normalized keys; missing release hook is tolerated', async (t) => {
  const calls = installHooks(t)
  const { tp } = await createEngine()
  await tp.add([
    localTrack('a', 'file:///C:/Music/a%20b.mp3'),
    remotePlaceholder('a'),
    { id: 'other', url: 'https://cdn.test/other.mp3', musicId: 'm2', duration: 0 },
  ])
  await tp.skip(1)
  await flush()
  // Removing the non-current local track releases both the raw file:// URL and
  // the normalized cache key the host resolver stores it under.
  await tp.remove([0])
  assert.deepEqual(calls.release, ['file:///C:/Music/a%20b.mp3', '/C:/Music/a b.mp3'])
  // Without a release hook everything still works.
  delete globalThis.__ZYGOTE_RELEASE_MEDIA_URL__
  await tp.destroy()
  assert.deepEqual(calls.release.length, 2)
})

test('a host without the resolver hooks keeps the direct audio.src path', async () => {
  // No hooks installed (plain Node / old host): the raw URL goes to the
  // element exactly as before, even if it looks like a local path.
  const { fake, tp } = await createEngine()
  await tp.add([localTrack('a', 'temp:/download/x.mp3')])
  await tp.skip(0)
  assert.equal(fake.src, 'temp:/download/x.mp3')
  await tp.destroy()
})
