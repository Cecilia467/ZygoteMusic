// Resolve a local media path from the app (temp:/..., local:/..., pick:<hex>:/...)
// into a URL an HTMLAudioElement can play.
//
// Remote URLs (https:, blob:, data:, ms-appx*) are returned unchanged. Local
// files are read through the bridge (UWP) or the virtual FS (browser), wrapped
// in a Blob and exposed as an object URL. Results are cached per path so
// replaying a track does not re-read it; the cache keeps at most a few entries
// and revokes the least-recently-used object URLs.
//
// Cache correctness (audit S-20 / S-30):
//   - concurrent resolves of the same path share one in-flight read (no double
//     file read, no leaked second blob URL, no duplicate LRU entries);
//   - every cache hit re-checks the file's size + mtime, so a re-downloaded /
//     re-imported / overwritten file at the same path never plays stale bytes.
//
// The player engine calls this through the global hook
// `window.__ZYGOTE_RESOLVE_MEDIA_URL__` (installed by native/index.ts):
//
//   const resolved = await window.__ZYGOTE_RESOLVE_MEDIA_URL__(track.url)
//   audio.src = resolved
//
// This is what makes local music / downloaded songs playable on the web/UWP
// port, where `pick:`/`temp:` paths are not real browser URLs.

import { getBridgeClient } from '../../bridge/index.ts'
import { base64ToBytes } from '../../bridge/codec.ts'
import { isUwpHost } from '../../bridge/transport.ts'
import { FileSystem } from './react-native-file-system.ts'

interface CacheEntry {
  objectUrl: string
  size: number
  mtime: number
  mime: string
  /** Local file backing a downloaded remote URL (defaults to the cache key). */
  localPath?: string
}

const cache: { [path: string]: CacheEntry } = {}
// LRU order: least-recently-used first, most-recently-used last. Each cached
// path appears exactly once (audit S-20: a duplicate entry used to distort the
// MAX_CACHED accounting and leave a blob URL unrevoked).
const order: string[] = []
// In-flight reads keyed by normalized path so concurrent callers share one
// read / one blob URL (audit S-20).
const pending: { [path: string]: Promise<string> } = {}
const MAX_CACHED = 5
const READ_CHUNK = 360000

const MIME_BY_EXT: { [ext: string]: string } = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ape: 'audio/ape',
  wma: 'audio/x-ms-wma',
  mka: 'audio/x-matroska',
}

function mimeForPath(path: string): string {
  const clean = String(path || '').split(/[?#]/)[0]
  const i = clean.lastIndexOf('.')
  const ext = i >= 0 ? clean.slice(i + 1).toLowerCase() : ''
  return MIME_BY_EXT[ext] || 'application/octet-stream'
}

function isDirectUrl(url: string): boolean {
  return /^(https?:|blob:|data:|ms-appx|ms-appdata|about:)/i.test(url)
}

/** True while the UWP shell's native MediaPlayer adapter owns playback. */
function isNativeAudioActive(): boolean {
  try {
    return typeof window !== 'undefined' && !!(window as any).__ZYGOTE_NATIVE_AUDIO_ACTIVE__
  } catch {
    return false
  }
}

function normalizeLocalPath(url: string): string {
  if (/^file:\/\//i.test(url)) {
    let path = url.replace(/^file:\/\//i, '')
    try { path = decodeURIComponent(path) } catch {}
    return path
  }
  return url
}

function touchOrder(path: string): void {
  const index = order.indexOf(path)
  if (index >= 0) order.splice(index, 1)
  order.push(path)
}

function revoke(path: string): void {
  const entry = cache[path]
  if (!entry) return
  try { URL.revokeObjectURL(entry.objectUrl) } catch {}
  delete cache[path]
  const index = order.indexOf(path)
  if (index >= 0) order.splice(index, 1)
}

/** Drop one cached object URL (call when a track is removed) or all of them. */
export function releasePlayableUrl(path?: string): void {
  if (path == null) {
    for (const key of order.slice()) revoke(key)
    return
  }
  revoke(path)
}

interface LocalStat {
  /** File size in bytes, or -1 when the file cannot be stat'ed. */
  size: number
  /** Last-modified time (ms), or 0 when unknown. */
  mtime: number
}

async function statLocal(path: string): Promise<LocalStat> {
  try {
    if (isUwpHost()) {
      const info = await getBridgeClient().request<{ size?: number, lastModified?: number, mtime?: number }>('files.stat', { path }, { timeoutMs: 15000 })
      return {
        size: Number(info && info.size) || 0,
        mtime: Number(info && (info.lastModified ?? info.mtime)) || 0,
      }
    }
    const info = await FileSystem.stat(path)
    return {
      size: Number(info && info.size) || 0,
      mtime: Number(info && info.lastModified) || 0,
    }
  } catch {
    return { size: -1, mtime: 0 }
  }
}

async function readLocalBytes(path: string): Promise<{ parts: Uint8Array[], size: number, mime: string, mtime: number }> {
  if (isUwpHost()) {
    const client = getBridgeClient()
    const info = await client.request<{ size?: number, mime?: string, lastModified?: number }>('files.stat', { path }, { timeoutMs: 15000 })
    const size = Number(info && info.size) || 0
    const mime = (info && info.mime) || mimeForPath(path)
    const mtime = Number(info && info.lastModified) || 0
    if (size <= 0) return { parts: [], size: 0, mime, mtime }
    const parts: Uint8Array[] = []
    let offset = 0
    while (offset < size) {
      const chunk = await client.request<{ data?: string, eof?: boolean }>('files.read', {
        path,
        offset,
        length: Math.min(READ_CHUNK, size - offset),
        encoding: 'base64',
      }, { timeoutMs: 30000 })
      const bytes = base64ToBytes((chunk && chunk.data) || '')
      if (!bytes.length) break
      parts.push(bytes)
      offset += bytes.length
      if (chunk && chunk.eof) break
    }
    let total = 0
    for (const part of parts) total += part.length
    // Hand the chunks straight to Blob: avoids a second full-size Uint8Array
    // copy (large local FLAC files previously needed 2–3× their size in RAM).
    return { parts, size: total, mime, mtime }
  }
  // Browser: virtual FS backed by the react-native-file-system shim.
  let mtime = 0
  try {
    const info = await FileSystem.stat(path)
    mtime = Number(info && info.lastModified) || 0
  } catch {}
  const base64 = await FileSystem.readFile(path, 'base64')
  const bytes = base64ToBytes(base64)
  return { parts: bytes.length ? [bytes] : [], size: bytes.length, mime: mimeForPath(path), mtime }
}

/**
 * A cached entry is still valid when the file on disk has the same size and
 * (when both sides report one) the same mtime. A missing/unstatable file is
 * treated as changed so the stale blob is dropped and the read reports the
 * real "missing" error (audit S-30).
 */
async function isCacheEntryFresh(path: string, entry: CacheEntry): Promise<boolean> {
  const info = await statLocal(entry.localPath || path)
  if (info.size < 0) return false
  if (info.size !== entry.size) return false
  if (info.mtime > 0 && info.mtime !== entry.mtime) return false
  return true
}

async function loadAndCache(path: string, cacheKey: string = path, localPath: string = path): Promise<string> {
  const { parts, size, mime, mtime } = await readLocalBytes(localPath)
  if (!size) throw new Error('Media file is empty or missing: ' + path)
  let objectUrl: string
  try {
    const blob = new Blob(parts as any, { type: mime })
    objectUrl = URL.createObjectURL(blob)
  } catch (err) {
    throw new Error('Unable to create a playable URL for ' + path + ': ' + String((err as Error)?.message ?? err))
  }
  // Defensive: never leave a previous blob for this path unrevoked (the stale
  // entry is normally revoked before the read, but a concurrent release/retry
  // must not leak the old URL).
  const previous = cache[cacheKey]
  if (previous) {
    try { URL.revokeObjectURL(previous.objectUrl) } catch {}
    delete cache[cacheKey]
  }
  cache[cacheKey] = { objectUrl, size, mtime, mime, localPath: localPath === cacheKey ? undefined : localPath }
  touchOrder(cacheKey)
  while (order.length > MAX_CACHED) {
    const oldest = order[0]
    if (oldest === cacheKey) break
    revoke(oldest)
  }
  return objectUrl
}

const REMOTE_DIR = 'temp:/remote-audio'

function hashUrl(text: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

function remoteAudioExt(url: string): string {
  const clean = url.split(/[?#]/)[0]
  const m = clean.match(/\.([a-z0-9]{2,5})$/i)
  const ext = m ? m[1].toLowerCase() : 'mp3'
  return /^(mp3|flac|ogg|oga|opus|wav|m4a|aac|ape|wma)$/.test(ext) ? ext : 'mp3'
}

/**
 * UWP: HTMLAudioElement cannot reliably load plain-HTTP remote audio (and the
 * AppContainer TLS stack stalls on HTTPS after the first handshake). Download
 * the URL through the bridge to a temp file, then play it as a blob URL, the
 * same path local/downloaded tracks use.
 */
async function ensureRemoteFile(url: string): Promise<string> {
  const path = `${REMOTE_DIR}/${hashUrl(url)}.${remoteAudioExt(url)}`
  const existing = await statLocal(path)
  if (existing.size > 0) return path
  const client = getBridgeClient()
  const result: any = await client.request('files.download', {
    url,
    path,
    headers: {},
    jobId: 'play_' + hashUrl(url),
    timeoutMs: 45000,
  }, { timeoutMs: 0 })
  if (!result || Number(result.statusCode) < 200 || Number(result.statusCode) >= 300 || Number(result.bytesWritten || 0) <= 0) {
    throw new Error('Unable to download audio: ' + url + ' (status ' + String(result && result.statusCode) + ')')
  }
  const info = await statLocal(path)
  if (info.size <= 0) throw new Error('Downloaded audio file is empty: ' + url)
  return path
}

/**
 * Resolve a track URL to something HTMLAudioElement can load. Remote URLs
 * resolve to themselves; local paths resolve to a cached blob: URL.
 */
export function resolvePlayableUrl(url: string): Promise<string> {
  if (url == null) return Promise.resolve('')
  const raw = String(url)
  if (!raw) return Promise.resolve('')
  // Native MediaPlayer resolves http(s) and local:/temp:/cache:/pick: paths itself;
  // no blob conversion is needed (and blob URLs cannot be handed to WinRT).
  if (isNativeAudioActive()) return Promise.resolve(raw)
  const remoteHttp = isUwpHost() && /^http:\/\//i.test(raw)
  if (isDirectUrl(raw) && !remoteHttp) return Promise.resolve(raw)
  const cacheKey = remoteHttp ? raw : normalizeLocalPath(raw)
  const inflight = pending[cacheKey]
  if (inflight) return inflight
  const task = (async(): Promise<string> => {
    const cached = cache[cacheKey]
    if (cached) {
      if (await isCacheEntryFresh(cacheKey, cached)) {
        touchOrder(cacheKey)
        return cached.objectUrl
      }
      revoke(cacheKey)
    }
    if (remoteHttp) {
      const localPath = await ensureRemoteFile(raw)
      return loadAndCache(raw, raw, localPath)
    }
    return loadAndCache(cacheKey)
  })()
  pending[cacheKey] = task
  const clear = () => { if (pending[cacheKey] === task) delete pending[cacheKey] }
  task.then(clear, clear)
  return task
}

/** True when a URL/path needs the local resolver before it can be played. */
export function needsPlayableResolution(url: unknown): boolean {
  if (typeof url !== 'string') return false
  if (!url) return false
  if (isNativeAudioActive()) return false
  if (isUwpHost() && /^http:\/\//i.test(url)) return true
  return !isDirectUrl(url)
}

// Exported for tests only.
export const __testing = {
  reset() {
    for (const key of order.slice()) revoke(key)
    for (const key of Object.keys(cache)) delete cache[key]
    order.length = 0
    for (const key of Object.keys(pending)) delete pending[key]
  },
  cacheKeys() { return Object.keys(cache) },
  orderKeys() { return order.slice() },
  pendingCount() { return Object.keys(pending).length },
  maxCached: MAX_CACHED,
}
