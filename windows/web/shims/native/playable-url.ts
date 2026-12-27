// Resolve a local media path from the app (temp:/..., local:/..., pick:<hex>:/...)
// into a URL an HTMLAudioElement can play.
//
// Remote URLs (https:, blob:, data:, ms-appx*) are returned unchanged. Local
// files are read through the bridge (UWP) or the virtual FS (browser), wrapped
// in a Blob and exposed as an object URL. Results are cached per path so
// replaying a track does not re-read it; the cache keeps at most a few entries
// and revokes the oldest object URLs.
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
  mime: string
}

const cache: { [path: string]: CacheEntry } = {}
const order: string[] = []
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

function normalizeLocalPath(url: string): string {
  if (/^file:\/\//i.test(url)) {
    let path = url.replace(/^file:\/\//i, '')
    try { path = decodeURIComponent(path) } catch {}
    return path
  }
  return url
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

async function readLocalBytes(path: string): Promise<{ parts: Uint8Array[], size: number, mime: string }> {
  if (isUwpHost()) {
    const client = getBridgeClient()
    const info = await client.request<{ size?: number, mime?: string }>('files.stat', { path }, { timeoutMs: 15000 })
    const size = Number(info && info.size) || 0
    const mime = (info && info.mime) || mimeForPath(path)
    if (size <= 0) return { parts: [], size: 0, mime }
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
    return { parts, size: total, mime }
  }
  // Browser: virtual FS backed by the react-native-file-system shim.
  const base64 = await FileSystem.readFile(path, 'base64')
  const bytes = base64ToBytes(base64)
  return { parts: bytes.length ? [bytes] : [], size: bytes.length, mime: mimeForPath(path) }
}

/**
 * Resolve a track URL to something HTMLAudioElement can load. Remote URLs
 * resolve to themselves; local paths resolve to a cached blob: URL.
 */
export async function resolvePlayableUrl(url: string): Promise<string> {
  if (url == null) return ''
  const raw = String(url)
  if (!raw) return ''
  if (isDirectUrl(raw)) return raw
  const path = normalizeLocalPath(raw)
  const cached = cache[path]
  if (cached) {
    // Refresh LRU order.
    const index = order.indexOf(path)
    if (index >= 0) order.splice(index, 1)
    order.push(path)
    return cached.objectUrl
  }
  const { parts, size, mime } = await readLocalBytes(path)
  if (!size) throw new Error('Media file is empty or missing: ' + path)
  let objectUrl: string
  try {
    const blob = new Blob(parts as any, { type: mime })
    objectUrl = URL.createObjectURL(blob)
  } catch (err) {
    throw new Error('Unable to create a playable URL for ' + path + ': ' + String((err as Error)?.message ?? err))
  }
  cache[path] = { objectUrl, size, mime }
  order.push(path)
  while (order.length > MAX_CACHED) {
    const oldest = order[0]
    if (oldest === path) break
    revoke(oldest)
  }
  return objectUrl
}

/** True when a URL/path needs the local resolver before it can be played. */
export function needsPlayableResolution(url: unknown): boolean {
  if (typeof url !== 'string') return false
  if (!url) return false
  return !isDirectUrl(url)
}
