// S-21: removeUpcomingTracks() must release the host-owned blob URLs of the
// removed upcoming local tracks, just like remove() does. Without this the
// playable-url LRU keeps blobs of tracks that were dropped from the queue
// (playList.ts calls removeUpcomingTracks() when the queue is trimmed).
//
// Run with: node --test windows/web/tests/player*.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import { FakeAudio, flush } from '../shims/player/testing/fake-audio.mjs'
import { createTrackPlayer } from '../shims/player/engine.mjs'

const HOOK_NAMES = ['__ZYGOTE_RESOLVE_MEDIA_URL__', '__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__', '__ZYGOTE_RELEASE_MEDIA_URL__', '__ZYGOTE_MEDIA_CACHE__']
const LOCAL_PATTERN = /^(temp:|local:|pick:|file:)/

function installHooks(t) {
  const calls = { resolve: [], release: [] }
  globalThis.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__ = function (url) { return LOCAL_PATTERN.test(String(url)) }
  globalThis.__ZYGOTE_RESOLVE_MEDIA_URL__ = function (url) {
    calls.resolve.push(String(url))
    return Promise.resolve('blob:https://app.test/' + String(url).replace(/[^a-z0-9]/gi, '-'))
  }
  globalThis.__ZYGOTE_RELEASE_MEDIA_URL__ = function (url) {
    calls.release.push(url === undefined ? '<all>' : String(url))
  }
  t.after(function () {
    for (const name of HOOK_NAMES) delete globalThis[name]
  })
  return calls
}

async function createEngine() {
  const fake = new FakeAudio()
  const tp = createTrackPlayer({ audio: fake })
  await tp.setupPlayer()
  return { fake: fake, tp: tp }
}

function localTrack(key, path, extra) {
  return Object.assign({ id: key + '__//0.1__//' + path, url: path, title: 'Local ' + key, artist: 'Singer', musicId: key, duration: 0 }, extra || {})
}
function placeholder(key) {
  return { id: key + '__//0.1__//default', url: 'https://cdn.test/silence.mp3', title: 'Song ' + key, artist: 'Singer', musicId: key, duration: 0 }
}
function remote(key) {
  return { id: key + '__//0.1__//https://cdn.test/' + key + '.mp3', url: 'https://cdn.test/' + key + '.mp3', title: 'Remote ' + key, artist: 'Singer', musicId: key, duration: 0 }
}

test('removeUpcomingTracks() releases the blob URLs of removed upcoming local tracks only', async (t) => {
  const calls = installHooks(t)
  const { tp } = await createEngine()
  await tp.add([
    localTrack('a', 'temp:/download/a.flac'),
    placeholder('a'),
    localTrack('b', 'temp:/download/b.flac'),
    placeholder('b'),
    localTrack('c', 'temp:/download/c.flac'),
    remote('d'),
  ])
  await tp.skip(0)
  await flush()
  await tp.play()
  await flush()
  assert.deepEqual(calls.release, [], 'nothing released while the queue is intact')

  await tp.removeUpcomingTracks()
  assert.deepEqual((await tp.getQueue()).map(x => x.url), ['temp:/download/a.flac'], 'only the current track remains')
  assert.deepEqual(calls.release, ['temp:/download/b.flac', 'temp:/download/c.flac'], 'upcoming local tracks released; current track and remote/placeholder URLs are not ours')
  assert.equal(await tp.getCurrentTrack(), 0, 'the current track is still loaded')
  await tp.destroy()
  assert.deepEqual(calls.release, ['temp:/download/b.flac', 'temp:/download/c.flac', '<all>'])
})

test('removeUpcomingTracks() keeps local URLs still referenced by the current track or another remaining item, and dedupes', async (t) => {
  const calls = installHooks(t)
  const { tp } = await createEngine()
  await tp.add([
    localTrack('a', 'temp:/same.flac'),
    localTrack('a2', 'temp:/same.flac', { id: 'm1__//a2__//temp:/same.flac' }),
    localTrack('b', 'temp:/b.flac'),
    localTrack('b2', 'temp:/b.flac', { id: 'm1__//b2__//temp:/b.flac' }),
    remote('r'),
  ])
  await tp.skip(0)
  await flush()
  await tp.play()
  await flush()
  await tp.removeUpcomingTracks()
  assert.deepEqual((await tp.getQueue()).map(x => x.url), ['temp:/same.flac'])
  assert.deepEqual(calls.release, ['temp:/b.flac'], 'the still-referenced current URL is kept; duplicate removed URLs are released once')
  await tp.destroy()
  assert.deepEqual(calls.release, ['temp:/b.flac', '<all>'])
})

test('removeUpcomingTracks() is a no-op when there is nothing upcoming or no current track; remote-only queues never call release', async (t) => {
  const calls = installHooks(t)
  const { tp } = await createEngine()
  await tp.add([localTrack('a', 'temp:/a.flac')])
  await tp.skip(0)
  await flush()
  await tp.play()
  await flush()
  await tp.removeUpcomingTracks()
  assert.deepEqual(calls.release, [], 'nothing to remove')
  await tp.destroy()

  // Fresh engine with a remote-only queue: removing upcoming remote tracks must
  // not call the release hook (only host-resolved local media owns blob URLs).
  const remoteCalls = installHooks(t)
  const remoteEngine = await createEngine()
  await remoteEngine.tp.add([remote('a'), remote('b'), remote('c')])
  await remoteEngine.tp.skip(0)
  await flush()
  await remoteEngine.tp.play()
  await flush()
  await remoteEngine.tp.removeUpcomingTracks()
  assert.deepEqual((await remoteEngine.tp.getQueue()).map(x => x.url), ['https://cdn.test/a.mp3'])
  assert.deepEqual(remoteCalls.release, [])
  await remoteEngine.tp.destroy()
  assert.deepEqual(remoteCalls.release, ['<all>'])
})
