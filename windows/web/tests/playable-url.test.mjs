// Local-media URL resolver tests (audit S-20 / S-30).
// Drives windows/web/shims/native/playable-url.ts against a mock UWP bridge
// (files.stat / files.read) and the browser virtual FS.
//
// Run with:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests

import test from 'node:test'
import assert from 'node:assert/strict'

import { createMockTransport, setTransport } from '../bridge/transport.ts'
import { resolvePlayableUrl, releasePlayableUrl, needsPlayableResolution, __testing } from '../shims/native/playable-url.ts'
import { FileSystem } from '../shims/native/react-native-file-system.ts'

const toB64 = (bytes) => Buffer.from(bytes).toString('base64')

async function readBlobUrl(url) {
  const res = await fetch(url)
  return Array.from(new Uint8Array(await res.arrayBuffer()))
}

function setupUwpHost() {
  const originalWindow = globalThis.window
  const mock = createMockTransport()
  setTransport(mock.clientTransport)
  globalThis.window = {
    __ZYGOTE_UWP__: { version: 1, platform: 'uwp', host: 'ZygoteUwp', capabilities: ['files', 'http'] },
    external: { notify(json) { mock.clientTransport.send(json) } },
    console: { warn() {}, log() {} },
  }
  const files = new Map()
  const stats = { stat: 0, read: 0 }
  mock.host.onRequest((req) => {
    if (req.method === 'files.stat') {
      stats.stat++
      const file = files.get(req.params.path)
      if (!file) {
        mock.host.fail(req.id, { code: 'ENOENT', message: 'no such file' })
        return
      }
      mock.host.respond(req.id, { name: 'x', path: req.params.path, size: file.bytes.length, isFolder: false, lastModified: file.lastModified, mime: 'audio/mpeg' })
      return
    }
    if (req.method === 'files.read') {
      stats.read++
      const file = files.get(req.params.path)
      if (!file) {
        mock.host.fail(req.id, { code: 'ENOENT', message: 'no such file' })
        return
      }
      const offset = Number(req.params.offset) || 0
      const length = Number(req.params.length) || 0
      const slice = file.bytes.slice(offset, offset + length)
      mock.host.respond(req.id, { data: toB64(slice), encoding: 'base64', size: file.bytes.length, offset, bytesRead: slice.length, eof: offset + slice.length >= file.bytes.length })
      return
    }
    mock.host.fail(req.id, { code: 'ENOSUCHMETHOD', message: 'unexpected ' + req.method })
  })
  return {
    files,
    stats,
    put(path, bytes, lastModified = 1000) { files.set(path, { bytes: Uint8Array.from(bytes), lastModified }) },
    cleanup() {
      setTransport(null)
      if (originalWindow === undefined) delete globalThis.window
      else globalThis.window = originalWindow
      __testing.reset()
    },
  }
}

test('concurrent resolves of the same local path share one read and one blob URL (audit S-20)', async () => {
  const env = setupUwpHost()
  try {
    env.put('temp:/download/a.mp3', [1, 2, 3, 4, 5])
    const [a, b, c] = await Promise.all([
      resolvePlayableUrl('temp:/download/a.mp3'),
      resolvePlayableUrl('temp:/download/a.mp3'),
      resolvePlayableUrl('temp:/download/a.mp3'),
    ])
    assert.match(a, /^blob:/)
    assert.equal(a, b)
    assert.equal(b, c)
    assert.equal(env.stats.stat, 1, 'only one files.stat for concurrent resolves')
    assert.equal(env.stats.read, 1, 'only one files.read for concurrent resolves')
    assert.deepEqual(await readBlobUrl(a), [1, 2, 3, 4, 5])
    assert.equal(__testing.pendingCount(), 0)
    assert.deepEqual(__testing.orderKeys(), ['temp:/download/a.mp3'], 'no duplicate LRU entries')
    assert.equal(__testing.cacheKeys().length, 1)
  } finally {
    env.cleanup()
  }
})

test('native UWP audio adapter bypasses blob conversion for http and local paths', async() => {
  const env = setupUwpHost()
  try {
    globalThis.window.__ZYGOTE_NATIVE_AUDIO_ACTIVE__ = true
    assert.equal(needsPlayableResolution('http://example.com/a.mp3'), false)
    assert.equal(needsPlayableResolution('temp:/download/a.mp3'), false)
    assert.equal(needsPlayableResolution('cache:/audio/a.mp3'), false)
    assert.equal(await resolvePlayableUrl('http://example.com/a.mp3'), 'http://example.com/a.mp3')
    assert.equal(await resolvePlayableUrl('cache:/audio/a.mp3'), 'cache:/audio/a.mp3')
    assert.equal(await resolvePlayableUrl('temp:/download/a.mp3'), 'temp:/download/a.mp3')
    assert.equal(env.stats.read, 0)
    assert.equal(env.stats.stat, 0)
  } finally {
    env.cleanup()
  }
})

test('a cache hit revalidates size+mtime and skips re-reading unchanged files (audit S-30)', async () => {
  const env = setupUwpHost()
  try {
    env.put('temp:/a.mp3', [10, 20, 30], 5000)
    const first = await resolvePlayableUrl('temp:/a.mp3')
    assert.equal(env.stats.stat, 1)
    assert.equal(env.stats.read, 1)
    const second = await resolvePlayableUrl('temp:/a.mp3')
    assert.equal(second, first, 'unchanged file reuses the cached blob URL')
    assert.equal(env.stats.stat, 2, 'cache hit re-checks the file stat')
    assert.equal(env.stats.read, 1, 'unchanged file is not read again')
    assert.equal(__testing.orderKeys().length, 1)
  } finally {
    env.cleanup()
  }
})

test('an overwritten file at the same path (new size or new mtime) is re-read and the stale blob URL is revoked (audit S-30)', async () => {
  const env = setupUwpHost()
  try {
    env.put('temp:/download/song.mp3', [1, 1, 1], 1000)
    const first = await resolvePlayableUrl('temp:/download/song.mp3')
    assert.deepEqual(await readBlobUrl(first), [1, 1, 1])

    // Re-downloaded with a different size: stale bytes must not be reused.
    env.put('temp:/download/song.mp3', [2, 2, 2, 2, 2], 2000)
    const second = await resolvePlayableUrl('temp:/download/song.mp3')
    assert.notEqual(second, first, 'a changed file gets a fresh blob URL')
    assert.deepEqual(await readBlobUrl(second), [2, 2, 2, 2, 2])
    await assert.rejects(readBlobUrl(first), 'the stale blob URL was revoked')
    assert.equal(__testing.cacheKeys().length, 1, 'only one cache entry for the path')
    assert.deepEqual(__testing.orderKeys(), ['temp:/download/song.mp3'], 'LRU order has no duplicate path')

    // Same size but newer mtime (e.g. re-encoded with identical length): still refreshed.
    env.put('temp:/download/song.mp3', [3, 3, 3, 3, 3], 3000)
    const third = await resolvePlayableUrl('temp:/download/song.mp3')
    assert.notEqual(third, second)
    assert.deepEqual(await readBlobUrl(third), [3, 3, 3, 3, 3])
    await assert.rejects(readBlobUrl(second))
    assert.equal(__testing.cacheKeys().length, 1)
  } finally {
    env.cleanup()
  }
})

test('a deleted file invalidates the cached blob URL and the next resolve reports it missing (audit S-30)', async () => {
  const env = setupUwpHost()
  try {
    env.put('temp:/gone.mp3', [7, 8, 9], 1000)
    const first = await resolvePlayableUrl('temp:/gone.mp3')
    assert.match(first, /^blob:/)
    env.files.delete('temp:/gone.mp3')
    await assert.rejects(resolvePlayableUrl('temp:/gone.mp3'), /empty or missing|no such file/)
    await assert.rejects(readBlobUrl(first), 'the blob URL of a deleted file is revoked')
    assert.equal(__testing.cacheKeys().length, 0)
    assert.deepEqual(__testing.orderKeys(), [])
    assert.equal(__testing.pendingCount(), 0, 'a failed resolve does not stay pending')
    // Re-creating the file resolves normally again.
    env.put('temp:/gone.mp3', [4, 4], 4000)
    const again = await resolvePlayableUrl('temp:/gone.mp3')
    assert.match(again, /^blob:/)
    assert.deepEqual(await readBlobUrl(again), [4, 4])
  } finally {
    env.cleanup()
  }
})

test('cache is LRU with unique entries; a cache hit refreshes the eviction order (audit S-20)', async () => {
  const env = setupUwpHost()
  try {
    const paths = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => 'temp:/' + n + '.mp3')
    for (const p of paths) env.put(p, [1, 2, 3])
    const urlA = await resolvePlayableUrl(paths[0])
    await resolvePlayableUrl(paths[1])
    await resolvePlayableUrl(paths[2])
    // Touch a: order becomes [b, c, a].
    assert.equal(await resolvePlayableUrl(paths[0]), urlA)
    assert.deepEqual(__testing.orderKeys(), [paths[1], paths[2], paths[0]])
    await resolvePlayableUrl(paths[3])
    await resolvePlayableUrl(paths[4])
    assert.equal(__testing.cacheKeys().length, 5)
    // Adding the 6th evicts the least-recently-used entry b (not the oldest inserted a).
    await resolvePlayableUrl(paths[5])
    assert.deepEqual(__testing.orderKeys(), [paths[2], paths[0], paths[3], paths[4], paths[5]])
    assert.equal(__testing.cacheKeys().length, 5)
    assert.equal(new Set(__testing.orderKeys()).size, 5, 'order has no duplicates')
    assert.equal(env.files.size, 6)
    // b was evicted: resolving it again reads the file.
    const readsBefore = env.stats.read
    await resolvePlayableUrl(paths[1])
    assert.equal(env.stats.read, readsBefore + 1, 'evicted entry is re-read')
    // a is still cached: resolving it does not read the file again.
    const readsAfter = env.stats.read
    assert.equal(await resolvePlayableUrl(paths[0]), urlA)
    assert.equal(env.stats.read, readsAfter, 'still-cached entry is not re-read')
  } finally {
    env.cleanup()
  }
})

test('releasePlayableUrl drops one path or all cached blob URLs', async () => {
  const env = setupUwpHost()
  try {
    env.put('temp:/a.mp3', [1])
    env.put('temp:/b.mp3', [2])
    const a = await resolvePlayableUrl('temp:/a.mp3')
    const b = await resolvePlayableUrl('temp:/b.mp3')
    releasePlayableUrl('temp:/a.mp3')
    await assert.rejects(readBlobUrl(a))
    assert.deepEqual(__testing.orderKeys(), ['temp:/b.mp3'])
    assert.deepEqual(await readBlobUrl(b), [2])
    releasePlayableUrl()
    await assert.rejects(readBlobUrl(b))
    assert.equal(__testing.cacheKeys().length, 0)
    assert.deepEqual(__testing.orderKeys(), [])
  } finally {
    env.cleanup()
  }
})

test('direct URLs bypass the resolver; the browser virtual FS path also detects overwrites (audit S-30)', async () => {
  assert.equal(needsPlayableResolution('https://cdn.test/a.mp3'), false)
  assert.equal(needsPlayableResolution('temp:/a.mp3'), true)
  const originalWindow = globalThis.window
  try {
    delete globalThis.window
    __testing.reset()
    // Browser fallback: in-memory virtual FS.
    await FileSystem.writeFile('temp:/vfs.mp3', toB64([5, 6, 7]), 'base64')
    const first = await resolvePlayableUrl('temp:/vfs.mp3')
    assert.match(first, /^blob:/)
    assert.deepEqual(await readBlobUrl(first), [5, 6, 7])
    assert.equal(await resolvePlayableUrl('temp:/vfs.mp3'), first)
    // Overwrite with different content/length: the cached blob is refreshed.
    await new Promise((resolve) => setTimeout(resolve, 5))
    await FileSystem.writeFile('temp:/vfs.mp3', toB64([8, 9]), 'base64')
    const second = await resolvePlayableUrl('temp:/vfs.mp3')
    assert.notEqual(second, first)
    assert.deepEqual(await readBlobUrl(second), [8, 9])
    await assert.rejects(readBlobUrl(first))
  } finally {
    __testing.reset()
    if (originalWindow !== undefined) globalThis.window = originalWindow
  }
})
