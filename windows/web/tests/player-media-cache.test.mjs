// Tests for the UWP native disk-cache integration in the player engine
// (windows/web/shims/player/engine.mjs).
//
// The UWP host installs `window.__ZYGOTE_MEDIA_CACHE__` (cache-module.ts):
//   lookup(url) -> Promise<localPath|null>
//   store(url, { maxBytes }) -> Promise<{ path, bytes }|null>
//   remove(url), isCached(url), getCacheSize(), clearCache()
// The engine prefers a cached local copy (resolved to a blob: URL through the
// existing __ZYGOTE_RESOLVE_MEDIA_URL__ hook) and downloads remote tracks in
// the background when `maxCacheSize` (from player.cacheSize MB * 1024 KB) > 0.
// These tests inject fake hooks on globalThis and drive a FakeAudio element.
//
// Run with: node --test windows/web/tests/player*.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import { FakeAudio, flush } from '../shims/player/testing/fake-audio.mjs'
import { Event, State, createTrackPlayer } from '../shims/player/engine.mjs'

const HOOK_NAMES = ['__ZYGOTE_RESOLVE_MEDIA_URL__', '__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__', '__ZYGOTE_RELEASE_MEDIA_URL__', '__ZYGOTE_MEDIA_CACHE__']
const LOCAL_PATTERN = /^(cache:|temp:|local:|pick:|file:)/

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
// behavior: { isCached(url), lookup(url), store(url, options), remove(url),
//             size, clear(), resolve(url) }
function installHooks(t, behavior) {
  const options = behavior || {}
  const calls = { needs: [], resolve: [], release: [], isCached: [], lookup: [], store: [], remove: [], clear: 0, getCacheSize: 0 }
  globalThis.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__ = function (url) {
    calls.needs.push(String(url))
    return LOCAL_PATTERN.test(String(url))
  }
  globalThis.__ZYGOTE_RESOLVE_MEDIA_URL__ = function (url) {
    calls.resolve.push(String(url))
    if (typeof options.resolve === 'function') return options.resolve(String(url), calls)
    return Promise.resolve('blob:https://app.test/cached-' + calls.resolve.length)
  }
  globalThis.__ZYGOTE_RELEASE_MEDIA_URL__ = function (url) {
    calls.release.push(url === undefined ? '<all>' : String(url))
  }
  globalThis.__ZYGOTE_MEDIA_CACHE__ = {
    version: 1,
    async isCached(url) {
      calls.isCached.push(String(url))
      if (typeof options.isCached === 'function') return await options.isCached(url, calls)
      return false
    },
    async lookup(url) {
      calls.lookup.push(String(url))
      if (typeof options.lookup === 'function') return await options.lookup(url, calls)
      return null
    },
    async store(url, storeOptions) {
      calls.store.push({ url: String(url), options: storeOptions || {} })
      if (typeof options.store === 'function') return await options.store(url, storeOptions, calls)
      return { path: 'cache:/audio/stored.mp3', bytes: 100, cached: false }
    },
    async remove(url) {
      calls.remove.push(String(url))
      if (typeof options.remove === 'function') return await options.remove(url, calls)
      return true
    },
    async getCacheSize() {
      calls.getCacheSize++
      return typeof options.size === 'number' ? options.size : 0
    },
    async clearCache() {
      calls.clear++
      if (typeof options.clear === 'function') return await options.clear()
    },
  }
  t.after(function () {
    for (const name of HOOK_NAMES) delete globalThis[name]
  })
  return calls
}

function remoteTrack(key, url, extra) {
  return Object.assign({ id: key + '__//0.1__//' + url, url: url, title: 'Song ' + key, artist: 'Singer', musicId: key, duration: 0 }, extra || {})
}

function placeholderTrack(key, url) {
  return { id: key + '__//0.1__//default', url: url === undefined ? 'https://cdn.test/silence.mp3' : url, title: 'Song ' + key, artist: 'Singer', musicId: key, duration: 0 }
}

async function createEngine(playerOptions, config) {
  const fake = new FakeAudio()
  const tp = createTrackPlayer(Object.assign({ audio: fake }, config || {}))
  const events = []
  for (const name of [Event.PlaybackState, Event.PlaybackTrackChanged, Event.PlaybackQueueEnded, Event.PlaybackError]) {
    tp.addEventListener(name, function (payload) {
      events.push({ name: name, payload: payload })
    })
  }
  await tp.setupPlayer(playerOptions || {})
  return { fake: fake, tp: tp, events: events }
}

function states(events) {
  return events.filter((e) => e.name === Event.PlaybackState).map((e) => e.payload.state)
}

function named(events, name) {
  return events.filter((e) => e.name === name).map((e) => e.payload)
}

// MARK: - cache API delegation

test('cache APIs delegate to the host hook (isCached/getCacheSize/clearCache) and stay empty without one', async (t) => {
  // No hook: the browser/Android-less behaviour is unchanged.
  const bare = await createEngine()
  assert.equal(await bare.tp.isCached('https://cdn.test/a.mp3'), false)
  assert.equal(await bare.tp.getCacheSize(), 0)
  assert.equal(await bare.tp.clearCache(), undefined)
  await bare.tp.destroy()

  const calls = installHooks(t, {
    isCached: (url) => url === 'https://cdn.test/cached.mp3',
    size: 4096,
  })
  const { tp } = await createEngine()
  assert.equal(await tp.isCached('https://cdn.test/cached.mp3'), true)
  assert.equal(await tp.isCached('https://cdn.test/missing.mp3'), false)
  assert.equal(await tp.isCached(''), false)
  assert.equal(await tp.getCacheSize(), 4096)
  assert.deepEqual(calls.isCached, ['https://cdn.test/cached.mp3', 'https://cdn.test/missing.mp3'])
  assert.equal(calls.getCacheSize, 1)
  await tp.clearCache()
  assert.equal(calls.clear, 1)
  await tp.destroy()
  // The hook still answers after destroy (cache is host state, not player state).
  assert.equal(await tp.getCacheSize(), 4096)
})

test('a throwing host cache never breaks isCached/getCacheSize/clearCache', async (t) => {
  globalThis.__ZYGOTE_MEDIA_CACHE__ = {
    version: 1,
    isCached() { throw new Error('boom') },
    getCacheSize() { return Promise.reject(new Error('boom')) },
    clearCache() { return Promise.reject(new Error('boom')) },
  }
  t.after(function () { delete globalThis.__ZYGOTE_MEDIA_CACHE__ })
  const { tp } = await createEngine()
  assert.equal(await tp.isCached('https://cdn.test/a.mp3'), false)
  assert.equal(await tp.getCacheSize(), 0)
  assert.equal(await tp.clearCache(), undefined)
  await tp.destroy()
})

// MARK: - downloading remote tracks

test('remote track with cache enabled: streams the URL, downloads into the cache with maxBytes from maxCacheSize, and dedupes', async (t) => {
  const gate = deferred()
  const calls = installHooks(t, { store: () => gate.promise })
  const { fake, tp, events } = await createEngine({ maxCacheSize: 2048 })
  const url = 'https://cdn.test/music/song.mp3?token=abc'
  await tp.add([remoteTrack('a', url), placeholderTrack('a')])

  await tp.skip(0)
  // The cache lookup is kicked off as soon as the remote source is resolved;
  // nothing is downloaded yet (the track has not started playing) and
  // audio.src is not assigned while the lookup is pending.
  assert.equal(calls.lookup.length, 1)
  assert.equal(calls.lookup[0], url)
  assert.equal(calls.store.length, 0, 'no download before the track actually plays')
  assert.equal(fake.src, '')
  assert.deepEqual(states(events), [State.Connecting])

  await flush()
  // Not cached yet: stream the remote URL directly.
  assert.equal(fake.src, url)
  assert.equal(fake.loadCalls, 1)
  assert.equal(calls.resolve.length, 0, 'no cached path to resolve')
  assert.equal(calls.store.length, 0)

  // Once it is playing, the background download starts with maxBytes from maxCacheSize.
  await tp.play()
  await flush()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.Playing])
  assert.equal(calls.store.length, 1, 'download starts when playback starts')
  assert.equal(calls.store[0].url, url)
  assert.equal(calls.store[0].options.maxBytes, 2048 * 1024, 'maxCacheSize is KB -> maxBytes')

  // Further playing events do not start another download for the same URL.
  fake.simulateWaiting()
  fake.simulatePlaying()
  await flush()
  assert.equal(calls.store.length, 1, 'one download per URL')

  gate.resolve({ path: 'cache:/audio/abc.mp3', bytes: 1234, cached: false })
  await flush()
  await tp.destroy()
})

test('a host cache marked unavailable (plain browser) is ignored: synchronous remote streaming, no lookup/store', async (t) => {
  const calls = installHooks(t, {})
  globalThis.__ZYGOTE_MEDIA_CACHE__.available = false
  const { fake, tp } = await createEngine({ maxCacheSize: 1024 })
  const url = 'https://cdn.test/browser.mp3'
  await tp.add([remoteTrack('a', url)])
  await tp.skip(0)
  assert.equal(fake.src, url, 'remote URL assigned synchronously (no cache lookup in a plain browser)')
  assert.equal(calls.lookup.length, 0)
  assert.equal(calls.store.length, 0)
  assert.equal(await tp.isCached(url), false)
  assert.equal(await tp.getCacheSize(), 0)
  await tp.clearCache()
  assert.equal(calls.clear, 0, 'no bridge clear call without a native cache')
  await tp.destroy()
})

test('caching is disabled when maxCacheSize is 0/absent: no lookup, no download, direct streaming', async (t) => {
  for (const playerOptions of [{}, { maxCacheSize: 0 }]) {
    const calls = installHooks(t, {})
    const { fake, tp } = await createEngine(playerOptions)
    const url = 'https://cdn.test/direct.mp3'
    await tp.add([remoteTrack('a', url)])
    await tp.skip(0)
    assert.equal(fake.src, url, 'remote URL assigned synchronously')
    await tp.play()
    await flush()
    assert.equal(calls.lookup.length, 0)
    assert.equal(calls.store.length, 0)
    assert.equal(calls.resolve.length, 0)
    await tp.destroy()
  }
})

test('placeholder tracks are never looked up or cached', async (t) => {
  const calls = installHooks(t, { store: () => ({ path: 'cache:/audio/x.mp3', bytes: 10 }) })
  const { fake, tp } = await createEngine({ maxCacheSize: 1024 })
  const url = 'https://cdn.test/silence.mp3'
  await tp.add([remoteTrack('a', 'https://cdn.test/a.mp3'), placeholderTrack('a', url)])
  await tp.skip(1)
  await flush()
  assert.equal(fake.src, url, 'placeholder streams directly')
  assert.equal(calls.lookup.length, 0)
  assert.equal(calls.store.length, 0)
  await tp.destroy()
})

test('a failed or rejected store only marks the URL as tried; playback continues and clearCache() allows a retry', async (t) => {
  let fail = true
  const calls = installHooks(t, {
    store: () => {
      if (fail) return Promise.reject(new Error('download timed out'))
      return Promise.resolve({ path: 'cache:/audio/retry.mp3', bytes: 100 })
    },
  })
  const { fake, tp } = await createEngine({ maxCacheSize: 1024 })
  const url = 'https://cdn.test/retry.mp3'
  await tp.add([remoteTrack('a', url), remoteTrack('b', url), placeholderTrack('b')])
  await tp.skip(0)
  await flush()
  assert.equal(fake.src, url, 'streams normally despite the failed cache download')
  assert.equal(calls.store.length, 0)
  await tp.play()
  await flush()
  assert.equal(calls.store.length, 1, 'download attempted once the track plays')
  await tp.pause()

  // Clearing the cache resets the per-session attempts.
  fail = false
  await tp.clearCache()
  assert.equal(calls.clear, 1)
  await tp.skip(1)
  await flush()
  assert.equal(calls.store.length, 1, 'still no download before the new track plays')
  await tp.play()
  await flush()
  assert.equal(calls.store.length, 2, 'same URL is tried again after clearCache()')
  assert.equal(fake.src, url)
  await tp.destroy()
})

// MARK: - preferring the cached copy

test('a cached copy is preferred: the cache:/audio path is resolved to a blob URL and used instead of the remote URL', async (t) => {
  const cachedPath = 'cache:/audio/abcdef0123456789.mp3'
  const calls = installHooks(t, {
    lookup: () => cachedPath,
    resolve: (path) => {
      assert.equal(path, cachedPath)
      return Promise.resolve('blob:https://app.test/cached-song')
    },
    store: () => ({ path: cachedPath, bytes: 321, cached: true }),
  })
  const { fake, tp, events } = await createEngine({ maxCacheSize: 1024 })
  const url = 'https://cdn.test/music/cached.mp3?token=xyz'
  await tp.add([remoteTrack('a', url), placeholderTrack('a')])

  await tp.skip(0)
  assert.equal(calls.lookup.length, 1)
  assert.equal(fake.src, '', 'nothing assigned while the cache lookup / blob read is pending')
  await flush()
  assert.equal(fake.src, 'blob:https://app.test/cached-song')
  assert.deepEqual(calls.resolve, [cachedPath], 'cache path resolved through the local media URL resolver')
  assert.deepEqual(calls.needs, [url], 'only the remote URL goes through the needs predicate; the cache path is resolved directly')
  assert.equal(fake.loadCalls, 1)
  assert.deepEqual(states(events), [State.Connecting])

  await tp.play()
  await flush()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.Playing])
  assert.equal(fake.src, 'blob:https://app.test/cached-song', 'still the cached blob while playing')
  assert.equal(calls.store.length, 1, 'store was consulted when playback started (returns cached:true); no new download happens')
  assert.equal(calls.store[0].options.maxBytes, 1024 * 1024)
  assert.equal(named(events, Event.PlaybackError).length, 0)
  await tp.destroy()
})

test('cache lookup failures fall back to streaming: miss, rejection, throw, resolver failure and lookup timeout', async (t) => {
  const url = 'https://cdn.test/fallback.mp3'
  const variants = [
    { name: 'miss', behavior: { lookup: () => null } },
    { name: 'lookup rejects', behavior: { lookup: () => Promise.reject(new Error('bridge down')) } },
    { name: 'lookup throws', behavior: { lookup: () => { throw new Error('bridge down') } } },
    { name: 'cached path unreadable', behavior: { lookup: () => 'cache:/audio/broken.mp3', resolve: () => Promise.reject(new Error('read failed')) } },
    { name: 'resolver throws', behavior: { lookup: () => 'cache:/audio/broken.mp3', resolve: () => { throw new Error('read failed') } } },
    { name: 'lookup hangs (timeout)', behavior: { lookup: () => new Promise(function () {}) }, mediaUrlTimeoutMs: 25 },
    { name: 'resolver hangs (timeout)', behavior: { lookup: () => 'cache:/audio/slow.mp3', resolve: () => new Promise(function () {}) }, mediaUrlTimeoutMs: 25 },
  ]
  for (const v of variants) {
    const calls = installHooks(t, v.behavior)
    const { fake, tp, events } = await createEngine({ maxCacheSize: 1024 }, { mediaUrlTimeoutMs: v.mediaUrlTimeoutMs })
    await tp.add([remoteTrack('a', url), placeholderTrack('a')])
    await tp.skip(0)
    await flush()
    if (v.mediaUrlTimeoutMs) await sleep(v.mediaUrlTimeoutMs + 25)
    await flush()
    assert.equal(fake.src, url, v.name + ': falls back to the remote URL')
    assert.equal(named(events, Event.PlaybackError).length, 0, v.name + ': no playback error reported')
    assert.deepEqual(states(events), [State.Connecting], v.name + ': state stays Connecting')
    // Playback then starts normally from the remote URL.
    await tp.play()
    await flush()
    assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.Playing], v.name + ': plays the remote URL')
    assert.equal(calls.lookup.length, 1, v.name + ': lookup attempted once')
    await tp.destroy()
  }
})

test('a cached copy that fails to play is removed and the remote URL is streamed once; a second failure reports normally', async (t) => {
  const url = 'https://cdn.test/badcache.mp3'
  const cachedPath = 'cache:/audio/bad.mp3'
  const calls = installHooks(t, {
    lookup: () => cachedPath,
    resolve: () => Promise.resolve('blob:https://app.test/bad-cache'),
    store: () => ({ path: cachedPath, bytes: 50, cached: true }),
  })
  const { fake, tp, events } = await createEngine({ maxCacheSize: 1024 })
  await tp.add([remoteTrack('a', url), placeholderTrack('a')])
  await tp.skip(0)
  await flush()
  assert.equal(fake.src, 'blob:https://app.test/bad-cache')
  await tp.play()
  await flush()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.Playing])

  // The cached file is corrupt / not audio: the element fires error code 4.
  fake.fail(4, 'unsupported source')
  await flush()
  assert.deepEqual(calls.remove, [url], 'the bad cached copy is dropped from the disk cache')
  assert.equal(fake.src, url, 'the original remote URL is streamed instead')
  assert.equal(named(events, Event.PlaybackError).length, 0, 'the cache fallback itself is not reported as a playback error')
  await flush()
  assert.deepEqual(states(events), [State.Connecting, State.Buffering, State.Playing], 'playback continues from the remote URL')
  assert.equal(fake.src, url)

  // If the remote URL fails too, report it normally (exactly once).
  fake.fail(4, 'remote unsupported')
  await flush()
  const errors = named(events, Event.PlaybackError)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'playback-source')
  assert.deepEqual(calls.remove, [url], 'no second cache removal')
  assert.equal(await tp.getState(), State.None)
  await tp.destroy()
})

test('a stale cache lookup is ignored after skip(): a late result for A never overwrites B', async (t) => {
  const gate = deferred()
  const urlA = 'https://cdn.test/a.mp3'
  const urlB = 'https://cdn.test/b.mp3'
  const calls = installHooks(t, { lookup: (url) => (url === urlA ? gate.promise : null) })
  const { fake, tp, events } = await createEngine({ maxCacheSize: 1024 })
  await tp.add([remoteTrack('a', urlA), remoteTrack('b', urlB), placeholderTrack('b')])

  // Load A (lookup pending), then skip to B before A's lookup resolves: A's
  // late result must not overwrite B's source.
  await tp.skip(0)
  assert.equal(calls.lookup.length, 1)
  await tp.skip(1)
  assert.equal(calls.lookup.length, 2)
  await flush()
  assert.equal(fake.src, urlB, 'B streams directly (cache miss) while A\'s lookup is still pending')
  gate.resolve('cache:/audio/a.mp3')
  await flush()
  assert.equal(fake.src, urlB, 'late lookup result for A is ignored')
  assert.equal(calls.resolve.length, 0)
  assert.equal(named(events, Event.PlaybackError).length, 0)
  await tp.destroy()
})

test('the cache lookup is bounded by mediaUrlTimeoutMs even when the bridge never answers; destroy during lookup is safe', async (t) => {
  const calls = installHooks(t, { lookup: () => new Promise(function () {}) })
  const { fake, tp, events } = await createEngine({ maxCacheSize: 1024 }, { mediaUrlTimeoutMs: 30 })
  const url = 'https://cdn.test/hang.mp3'
  await tp.add([remoteTrack('a', url), placeholderTrack('a')])
  await tp.skip(0)
  await sleep(60)
  await flush()
  assert.equal(fake.src, url, 'timed-out lookup falls back to the remote URL')
  assert.equal(named(events, Event.PlaybackError).length, 0)
  assert.deepEqual(states(events), [State.Connecting])

  // Destroy while another lookup is pending: the late resolution is dropped.
  const gate = deferred()
  calls.lookup.length = 0
  globalThis.__ZYGOTE_MEDIA_CACHE__.lookup = function () { calls.lookup.push('x'); return gate.promise }
  await tp.skip(1) // placeholder: streams directly, no lookup
  await tp.destroy()
  gate.resolve('cache:/audio/late.mp3')
  await flush()
  assert.equal(fake.src, '')
})
