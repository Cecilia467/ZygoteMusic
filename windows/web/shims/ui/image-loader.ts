// Remote image loader behind the UWP WebView image shim (ui/image.tsx).
//
// Remote artwork is fetched through the shared fetch-proxy transport policy
// (`fetchBytesHttpFirst`: HTTP-first only for safe credential-free GETs,
// bounded TLS fallback, shared timeout budget) instead of calling
// `bridge.http.fetch` directly, which used to hit the TLS-only branch and stall
// https covers on UWP (audit S-04). Failures reject promptly and always release
// the concurrency slot, so one bad image can never block the rest of the queue;
// the caller turns a rejection into `onError` (audit S-13).
//
// The module is DOM-free (only Blob/URL.createObjectURL for the final blob URL)
// so it can be unit-tested with `node --test` against a mock bridge transport.
import { fetchBytesHttpFirst } from '../../bridge/fetch-proxy.ts'
import { bytesToBase64 } from '../../bridge/codec.ts'

export const REMOTE_IMAGE_LIMIT = 100
export const REMOTE_IMAGE_CONCURRENCY = 4
// Covers are decorative: fail faster than the default 30s API budget so a dead
// host frees its queue slot quickly (audit S-04).
export const REMOTE_IMAGE_TIMEOUT_MS = 12000

export type RemoteImageHeaders = { [name: string]: string }

export interface RemoteImageLoadOptions {
  headers?: RemoteImageHeaders
  timeoutMs?: number
}

const REMOTE_IMAGE_CACHE = new Map<string, string>()
const PENDING_IMAGES = new Map<string, Promise<string>>()
const REMOTE_IMAGE_REFS = new Map<string, number>()
const PENDING_REVOKE = new Set<string>()
const remoteImageQueue: Array<() => void> = []
let maxCacheEntries = REMOTE_IMAGE_LIMIT
let maxConcurrentLoads = REMOTE_IMAGE_CONCURRENCY
let activeRemoteImageLoads = 0

export const isRemoteImage = (uri: string) => /^https?:\/\//i.test(uri)

const revokeIfUnused = (url: string) => {
  if (!PENDING_REVOKE.has(url)) return
  if ((REMOTE_IMAGE_REFS.get(url) || 0) > 0) return
  PENDING_REVOKE.delete(url)
  try { URL.revokeObjectURL(url) } catch {}
}

/** Pin a blob URL while at least one <img> is displaying it. */
export const retainRemoteImage = (url: string) => {
  REMOTE_IMAGE_REFS.set(url, (REMOTE_IMAGE_REFS.get(url) || 0) + 1)
}

/** Release a pin; revokes the blob URL once it was evicted and nobody uses it. */
export const releaseRemoteImage = (url: string) => {
  const next = (REMOTE_IMAGE_REFS.get(url) || 0) - 1
  if (next > 0) REMOTE_IMAGE_REFS.set(url, next)
  else {
    REMOTE_IMAGE_REFS.delete(url)
    revokeIfUnused(url)
  }
}

const pumpRemoteImageQueue = () => {
  while (activeRemoteImageLoads < maxConcurrentLoads && remoteImageQueue.length) {
    const run = remoteImageQueue.shift()!
    activeRemoteImageLoads++
    run()
  }
}

/**
 * Look up a cached blob/data URL and mark it as most-recently-used. `Map`
 * iterates in insertion order, so a hit is moved to the end; eviction then
 * drops the least-recently-used cover instead of the oldest inserted one
 * (audit S-14: this used to be FIFO despite the LRU comment).
 */
export const getCachedRemoteImage = (uri: string): string | undefined => {
  const cached = REMOTE_IMAGE_CACHE.get(uri)
  if (cached === undefined) return undefined
  REMOTE_IMAGE_CACHE.delete(uri)
  REMOTE_IMAGE_CACHE.set(uri, cached)
  return cached
}

const evictRemoteImage = (uri: string) => {
  const oldUrl = REMOTE_IMAGE_CACHE.get(uri)
  if (oldUrl === undefined) return
  REMOTE_IMAGE_CACHE.delete(uri)
  if (oldUrl.indexOf('blob:') === 0) {
    PENDING_REVOKE.add(oldUrl)
    revokeIfUnused(oldUrl)
  }
}

const storeRemoteImage = (uri: string, url: string) => {
  // A retried load may replace a stale entry for the same URI: drop the old
  // blob URL first (after its last user releases it) instead of leaking it.
  if (REMOTE_IMAGE_CACHE.has(uri)) {
    const previous = REMOTE_IMAGE_CACHE.get(uri)
    REMOTE_IMAGE_CACHE.delete(uri)
    if (previous && previous !== url && previous.indexOf('blob:') === 0) {
      PENDING_REVOKE.add(previous)
      revokeIfUnused(previous)
    }
  }
  REMOTE_IMAGE_CACHE.set(uri, url)
  while (REMOTE_IMAGE_CACHE.size > maxCacheEntries) {
    const oldest = REMOTE_IMAGE_CACHE.keys().next().value
    if (oldest === undefined) break
    evictRemoteImage(oldest)
  }
}

const createImageUrl = (bytes: Uint8Array, contentType: string): string => {
  try {
    const blob = new Blob([bytes as any], { type: contentType })
    return URL.createObjectURL(blob)
  } catch {
    // Fallback for hosts without Blob/object URLs.
    return `data:${contentType};base64,${bytesToBase64(bytes)}`
  }
}

/**
 * Load a remote image and resolve with a renderable URL (blob: URL, or data:
 * URL on hosts without Blob/object URLs). The concurrency slot is released
 * whether the fetch succeeds or fails.
 */
export const loadRemoteImage = (uri: string, options?: RemoteImageLoadOptions): Promise<string> => {
  const cached = getCachedRemoteImage(uri)
  if (cached !== undefined) return Promise.resolve(cached)
  const pending = PENDING_IMAGES.get(uri)
  if (pending) return pending
  const headers = options && options.headers
  const timeoutMs = options && typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : REMOTE_IMAGE_TIMEOUT_MS
  const task = new Promise<string>((resolve, reject) => {
    const run = () => {
      // `.then(done, done)` instead of `.finally` (EdgeHTML 15 has no
      // Promise.prototype.finally): the slot is always returned.
      const done = () => {
        activeRemoteImageLoads = Math.max(0, activeRemoteImageLoads - 1)
        pumpRemoteImageQueue()
      }
      fetchBytesHttpFirst(uri, { headers, timeoutMs }).then(res => {
        if (!res || !res.ok || !res.bytes || res.bytes.length === 0) {
          throw new Error('image fetch failed: HTTP ' + (res ? res.status : 0))
        }
        const contentType = res.contentType || 'image/jpeg'
        const url = createImageUrl(res.bytes, contentType)
        storeRemoteImage(uri, url)
        PENDING_IMAGES.delete(uri)
        resolve(url)
      }).catch(err => {
        PENDING_IMAGES.delete(uri)
        reject(err)
      }).then(done, done)
    }
    remoteImageQueue.push(run)
    pumpRemoteImageQueue()
  })
  PENDING_IMAGES.set(uri, task)
  return task
}

export const clearRemoteImageCache = async() => {
  const uris = Array.from(REMOTE_IMAGE_CACHE.keys())
  for (const uri of uris) evictRemoteImage(uri)
}

// Exported for tests only.
export const __testing = {
  reset() {
    for (const url of REMOTE_IMAGE_CACHE.values()) {
      if (url.indexOf('blob:') === 0) {
        try { URL.revokeObjectURL(url) } catch {}
      }
    }
    REMOTE_IMAGE_CACHE.clear()
    PENDING_IMAGES.clear()
    REMOTE_IMAGE_REFS.clear()
    PENDING_REVOKE.clear()
    remoteImageQueue.length = 0
    activeRemoteImageLoads = 0
    maxCacheEntries = REMOTE_IMAGE_LIMIT
    maxConcurrentLoads = REMOTE_IMAGE_CONCURRENCY
  },
  setCacheLimit(limit: number) { maxCacheEntries = limit },
  setConcurrency(limit: number) { maxConcurrentLoads = Math.max(1, limit) },
  cacheKeys() { return Array.from(REMOTE_IMAGE_CACHE.keys()) },
  cacheSize() { return REMOTE_IMAGE_CACHE.size },
  pendingCount() { return PENDING_IMAGES.size },
  activeLoads() { return activeRemoteImageLoads },
  queuedCount() { return remoteImageQueue.length },
  refCount(url: string) { return REMOTE_IMAGE_REFS.get(url) || 0 },
  isPendingRevoke(url: string) { return PENDING_REVOKE.has(url) },
}
