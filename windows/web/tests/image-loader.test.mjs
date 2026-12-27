// Remote image loader tests (audit S-04 / S-13 / S-14).
// Drives the real fetch-proxy transport policy against a mock native host, so
// the image path is verified to use HTTP-first for safe GETs, release its
// queue slot on failure, and keep an LRU (not FIFO) blob cache.
//
// Run with:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests

import test from 'node:test'
import assert from 'node:assert/strict'

import { createMockTransport, setTransport } from '../bridge/transport.ts'
import { bytesToBase64 } from '../bridge/codec.ts'

const loader = await import('../shims/ui/image-loader.ts')
const { __testing } = loader

const IMAGE_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
}

function setupHost() {
  const mock = createMockTransport()
  setTransport(mock.clientTransport)
  const requests = []
  return {
    mock,
    requests,
    cleanup() {
      setTransport(null)
      __testing.reset()
    },
  }
}

function imageResponse(req, bytes, contentType = 'image/jpeg') {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    url: req.params.url,
    headers: { 'content-type': contentType },
    body: bytesToBase64(new Uint8Array(bytes)),
    bodyEncoding: 'base64',
  }
}

async function readBlobUrl(url) {
  const res = await fetch(url)
  return Array.from(new Uint8Array(await res.arrayBuffer()))
}

test('remote image https GET goes through HTTP-first proxy and resolves to a blob URL (audit S-04)', async () => {
  const env = setupHost()
  try {
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.requests.push(req.params)
      env.mock.host.respond(req.id, imageResponse(req, [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3], 'image/jpeg'))
    })
    const url = await loader.loadRemoteImage('https://cover.example.com/a.jpg', { headers: IMAGE_HEADERS, timeoutMs: 12000 })
    assert.match(url, /^blob:/)
    assert.deepEqual(await readBlobUrl(url), [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    assert.equal(env.requests.length, 1)
    assert.equal(env.requests[0].url, 'http://cover.example.com/a.jpg')
    assert.equal(env.requests[0].method, 'GET')
    assert.equal(env.requests[0].followRedirects, false)
    assert.equal(env.requests[0].timeoutMs, 12000)
    assert.equal(env.requests[0].headers['user-agent'], IMAGE_HEADERS['User-Agent'])
    assert.equal(__testing.pendingCount(), 0)
    assert.equal(__testing.activeLoads(), 0)
  } finally {
    env.cleanup()
  }
})

test('remote image falls back to TLS on a redirect/403 and uses the TLS bytes', async () => {
  const env = setupHost()
  try {
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.requests.push(req.params)
      if (/^http:\/\//i.test(req.params.url)) {
        env.mock.host.respond(req.id, {
          ok: false, status: 301, statusText: 'Moved Permanently', url: req.params.url,
          headers: { location: 'https://cdn.example.com/cover.jpg' }, body: '', bodyEncoding: 'utf8',
        })
      } else {
        env.mock.host.respond(req.id, imageResponse(req, [9, 8, 7, 6], 'image/png'))
      }
    })
    const url = await loader.loadRemoteImage('https://cdn.example.com/cover.jpg', { headers: IMAGE_HEADERS })
    assert.match(url, /^blob:/)
    assert.deepEqual(await readBlobUrl(url), [9, 8, 7, 6])
    assert.equal(env.requests.length, 2)
    assert.equal(env.requests[0].url, 'http://cdn.example.com/cover.jpg')
    assert.equal(env.requests[1].url, 'https://cdn.example.com/cover.jpg')
    assert.equal(env.requests[1].followRedirects, true)
  } finally {
    env.cleanup()
  }
})

test('concurrent loads of the same cover share one request and one blob URL', async () => {
  const env = setupHost()
  try {
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.requests.push(req.params)
      setTimeout(() => env.mock.host.respond(req.id, imageResponse(req, [1, 2, 3])), 10)
    })
    const [a, b, c] = await Promise.all([
      loader.loadRemoteImage('https://cover.example.com/same.jpg', { headers: IMAGE_HEADERS }),
      loader.loadRemoteImage('https://cover.example.com/same.jpg', { headers: IMAGE_HEADERS }),
      loader.loadRemoteImage('https://cover.example.com/same.jpg', { headers: IMAGE_HEADERS }),
    ])
    assert.equal(a, b)
    assert.equal(b, c)
    assert.equal(env.requests.length, 1)
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/same.jpg'), a)
    assert.equal(__testing.pendingCount(), 0)
  } finally {
    env.cleanup()
  }
})

test('a failed image rejects promptly, frees its queue slot and does not block later images (audit S-13/S-04)', async () => {
  const env = setupHost()
  try {
    __testing.setConcurrency(1)
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.requests.push(req.params)
      if (req.params.url.includes('missing')) {
        // 404 over plain HTTP, TLS unreachable → proxy returns the HTTP 404 quickly.
        if (/^http:\/\//i.test(req.params.url)) {
          env.mock.host.respond(req.id, { ok: false, status: 404, statusText: 'Not Found', url: req.params.url, headers: {}, body: 'missing', bodyEncoding: 'utf8' })
        } else {
          env.mock.host.respond(req.id, { ok: false, status: 0, statusText: '', url: req.params.url, headers: {}, body: 'Request timed out after 2000 ms', bodyEncoding: 'utf8' })
        }
        return
      }
      if (req.params.url.includes('slow')) {
        // Native timeout: proxy must not retry TLS (S-29), so this rejects fast.
        env.mock.host.respond(req.id, { ok: false, status: 0, statusText: '', url: req.params.url, headers: {}, body: 'Request timed out after 12000 ms', bodyEncoding: 'utf8' })
        return
      }
      env.mock.host.respond(req.id, imageResponse(req, [4, 5, 6]))
    })
    const bad = loader.loadRemoteImage('https://cover.example.com/missing.jpg', { headers: IMAGE_HEADERS, timeoutMs: 12000 })
    const slow = loader.loadRemoteImage('https://cover.example.com/slow.jpg', { headers: IMAGE_HEADERS, timeoutMs: 12000 })
    const good = loader.loadRemoteImage('https://cover.example.com/good.jpg', { headers: IMAGE_HEADERS, timeoutMs: 12000 })
    await assert.rejects(bad, (err) => /image fetch failed: HTTP 404/.test(err.message))
    await assert.rejects(slow, (err) => /timed out/i.test(err.message))
    const url = await good
    assert.match(url, /^blob:/)
    assert.deepEqual(await readBlobUrl(url), [4, 5, 6])
    // Missing image made 2 requests (HTTP probe + bounded TLS fallback); the
    // timed-out one made exactly 1 (no TLS retry); the good one made 1.
    const missingRequests = env.requests.filter((r) => r.url.includes('missing'))
    assert.equal(missingRequests.length, 2)
    assert.ok(missingRequests[1].timeoutMs <= 2000, 'image TLS fallback must stay bounded')
    assert.equal(env.requests.filter((r) => r.url.includes('slow')).length, 1)
    assert.equal(env.requests.filter((r) => r.url.includes('good')).length, 1)
    // Failed URIs are not cached; the queue is fully drained.
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/missing.jpg'), undefined)
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/slow.jpg'), undefined)
    assert.equal(__testing.cacheSize(), 1)
    assert.equal(__testing.pendingCount(), 0)
    assert.equal(__testing.activeLoads(), 0)
    assert.equal(__testing.queuedCount(), 0)
    // A retry of a previously failed cover is allowed.
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.mock.host.respond(req.id, imageResponse(req, [7]))
    })
    const retried = await loader.loadRemoteImage('https://cover.example.com/missing.jpg', { headers: IMAGE_HEADERS })
    assert.match(retried, /^blob:/)
  } finally {
    env.cleanup()
  }
})

test('remote image cache is LRU: a cache hit refreshes the entry before eviction (audit S-14)', async () => {
  const env = setupHost()
  try {
    __testing.setCacheLimit(3)
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.requests.push(req.params)
      env.mock.host.respond(req.id, imageResponse(req, [1]))
    })
    const a = await loader.loadRemoteImage('https://cover.example.com/a.jpg', { headers: IMAGE_HEADERS })
    const b = await loader.loadRemoteImage('https://cover.example.com/b.jpg', { headers: IMAGE_HEADERS })
    const c = await loader.loadRemoteImage('https://cover.example.com/c.jpg', { headers: IMAGE_HEADERS })
    assert.deepEqual(__testing.cacheKeys(), [
      'https://cover.example.com/a.jpg',
      'https://cover.example.com/b.jpg',
      'https://cover.example.com/c.jpg',
    ])
    // Touch A: it becomes most-recently-used, so B is the LRU entry.
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/a.jpg'), a)
    assert.deepEqual(__testing.cacheKeys(), [
      'https://cover.example.com/b.jpg',
      'https://cover.example.com/c.jpg',
      'https://cover.example.com/a.jpg',
    ])
    // Adding D evicts B (not A, the oldest inserted).
    const d = await loader.loadRemoteImage('https://cover.example.com/d.jpg', { headers: IMAGE_HEADERS })
    assert.deepEqual(__testing.cacheKeys(), [
      'https://cover.example.com/c.jpg',
      'https://cover.example.com/a.jpg',
      'https://cover.example.com/d.jpg',
    ])
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/a.jpg'), a)
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/b.jpg'), undefined)
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/c.jpg'), c)
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/d.jpg'), d)
    // Reloading A is a cache hit: no extra request, same blob URL.
    const before = env.requests.length
    assert.equal(await loader.loadRemoteImage('https://cover.example.com/a.jpg', { headers: IMAGE_HEADERS }), a)
    assert.equal(env.requests.length, before)
    assert.equal(__testing.cacheSize(), 3)
  } finally {
    env.cleanup()
  }
})

test('evicted blob URLs are revoked only after their last <img> releases them; clear empties the cache', async () => {
  const env = setupHost()
  try {
    __testing.setCacheLimit(2)
    env.mock.host.onRequest((req) => {
      if (req.method !== 'http.fetch') return
      env.mock.host.respond(req.id, imageResponse(req, [1]))
    })
    const a = await loader.loadRemoteImage('https://cover.example.com/a.jpg', { headers: IMAGE_HEADERS })
    const b = await loader.loadRemoteImage('https://cover.example.com/b.jpg', { headers: IMAGE_HEADERS })
    // Two components still display A and B.
    loader.retainRemoteImage(a)
    loader.retainRemoteImage(b)
    assert.equal(__testing.refCount(a), 1)
    // Loading C evicts A, but A is pinned by a mounted <img> → deferred revoke.
    const c = await loader.loadRemoteImage('https://cover.example.com/c.jpg', { headers: IMAGE_HEADERS })
    assert.equal(loader.getCachedRemoteImage('https://cover.example.com/a.jpg'), undefined)
    assert.equal(__testing.isPendingRevoke(a), true)
    // The last <img> using A unmounts → now it can be revoked (fetch fails).
    loader.releaseRemoteImage(a)
    assert.equal(__testing.isPendingRevoke(a), false)
    await assert.rejects(readBlobUrl(a))
    // B and C are still usable.
    assert.deepEqual(await readBlobUrl(b), [1])
    assert.deepEqual(await readBlobUrl(c), [1])
    loader.releaseRemoteImage(b)
    await loader.clearRemoteImageCache()
    assert.equal(__testing.cacheSize(), 0)
    assert.equal(__testing.isPendingRevoke(b), false)
    await assert.rejects(readBlobUrl(b))
  } finally {
    env.cleanup()
  }
})
