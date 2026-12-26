// Web/UWP replacement for react-native-local-media-metadata.
//
// The Android module reads and writes tags inside audio files with jaudiotagger.
// Here we implement the read path in JavaScript for the common containers
// (MP3 ID3v2.3/2.4, ID3v1, FLAC Vorbis comments + PICTURE, Ogg Vorbis comments)
// and sidecar lyrics. Tag writing is intentionally non-destructive: writeLyric
// updates the .lrc sidecar next to the file; writeMetadata/writePic leave the
// original audio untouched and resolve (documented limitation for downloaded
// files; the in-app metadata editor still updates its UI/state).
import { bridge } from '@web/bridge'
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from '@web/bridge/codec'
import { FileSystem, Dirs, joinPath } from './react-native-file-system'

export interface MusicMetadata {
  albumName: string
  singer: string
  name: string
}

export interface MusicMetadataFull extends MusicMetadata {
  type: 'mp3' | 'flac' | 'ogg' | 'wav'
  bitrate: string
  interval: number
  size: number
  ext: 'mp3' | 'flac' | 'ogg' | 'wav'
}

const extOf = (path: string): string => {
  const clean = path.split('?')[0]
  const i = clean.lastIndexOf('.')
  return i >= 0 ? clean.slice(i + 1).toLowerCase() : ''
}

const baseName = (path: string): string => {
  const clean = path.replace(/\/+$/, '')
  const i = clean.lastIndexOf('/')
  return i >= 0 ? clean.slice(i + 1) : clean
}

const readRange = async(path: string, offset: number, length: number): Promise<Uint8Array> => {
  if (bridge.available) {
    try {
      const res = await bridge.files.read({ path, offset, length, encoding: 'base64' })
      return base64ToBytes(res?.data || '')
    } catch {}
  }
  try {
    const all = base64ToBytes(await FileSystem.readFile(path, 'base64'))
    return all.subarray(offset, Math.min(all.length, offset + length))
  } catch {
    return new Uint8Array(0)
  }
}

const readWhole = async(path: string): Promise<Uint8Array> => {
  if (bridge.available) {
    try {
      const res = await bridge.files.read({ path, encoding: 'base64' })
      if (res?.data != null && !res.eof && res.bytesRead != null) {
        // Large file: read in chunks through readRange using stat size.
        const info = await bridge.files.stat({ path })
        const size = Number(info?.size ?? 0)
        if (size > 0) {
          const parts: Uint8Array[] = []
          let at = 0
          while (at < size) {
            const chunk = await readRange(path, at, Math.min(360000, size - at))
            if (!chunk.length) break
            parts.push(chunk)
            at += chunk.length
          }
          const out = new Uint8Array(at)
          let pos = 0
          for (const p of parts) { out.set(p, pos); pos += p.length }
          return out
        }
      }
      return base64ToBytes(res?.data || '')
    } catch {}
  }
  try {
    return base64ToBytes(await FileSystem.readFile(path, 'base64'))
  } catch {
    return new Uint8Array(0)
  }
}

// --- Text decoding helpers -------------------------------------------------
const decodeLatin1 = (bytes: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return s
}

const decodeUtf16 = (bytes: Uint8Array, bigEndian: boolean, offset = 0): string => {
  let s = ''
  let i = offset
  // Skip BOM when present.
  if (i + 1 < bytes.length) {
    if (bytes[i] === 0xFF && bytes[i + 1] === 0xFE) { bigEndian = false; i += 2 }
    else if (bytes[i] === 0xFE && bytes[i + 1] === 0xFF) { bigEndian = true; i += 2 }
  }
  for (; i + 1 < bytes.length; i += 2) {
    const code = bigEndian ? (bytes[i] << 8) | bytes[i + 1] : bytes[i] | (bytes[i + 1] << 8)
    s += String.fromCharCode(code)
  }
  return s
}

const decodeText = (bytes: Uint8Array, encoding: number): string => {
  switch (encoding) {
    case 0: return decodeLatin1(bytes)
    case 1: return decodeUtf16(bytes, false)
    case 2: return decodeUtf16(bytes, true)
    case 3: return utf8Decode(bytes)
    default: return utf8Decode(bytes)
  }
}

const trimNull = (text: string) => text.replace(/\u0000+$/g, '').trim()

const syncsafe = (b: Uint8Array, o: number) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f)

interface Picture { mime: string, data: Uint8Array }

interface ParsedTags {
  title?: string
  artist?: string
  album?: string
  picture?: Picture
}

const parseId3v2 = (bytes: Uint8Array): ParsedTags => {
  const tags: ParsedTags = {}
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return tags
  const version = bytes[3]
  const flags = bytes[5]
  const tagSize = syncsafe(bytes, 6)
  let pos = 10
  if (flags & 0x40) {
    // Extended header: size is 4 bytes (v2.3) or syncsafe (v2.4).
    const extSize = version >= 4 ? syncsafe(bytes, pos) : ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3])
    pos += version >= 4 ? extSize : extSize + 4
  }
  const end = Math.min(bytes.length, 10 + tagSize)
  const readText = (data: Uint8Array) => trimNull(decodeText(data.subarray(1), data[0]))
  while (pos + 10 <= end) {
    const id = decodeLatin1(bytes.subarray(pos, pos + 4))
    if (!/^[A-Z0-9]{4}$/.test(id)) break
    let size: number
    if (version >= 4) size = syncsafe(bytes, pos + 4)
    else size = ((bytes[pos + 4] << 24) | (bytes[pos + 5] << 16) | (bytes[pos + 6] << 8) | bytes[pos + 7]) >>> 0
    if (size <= 0 || pos + 10 + size > end) break
    const body = bytes.subarray(pos + 10, pos + 10 + size)
    if (id === 'TIT2') tags.title = readText(body)
    else if (id === 'TPE1') tags.artist = readText(body)
    else if (id === 'TALB') tags.album = readText(body)
    else if (id === 'APIC' && !tags.picture) {
      try {
        let p = 1
        let mimeEnd = p
        while (mimeEnd < body.length && body[mimeEnd] !== 0) mimeEnd++
        const mime = decodeLatin1(body.subarray(p, mimeEnd))
        p = mimeEnd + 1
        p++ // picture type
        const enc = body[0]
        if (enc === 1 || enc === 2) {
          while (p + 1 < body.length && !(body[p] === 0 && body[p + 1] === 0)) p += 2
          p += 2
        } else {
          while (p < body.length && body[p] !== 0) p++
          p++
        }
        if (p < body.length) tags.picture = { mime: mime || 'image/jpeg', data: body.subarray(p) }
      } catch {}
    }
    pos += 10 + size
  }
  return tags
}

const parseId3v1 = (tail: Uint8Array): ParsedTags => {
  if (tail.length < 128) return {}
  const o = tail.length - 128
  if (tail[o] !== 0x54 || tail[o + 1] !== 0x41 || tail[o + 2] !== 0x47) return {}
  const field = (start: number, len: number) => trimNull(decodeLatin1(tail.subarray(o + start, o + start + len)))
  return { title: field(3, 30), artist: field(33, 30), album: field(63, 30) }
}

const parseFlac = (bytes: Uint8Array): ParsedTags => {
  const tags: ParsedTags = {}
  if (bytes.length < 8 || bytes[0] !== 0x66 || bytes[1] !== 0x4c || bytes[2] !== 0x61 || bytes[3] !== 0x43) return tags
  let pos = 4
  let last = false
  while (!last && pos + 4 <= bytes.length) {
    const header = bytes[pos]
    last = !!(header & 0x80)
    const type = header & 0x7f
    const length = ((bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0
    const start = pos + 4
    const end = start + length
    if (end > bytes.length) break
    if (type === 4) {
      // Vorbis comment (little-endian lengths)
      let p = start
      const vendorLen = bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)
      p += 4 + vendorLen
      if (p + 4 <= end) {
        const count = (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0
        p += 4
        for (let i = 0; i < count && p + 4 <= end; i++) {
          const len = (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0
          p += 4
          if (p + len > end) break
          const entry = utf8Decode(bytes.subarray(p, p + len))
          p += len
          const eq = entry.indexOf('=')
          if (eq < 0) continue
          const key = entry.slice(0, eq).toUpperCase()
          const value = entry.slice(eq + 1)
          if (key === 'TITLE' && !tags.title) tags.title = value
          else if (key === 'ARTIST' && !tags.artist) tags.artist = value
          else if (key === 'ALBUM' && !tags.album) tags.album = value
        }
      }
    } else if (type === 6 && !tags.picture) {
      let p = start
      const mimeLen = ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0
      p += 4
      const mime = decodeLatin1(bytes.subarray(p, p + mimeLen))
      p += mimeLen
      const descLen = ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0
      p += 4 + descLen + 16
      const dataLen = ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0
      p += 4
      if (p + dataLen <= end) tags.picture = { mime: mime || 'image/jpeg', data: bytes.subarray(p, p + dataLen) }
    }
    pos = end
  }
  return tags
}

const parseOgg = (bytes: Uint8Array): ParsedTags => {
  const tags: ParsedTags = {}
  // Vorbis identification header starts at byte 28 in the first Ogg page; the
  // comment header is usually in the second page. Scan pages for the
  // "\x03vorbis" packet and read its comment fields.
  const needle = [0x03, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]
  let at = -1
  for (let i = 0; i < Math.min(bytes.length - 7, 65536); i++) {
    let ok = true
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) { ok = false; break }
    if (ok) { at = i + needle.length; break }
  }
  if (at < 0) return tags
  let p = at
  const vendorLen = (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0
  p += 4 + vendorLen
  if (p + 4 > bytes.length) return tags
  const count = (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0
  p += 4
  for (let i = 0; i < count && p + 4 <= bytes.length; i++) {
    const len = (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0
    p += 4
    if (p + len > bytes.length) break
    const entry = utf8Decode(bytes.subarray(p, p + len))
    p += len
    const eq = entry.indexOf('=')
    if (eq < 0) continue
    const key = entry.slice(0, eq).toUpperCase()
    const value = entry.slice(eq + 1)
    if (key === 'TITLE' && !tags.title) tags.title = value
    else if (key === 'ARTIST' && !tags.artist) tags.artist = value
    else if (key === 'ALBUM' && !tags.album) tags.album = value
  }
  return tags
}

const readTags = async(path: string): Promise<ParsedTags> => {
  const ext = extOf(path)
  let tags: ParsedTags = {}
  try {
    if (ext === 'flac') {
      tags = parseFlac(await readRange(path, 0, 4 * 1024 * 1024))
    } else if (ext === 'ogg') {
      tags = parseOgg(await readRange(path, 0, 512 * 1024))
    } else if (ext === 'mp3' || ext === 'wav' || ext === 'ape' || ext === 'm4a' || ext === 'aac') {
      const head = await readRange(path, 0, 10)
      if (head.length >= 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
        const tagSize = syncsafe(head, 6)
        tags = parseId3v2(await readRange(path, 0, Math.min(10 + tagSize, 8 * 1024 * 1024)))
      }
      if (!tags.title || !tags.artist) {
        try {
          const info = await FileSystem.stat(path)
          const tail = await readRange(path, Math.max(0, info.size - 128), 128)
          const v1 = parseId3v1(tail)
          tags = { ...v1, ...tags, title: tags.title || v1.title, artist: tags.artist || v1.artist, album: tags.album || v1.album }
        } catch {}
      }
    }
  } catch {}
  return tags
}

const normalizeType = (ext: string): MusicMetadataFull['type'] => {
  if (ext === 'flac') return 'flac'
  if (ext === 'ogg') return 'ogg'
  if (ext === 'wav') return 'wav'
  return 'mp3'
}

export const readMetadata = async(filePath: string): Promise<MusicMetadataFull | null> => {
  try {
    const info = await FileSystem.stat(filePath)
    const ext = extOf(filePath)
    const tags = await readTags(filePath)
    const fallback = baseName(filePath).replace(/\.[^.]+$/, '')
    return {
      type: normalizeType(ext),
      bitrate: '',
      interval: 0,
      size: info.size,
      ext: normalizeType(ext) === 'mp3' ? 'mp3' : normalizeType(ext),
      albumName: tags.album || '',
      singer: tags.artist || '',
      name: tags.title || fallback,
    }
  } catch {
    return null
  }
}

export const writeMetadata = async(_filePath: string, _metadata: MusicMetadata, _isOverwrite = false): Promise<void> => {
  // Non-destructive: audio files are never rewritten by the web/UWP port.
}

export const readPic = async(filePath: string, picDir: string): Promise<string> => {
  try {
    const tags = await readTags(filePath)
    if (!tags.picture?.data?.length) return ''
    // Return a data URL: both SongRowArtwork (used directly as Image url) and
    // the local-music list (stores it as `pic`) can render it in the browser
    // and in the UWP WebView, where `temp:/...` paths are not loadable URLs.
    const mime = tags.picture.mime.toLowerCase() || 'image/jpeg'
    return `data:${mime};base64,${bytesToBase64(tags.picture.data)}`
  } catch {
    return ''
  }
}

export const writePic = async(_filePath: string, _picPath: string): Promise<void> => {
  // Non-destructive; see module header.
}

export const readLyric = async(filePath: string, isReadLrcFile = true): Promise<string> => {
  if (!isReadLrcFile) return ''
  try {
    const lrcPath = filePath.replace(/\.[^./]+$/, '.lrc')
    return await FileSystem.readFile(lrcPath, 'utf8')
  } catch {
    return ''
  }
}

export const writeLyric = async(filePath: string, lyric: string): Promise<void> => {
  try {
    const lrcPath = filePath.replace(/\.[^./]+$/, '.lrc')
    if (lyric) await FileSystem.writeFile(lrcPath, lyric, 'utf8')
  } catch {}
}

export default { readMetadata, writeMetadata, readPic, writePic, readLyric, writeLyric }
