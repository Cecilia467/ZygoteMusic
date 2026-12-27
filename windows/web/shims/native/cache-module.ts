// Web/UWP implementation of NativeModules.CacheModule + the native player's
// disk cache.
//
// The Android module reports/clears the app cache directory. On UWP we measure
// and clear the app's temporary/cache folders through the files bridge (artwork
// caches, temp downloads, temp files) so the Resource Cache screen is real.
// `error.log` and an in-progress `download/` directory are left alone.
//
// U-6 player disk cache (also installed here as window.__ZYGOTE_MEDIA_CACHE__):
// remote audio URLs are downloaded by the bridge into
// `cache:/audio/<hash>.<ext>` and played back from that local file on later
// plays. The player engine (windows/web/shims/player/engine.mjs) owns the
// policy (when to cache, maxCacheSize from player.cacheSize, preferring a
// cached copy); this module owns the storage details:
//   - cache key = stable hash of the remote URL + audio extension
//   - downloads go to `<file>.part` and are moved into place only when the
//     bridge reports a complete 2xx download, so a partial file is never
//     treated as cached
//   - a download that hangs (UWP HTTPS has been observed to stall) is cancelled
//     by a JS guard + the bridge timeout and simply yields "not cached"; the
//     track keeps streaming normally
//   - getCacheSize() = bytes under cache:/audio; clearCache() cancels active
//     downloads and deletes them
//   - getAppCacheSize()/clearAppCache() keep covering temp:/ + cache:/; the
//     audio cache is reported by the player's getCacheSize() instead, so
//     getAppCacheSize() skips cache:/audio to avoid double counting in the
//     Resource Cache screen.
import { bridge } from '@web/bridge'

export const AUDIO_CACHE_DIR = 'cache:/audio'
export const AUDIO_CACHE_PREFIX = AUDIO_CACHE_DIR + '/'

/** Default download timeout: a stalled HTTPS download is abandoned after this. */
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 45000
/** Extra time the JS guard waits beyond the native timeout before giving up on a hung request. */
const GUARD_EXTRA_MS = 5000
/**
 * At most this many downloads run at once. A stalled HTTPS download (observed
 * on some UWP/AppContainer setups) occupies a slot only until its timeout; any
 * further track is streamed normally and simply not cached on that attempt.
 */
const MAX_CONCURRENT_DOWNLOADS = 3

const SKIP_TEMP_NAMES = new Set(['error.log', 'download'])
// cache:/audio is the player's disk cache and is reported by TrackPlayer.getCacheSize().
const SKIP_CACHE_NAMES = new Set(['audio'])

const AUDIO_EXTS = new Set(['mp3', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'aac', 'ape', 'wma', 'mka'])

const hex8 = (n: number): string => {
  let s = (n >>> 0).toString(16)
  while (s.length < 8) s = '0' + s
  return s
}

/** Stable 64-bit-ish (two 32-bit) hash of the URL -> 16 hex chars. */
const hashUrl = (url: string): string => {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < url.length; i++) {
    const c = url.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 = (Math.imul(h2 ^ c, 0x85ebca6b) + 0x9e3779b9) >>> 0
  }
  return hex8(h1) + hex8(h2)
}

/** Audio extension used for the cache file name; URLs without a known audio extension default to mp3. */
export const audioCacheExt = (url: string): string => {
  try {
    const clean = String(url || '').split('#')[0].split('?')[0]
    const m = /\.([a-z0-9]{2,5})$/i.exec(clean)
    const ext = m ? m[1].toLowerCase() : ''
    return AUDIO_EXTS.has(ext) ? ext : 'mp3'
  } catch {
    return 'mp3'
  }
}

/** Local path of the cached copy for a remote URL: `cache:/audio/<hash>.<ext>`. */
export const mediaCachePath = (url: string): string => AUDIO_CACHE_PREFIX + hashUrl(String(url || '')) + '.' + audioCacheExt(url)

// --- bridge helpers ---------------------------------------------------------
const removeQuietly = async(path: string): Promise<void> => {
  try { await bridge.files.delete({ path }) } catch {}
}

const statSize = async(path: string): Promise<number> => {
  try {
    const info = await bridge.files.stat({ path })
    return info && !info.isFolder ? Number(info.size) || 0 : 0
  } catch {
    return 0
  }
}

const listAudioFiles = async(): Promise<Array<{ name?: string, path: string, size?: number, isFolder?: boolean, lastModified?: number }>> => {
  try {
    const res = await bridge.files.list({ path: AUDIO_CACHE_DIR })
    return (res && res.entries) || []
  } catch {
    return []
  }
}

// --- player disk cache ------------------------------------------------------
let cacheEpoch = 0
let inFlight: { [path: string]: Promise<{ path: string, bytes: number, cached: boolean } | null> } = {}
const activeJobs: { [jobId: string]: boolean } = {}
const activeParts: { [path: string]: boolean } = {}
let limitQueue: Promise<void> = Promise.resolve()

const enqueueLimit = (fn: () => Promise<void>): Promise<void> => {
  const run = limitQueue.then(fn, fn)
  limitQueue = run.then(() => undefined, () => undefined)
  return run
}

/** Returns the local path of a complete cached copy, or null. Removes empty leftovers. */
export async function mediaCacheLookup(url: string): Promise<string | null> {
  if (!bridge.available || typeof url !== 'string' || !url) return null
  const path = mediaCachePath(url)
  let exists = false
  try { exists = await bridge.files.exists(path) } catch { exists = false }
  if (!exists) return null
  const size = await statSize(path)
  if (!(size > 0)) {
    await removeQuietly(path)
    return null
  }
  return path
}

export async function mediaCacheIsCached(url: string): Promise<boolean> {
  return !!(await mediaCacheLookup(url))
}

/** Total bytes of files under cache:/audio (including any leftover .part file). */
export async function getAudioCacheSize(): Promise<number> {
  if (!bridge.available) return 0
  let total = 0
  for (const entry of await listAudioFiles()) {
    if (entry.isFolder) continue
    total += Number(entry.size) || 0
  }
  return total
}

const enforceCacheLimit = async(maxBytes: number, keepPath: string): Promise<void> => {
  if (!(maxBytes > 0)) return
  await enqueueLimit(async() => {
    const entries = (await listAudioFiles()).filter(e => !e.isFolder)
    const keepSize = await statSize(keepPath)
    const evictable: typeof entries = []
    let total = keepSize
    for (const e of entries) {
      if (e.path === keepPath) continue
      if (/\.part$/i.test(e.name || e.path)) {
        // Leftover partial download (not one of ours that is still running): drop it.
        if (!activeParts[e.path]) await removeQuietly(e.path)
        continue
      }
      total += Number(e.size) || 0
      evictable.push(e)
    }
    // Oldest first (LRU-ish: lastModified is the download completion time).
    evictable.sort((a, b) => (Number(a.lastModified) || 0) - (Number(b.lastModified) || 0))
    for (const e of evictable) {
      if (total <= maxBytes) break
      await removeQuietly(e.path)
      total -= Number(e.size) || 0
    }
  })
}

export interface MediaCacheStoreOptions {
  /** Maximum total bytes allowed under cache:/audio; 0/undefined = no limit enforcement. */
  maxBytes?: number
  /** Native files.download timeout (ms). Default 45 s. */
  timeoutMs?: number
  /** JS guard (ms) after which a hung bridge download is abandoned. Default timeoutMs + 5 s. */
  guardMs?: number
}

const doStore = async(url: string, finalPath: string, options: MediaCacheStoreOptions): Promise<{ path: string, bytes: number, cached: boolean } | null> => {
  const timeoutMs = options.timeoutMs != null ? Number(options.timeoutMs) : DEFAULT_DOWNLOAD_TIMEOUT_MS
  const guardMs = options.guardMs != null ? Number(options.guardMs) : timeoutMs + GUARD_EXTRA_MS
  const jobId = 'media-cache-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
  // Unique temp name per job: a download abandoned by clearCache() can never
  // delete or overwrite the file of a newer job for the same URL.
  const tmpPath = finalPath + '.' + jobId + '.part'
  const startedEpoch = cacheEpoch
  activeJobs[jobId] = true
  activeParts[tmpPath] = true
  let abandoned = false
  let guardTimer: any = null
  let guardResolve: ((value: null) => void) | null = null
  const guard = new Promise<null>((resolve) => {
    guardResolve = resolve
    guardTimer = setTimeout(() => {
      guardTimer = null
      if (abandoned) return
      abandoned = true
      // Tell the native side to stop; the JS promise settles even if it never answers.
      try { void bridge.files.cancelDownload(jobId).catch(() => {}) } catch {}
      if (guardResolve) guardResolve(null)
    }, guardMs > 0 ? guardMs : 1)
  })
  const work = (async(): Promise<{ path: string, bytes: number, cached: boolean } | null> => {
    try {
      const result = await bridge.files.download({ url, path: tmpPath, jobId, timeoutMs }, { timeoutMs: guardMs + 5000 })
      if (!result || result.cancelled || !(Number(result.statusCode) >= 200 && Number(result.statusCode) < 300) || !(Number(result.bytesWritten) > 0)) {
        await removeQuietly(tmpPath)
        return null
      }
      const info = await bridge.files.stat({ path: tmpPath })
      const size = Number(info && info.size) || 0
      const maxBytes = Number(options.maxBytes) || 0
      if (abandoned || startedEpoch !== cacheEpoch || !(size > 0) || (maxBytes > 0 && size > maxBytes)) {
        await removeQuietly(tmpPath)
        return null
      }
      try {
        await bridge.files.move(tmpPath, finalPath)
      } catch {
        await removeQuietly(tmpPath)
        return null
      }
      return { path: finalPath, bytes: size, cached: false }
    } catch {
      await removeQuietly(tmpPath)
      return null
    }
  })()
  let outcome: { path: string, bytes: number, cached: boolean } | null = null
  try {
    outcome = await Promise.race([work, guard])
  } catch {
    outcome = null
  }
  if (guardTimer != null) {
    clearTimeout(guardTimer)
    guardTimer = null
  }
  // If the guard won, `abandoned` is true and `work` cleans up the temp file when/if it settles.
  // If clearCache() ran while this download was in flight, never report success:
  // the file it produced has already been deleted (or will be by `work`).
  if (abandoned || startedEpoch !== cacheEpoch) outcome = null
  delete activeJobs[jobId]
  delete activeParts[tmpPath]
  if (!outcome || !outcome.path) return null
  await enforceCacheLimit(Number(options.maxBytes) || 0, outcome.path)
  return outcome
}

/**
 * Download a remote URL into the audio cache. Best effort: resolves with
 * `{ path, bytes, cached: false }` after a complete download, `{ path, bytes,
 * cached: true }` when already cached, or null on any failure/timeout/clear.
 */
export async function mediaCacheStore(url: string, options: MediaCacheStoreOptions = {}): Promise<{ path: string, bytes: number, cached: boolean } | null> {
  if (!bridge.available || typeof url !== 'string' || !url) return null
  const finalPath = mediaCachePath(url)
  const existing = await mediaCacheLookup(url)
  if (existing) return { path: existing, bytes: await statSize(existing), cached: true }
  const running = inFlight[finalPath]
  if (running) return await running
  if (Object.keys(activeJobs).length >= MAX_CONCURRENT_DOWNLOADS) return null
  const task = doStore(url, finalPath, options || {})
  inFlight[finalPath] = task
  const cleanup = (): void => { if (inFlight[finalPath] === task) delete inFlight[finalPath] }
  task.then(cleanup, cleanup)
  return await task
}

/** Delete one cached copy (used when a cached file turns out to be unplayable). */
export async function mediaCacheRemove(url: string): Promise<boolean> {
  if (!bridge.available || typeof url !== 'string' || !url) return false
  const path = mediaCachePath(url)
  const existed = await statSize(path) > 0
  await removeQuietly(path)
  return existed
}

/** Cancel active downloads, invalidate in-flight results and delete every file under cache:/audio. */
export async function clearAudioCache(): Promise<void> {
  if (!bridge.available) return
  cacheEpoch++
  inFlight = {}
  const jobIds = Object.keys(activeJobs)
  for (const id of jobIds) {
    try { await bridge.files.cancelDownload(id) } catch {}
  }
  const entries = await listAudioFiles()
  for (const entry of entries) await removeQuietly(entry.path)
  // Remove the now-empty folder so no stale directory remains.
  try { await bridge.files.delete({ path: AUDIO_CACHE_DIR }) } catch {}
}

// --- app cache (temp:/ + cache:/, excluding the player audio cache) ---------
async function folderSize(path: string, depth: number, skipNames: Set<string> | null): Promise<number> {
  try {
    const res = await bridge.files.list({ path })
    let total = 0
    for (const entry of res?.entries ?? []) {
      if (depth === 0 && skipNames && skipNames.has(entry.name)) continue
      if (entry.isFolder) total += await folderSize(entry.path, depth + 1, null)
      else total += Number(entry.size) || 0
    }
    return total
  } catch {
    return 0
  }
}

async function clearFolder(path: string, depth: number, skipNames: Set<string> | null): Promise<void> {
  try {
    const res = await bridge.files.list({ path })
    for (const entry of res?.entries ?? []) {
      if (depth === 0 && skipNames && skipNames.has(entry.name)) continue
      if (entry.isFolder) {
        await clearFolder(entry.path, depth + 1, null)
        try { await bridge.files.delete({ path: entry.path }) } catch {}
      } else {
        try { await bridge.files.delete({ path: entry.path }) } catch {}
      }
    }
  } catch {}
}

export function installCacheModule(NativeModules: Record<string, any>): void {
  NativeModules.CacheModule = {
    addListener() {},
    removeListeners() {},
    async getAppCacheSize(): Promise<number> {
      if (bridge.available) {
        // cache:/audio belongs to the player's disk cache and is added separately
        // by ResourceCache via TrackPlayer.getCacheSize().
        return await folderSize('temp:/', 0, SKIP_TEMP_NAMES) + await folderSize('cache:/', 0, SKIP_CACHE_NAMES)
      }
      try {
        const storage = (navigator as any).storage
        if (storage?.estimate) {
          const estimate = await storage.estimate()
          if (typeof estimate?.usage === 'number') return Math.trunc(estimate.usage)
        }
      } catch {}
      return 0
    },
    async clearAppCache(): Promise<void> {
      if (bridge.available) {
        await clearFolder('temp:/', 0, SKIP_TEMP_NAMES)
        await clearFolder('cache:/', 0, null)
        return
      }
      try {
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys()
          await Promise.all(keys.map(key => caches.delete(key)))
        }
      } catch {}
    },
  }
  installMediaCacheHook()
}

/** Expose the disk-cache storage layer to the player engine. */
function installMediaCacheHook(): void {
  if (typeof window === 'undefined') return
  const w = window as any
  w.__ZYGOTE_MEDIA_CACHE__ = {
    version: 1,
    // False in a plain browser (no native bridge): the engine then keeps its
    // original synchronous remote-streaming path instead of doing a cache lookup.
    get available(): boolean {
      return bridge.available
    },
    isCached: mediaCacheIsCached,
    lookup: mediaCacheLookup,
    store: mediaCacheStore,
    remove: mediaCacheRemove,
    getCacheSize: getAudioCacheSize,
    clearCache: clearAudioCache,
  }
}
