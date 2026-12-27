// Web/UWP replacement for react-native-local-media-metadata.
//
// The Android module reads and writes tags inside audio files with jaudiotagger.
// Here we implement the read path in JavaScript for the common containers
// (MP3 ID3v2.3/2.4, ID3v1, FLAC Vorbis comments + PICTURE, Ogg Vorbis comments)
// and sidecar lyrics. writeMetadata/writePic/writeLyric now really rewrite
// MP3 (ID3v2.3) and FLAC (Vorbis comments + PICTURE) files for download
// embedding and the metadata editor; other containers keep the previous
// non-destructive behaviour (lyrics as an .lrc sidecar).
import { bridge } from '@web/bridge'
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from '@web/bridge/codec'
import { FileSystem, Dirs, joinPath } from './react-native-file-system'
import { canWriteEmbeddedTags, patchAudioTags, readEmbeddedLyric } from './audio-tag-writer'

export interface MusicMetadata {
  albumName: string
  singer: string
  name: string
}

export interface MusicMetadataFull extends MusicMetadata {
  type: 'mp3' | 'flac' | 'ogg' | 'wav' | 'm4a' | 'aac' | 'ape'
  bitrate: string
  interval: number
  size: number
  ext: string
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
  if (ext === 'm4a') return 'm4a'
  if (ext === 'aac') return 'aac'
  if (ext === 'ape') return 'ape'
  return 'mp3'
}

// --- Duration readers -------------------------------------------------------
// Pure-JS duration estimation for the common containers. Enough for list
// display/sorting and metadata editing; unknown/unsupported layouts return 0
// (the UI leaves the duration blank and the player backfills it after loading).
const be32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
const le32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
const indexOfAscii = (b: Uint8Array, text: string, from = 0, to = b.length) => {
  const pat = Array.from(text, c => c.charCodeAt(0))
  for (let i = from; i <= to - pat.length; i++) {
    let ok = true
    for (let j = 0; j < pat.length; j++) if (b[i + j] !== pat[j]) { ok = false; break }
    if (ok) return i
  }
  return -1
}

const readFlacDuration = async(path: string): Promise<number> => {
  const b = await readRange(path, 0, 64)
  if (b.length < 42 || indexOfAscii(b, 'fLaC', 0, 4) !== 0) return 0
  const si = 8
  const sampleRate = (b[si + 10] << 12) | (b[si + 11] << 4) | (b[si + 12] >> 4)
  const totalSamples = (b[si + 13] & 0x0f) * 4294967296 + be32(b, si + 14)
  return sampleRate > 0 && totalSamples > 0 ? totalSamples / sampleRate : 0
}

const readWavDuration = async(path: string): Promise<number> => {
  const b = await readRange(path, 0, 8192)
  if (b.length < 44 || indexOfAscii(b, 'RIFF', 0, 4) !== 0) return 0
  const fmt = indexOfAscii(b, 'fmt ', 12)
  if (fmt < 0 || fmt + 20 > b.length) return 0
  const byteRate = le32(b, fmt + 16)
  const data = indexOfAscii(b, 'data', fmt + 8)
  if (byteRate <= 0 || data < 0 || data + 8 > b.length) return 0
  const dataSize = le32(b, data + 4)
  return dataSize / byteRate
}

const readOggDuration = async(path: string, size: number): Promise<number> => {
  const head = await readRange(path, 0, 4096)
  const vorbis = indexOfAscii(head, 'vorbis', 0, head.length)
  if (vorbis < 0) return 0
  const sampleRate = le32(head, vorbis + 11)
  if (sampleRate <= 0) return 0
  const tailLen = Math.min(size, 65536)
  const tail = await readRange(path, size - tailLen, tailLen)
  let last = -1
  for (let i = tail.length - 4; i >= 0; i--) {
    if (tail[i] === 0x4f && tail[i + 1] === 0x67 && tail[i + 2] === 0x67 && tail[i + 3] === 0x53) { last = i; break }
  }
  if (last < 0 || last + 14 > tail.length) return 0
  const lo = le32(tail, last + 6)
  const hi = le32(tail, last + 10)
  if (lo === 0xffffffff && hi === 0xffffffff) return 0
  const granule = hi * 4294967296 + lo
  return granule > 0 ? granule / sampleRate : 0
}

const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
const MP3_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
const MP3_RATES_V1 = [44100, 48000, 32000]

const readMp3Duration = async(path: string, size: number): Promise<number> => {
  let head = await readRange(path, 0, Math.min(size, 131072))
  let id3Size = 0
  if (head.length >= 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
    id3Size = 10 + syncsafe(head, 6)
    if (id3Size + 16 > head.length) head = await readRange(path, id3Size, Math.min(size - id3Size, 65536))
    else head = head.subarray(id3Size)
  }
  for (let pos = 0; pos + 4 < head.length; pos++) {
    if (head[pos] !== 0xff || (head[pos + 1] & 0xe0) !== 0xe0) continue
    const b1 = head[pos + 1]
    const b2 = head[pos + 2]
    const ver = (b1 >> 3) & 3 // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    const layer = (b1 >> 1) & 3 // 1 = Layer III
    if (ver === 1 || layer !== 1) continue
    const brIdx = (b2 >> 4) & 0x0f
    const srIdx = (b2 >> 2) & 3
    const padding = (b2 >> 1) & 1
    if (brIdx === 0 || brIdx === 15 || srIdx === 3) continue
    const bitrate = (ver === 3 ? MP3_BITRATES_V1_L3 : MP3_BITRATES_V2_L3)[brIdx]
    let sampleRate = MP3_RATES_V1[srIdx]
    if (ver === 2) sampleRate /= 2
    else if (ver === 0) sampleRate /= 4
    if (!bitrate || !sampleRate) continue
    const mono = ((head[pos + 3] >> 6) & 3) === 3
    const sideInfo = ver === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17)
    const xing = pos + 4 + sideInfo
    if (xing + 12 <= head.length) {
      const tag = String.fromCharCode(head[xing], head[xing + 1], head[xing + 2], head[xing + 3])
      if (tag === 'Xing' || tag === 'Info') {
        const flags = be32(head, xing + 4)
        if (flags & 1) {
          const frames = be32(head, xing + 8)
          const samplesPerFrame = ver === 3 ? 1152 : 576
          if (frames > 0) return frames * samplesPerFrame / sampleRate
        }
      }
    }
    // CBR estimate: total bytes minus ID3v2/ID3v1, divided by frame bitrate.
    const audioBytes = Math.max(0, size - id3Size - 128)
    return audioBytes * 8 / (bitrate * 1000)
  }
  return 0
}

const readDuration = async(path: string, ext: string, size: number): Promise<number> => {
  try {
    if (ext === 'flac') return await readFlacDuration(path)
    if (ext === 'wav') return await readWavDuration(path)
    if (ext === 'ogg' || ext === 'opus') return await readOggDuration(path, size)
    if (ext === 'mp3') return await readMp3Duration(path, size)
  } catch {}
  return 0
}

export const readMetadata = async(filePath: string): Promise<MusicMetadataFull | null> => {
  try {
    const info = await FileSystem.stat(filePath)
    const ext = extOf(filePath)
    const tags = await readTags(filePath)
    const interval = await readDuration(filePath, ext, info.size)
    const fallback = baseName(filePath).replace(/\.[^.]+$/, '')
    return {
      type: normalizeType(ext),
      bitrate: '',
      interval,
      size: info.size,
      ext: ext || normalizeType(ext),
      albumName: tags.album || '',
      singer: tags.artist || '',
      name: tags.title || fallback,
    }
  } catch {
    return null
  }
}

const writeWhole = async(path: string, bytes: Uint8Array): Promise<void> => {
  if (bridge.available) {
    const CHUNK = 360000
    if (!bytes.length) {
      await bridge.files.write({ path, data: '', encoding: 'base64', offset: 0 })
      return
    }
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      await bridge.files.write({
        path,
        data: bytesToBase64(bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK))),
        encoding: 'base64',
        offset,
        append: false,
      })
    }
    return
  }
  await FileSystem.writeFile(path, bytesToBase64(bytes), 'base64')
}

const patchEmbedded = async(filePath: string, patch: Parameters<typeof patchAudioTags>[2]): Promise<boolean> => {
  const ext = extOf(filePath)
  if (!canWriteEmbeddedTags(ext)) return false
  const bytes = await readWhole(filePath)
  if (!bytes.length) return false
  const out = patchAudioTags(bytes, ext, patch)
  if (!out) return false
  await writeWhole(filePath, out)
  return true
}

export const writeMetadata = async(filePath: string, metadata: MusicMetadata, _isOverwrite = false): Promise<void> => {
  await patchEmbedded(filePath, {
    title: metadata.name || '',
    artist: metadata.singer || '',
    album: metadata.albumName || '',
  })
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

export const writePic = async(filePath: string, picPath: string): Promise<void> => {
  if (!picPath || !canWriteEmbeddedTags(extOf(filePath))) return
  const data = await readWhole(picPath)
  if (!data.length) return
  const picExt = extOf(picPath)
  const mime = picExt === 'png' ? 'image/png' : picExt === 'webp' ? 'image/webp' : 'image/jpeg'
  await patchEmbedded(filePath, { picture: { mime, data } })
}

export const readLyric = async(filePath: string, isReadLrcFile = true): Promise<string> => {
  try {
    const ext = extOf(filePath)
    if (canWriteEmbeddedTags(ext)) {
      const embedded = readEmbeddedLyric(await readWhole(filePath), ext)
      if (embedded) return embedded
    }
  } catch {}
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
    const ext = extOf(filePath)
    if (canWriteEmbeddedTags(ext)) {
      await patchEmbedded(filePath, { lyric: lyric || null })
      return
    }
    const lrcPath = filePath.replace(/\.[^./]+$/, '.lrc')
    if (lyric) await FileSystem.writeFile(lrcPath, lyric, 'utf8')
  } catch {}
}

export default { readMetadata, writeMetadata, readPic, writePic, readLyric, writeLyric }
