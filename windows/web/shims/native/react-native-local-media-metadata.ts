// Web/UWP replacement for react-native-local-media-metadata.
//
// The Android module reads and writes tags inside audio files with jaudiotagger.
// Here we implement the read path in JavaScript for the common containers
// (MP3 ID3v2.3/2.4 + ID3v1, FLAC Vorbis comments + PICTURE, Ogg Vorbis/Opus
// comments incl. METADATA_BLOCK_PICTURE cover, WAV ID3 chunk / LIST INFO,
// MP4/M4A iTunes ilst incl. covr, APEv2) and sidecar lyrics.
// writeMetadata/writePic/writeLyric really rewrite the file for MP3 (ID3v2.3),
// FLAC (Vorbis comments + PICTURE), Ogg Vorbis/Opus (comment header),
// WAV (ID3 chunk + LIST INFO), M4A/MP4-wrapped AAC (iTunes ilst) and APE
// (APEv2); see ./audio-tag-writer.ts for the exact container limits. Raw ADTS
// AAC and unknown containers keep the previous non-destructive behaviour
// (lyrics as an .lrc sidecar).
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

// ID3v1 fields and ID3v2 "ISO-8859-1" text (encoding 0) are used by many
// Chinese taggers to store GBK bytes. Common GBK text has runs of high bytes
// of even length (two bytes per hanzi); Latin-1 accented names such as
// "Björk" or "Mötley Crüe" have single high bytes surrounded by ASCII and stay
// Latin-1. When a run looks like GBK we decode through the native `text.decode`
// bridge (GBK code page 936) and fall back to TextDecoder('gbk') / Latin-1.
const shouldDecodeAsGbk = (bytes: Uint8Array): boolean => {
  let i = 0
  let runs = 0
  while (i < bytes.length) {
    if (bytes[i] < 0x80) { i++; continue }
    let j = i
    while (j < bytes.length && bytes[j] >= 0x80) {
      if (bytes[j] === 0xff) return false
      j++
    }
    const run = j - i
    if (run < 2 || (run & 1) !== 0) return false
    runs++
    i = j
  }
  return runs > 0
}

const decodeGbk = async(bytes: Uint8Array): Promise<string | null> => {
  if (bridge.available) {
    try {
      const res = await bridge.request<{ text?: string }>('text.decode', { data: bytesToBase64(bytes), encoding: 'gbk' })
      if (res && typeof res.text === 'string' && res.text.indexOf('\uFFFD') < 0) return res.text
    } catch {}
  }
  try {
    const td = new TextDecoder('gbk')
    const text = td.decode(bytes)
    if (text.indexOf('\uFFFD') < 0) return text
  } catch {}
  return null
}

const decodeLegacyText = async(bytes: Uint8Array): Promise<string> => {
  if (shouldDecodeAsGbk(bytes)) {
    const text = await decodeGbk(bytes)
    if (text != null) return text
  }
  return decodeLatin1(bytes)
}

const decodeId3Text = async(bytes: Uint8Array, encoding: number): Promise<string> => {
  switch (encoding) {
    case 0: return await decodeLegacyText(bytes)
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

// --- byte helpers -----------------------------------------------------------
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
const joinBytes = (parts: Uint8Array[]): Uint8Array => {
  let total = 0
  for (const p of parts) total += p.length
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const textFromBytes = (bytes: Uint8Array): string => {
  let end = bytes.length
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 0x20)) end--
  return decodeLatin1(bytes.subarray(0, end))
}

// --- ID3v2 / ID3v1 ----------------------------------------------------------
const parseId3v2 = async(bytes: Uint8Array): Promise<ParsedTags> => {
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
  const readText = async(data: Uint8Array) => trimNull(await decodeId3Text(data.subarray(1), data[0]))
  while (pos + 10 <= end) {
    const id = decodeLatin1(bytes.subarray(pos, pos + 4))
    if (!/^[A-Z0-9]{4}$/.test(id)) break
    let size: number
    if (version >= 4) size = syncsafe(bytes, pos + 4)
    else size = ((bytes[pos + 4] << 24) | (bytes[pos + 5] << 16) | (bytes[pos + 6] << 8) | bytes[pos + 7]) >>> 0
    if (size <= 0 || pos + 10 + size > end) break
    const body = bytes.subarray(pos + 10, pos + 10 + size)
    if (id === 'TIT2') tags.title = await readText(body)
    else if (id === 'TPE1') tags.artist = await readText(body)
    else if (id === 'TALB') tags.album = await readText(body)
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

const parseId3v1 = async(tail: Uint8Array): Promise<ParsedTags> => {
  if (tail.length < 128) return {}
  const o = tail.length - 128
  if (tail[o] !== 0x54 || tail[o + 1] !== 0x41 || tail[o + 2] !== 0x47) return {}
  const field = async(start: number, len: number): Promise<string> => {
    const raw = tail.subarray(o + start, o + start + len)
    let end = raw.length
    for (let i = 0; i < raw.length; i++) if (raw[i] === 0) { end = i; break }
    return (await decodeLegacyText(raw.subarray(0, end))).trim()
  }
  return { title: await field(3, 30), artist: await field(33, 30), album: await field(63, 30) }
}

// --- FLAC -------------------------------------------------------------------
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
      const vendorLen = le32(bytes, p)
      p += 4 + vendorLen
      if (p + 4 <= end) {
        const count = le32(bytes, p)
        p += 4
        for (let i = 0; i < count && p + 4 <= end; i++) {
          const len = le32(bytes, p)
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
      // PICTURE block: type(4), mimeLen(4), mime, descLen(4), desc, width/height/depth/colors(16), dataLen(4), data.
      let p = start + 4
      const mimeLen = be32(bytes, p)
      p += 4
      const mime = decodeLatin1(bytes.subarray(p, p + mimeLen))
      p += mimeLen
      const descLen = be32(bytes, p)
      p += 4 + descLen + 16
      const dataLen = be32(bytes, p)
      p += 4
      if (p + dataLen <= end) tags.picture = { mime: mime || 'image/jpeg', data: bytes.subarray(p, p + dataLen) }
    }
    pos = end
  }
  return tags
}

// --- Ogg (Vorbis + Opus comments, METADATA_BLOCK_PICTURE cover) -------------
const parseFlacPictureBlock = (b: Uint8Array): { type: number, mime: string, data: Uint8Array } | null => {
  if (b.length < 32) return null
  let p = 0
  const type = be32(b, p); p += 4
  const mimeLen = be32(b, p); p += 4
  if (p + mimeLen > b.length) return null
  const mime = decodeLatin1(b.subarray(p, p + mimeLen)); p += mimeLen
  if (p + 4 > b.length) return null
  const descLen = be32(b, p); p += 4 + descLen
  if (p + 20 > b.length) return null
  p += 16 // width / height / depth / colors
  const dataLen = be32(b, p); p += 4
  if (p + dataLen > b.length) return null
  return { type, mime: mime || 'image/jpeg', data: b.subarray(p, p + dataLen) }
}

interface OggParsed { tags: ParsedTags, complete: boolean }

// Walk Ogg pages and reassemble the first two logical packets: the
// identification header and the comment header (Vorbis `\x03vorbis`, Opus
// `OpusTags`). The comment packet may span pages and carry a large
// METADATA_BLOCK_PICTURE cover, so callers may retry with a bigger range when
// `complete` is false.
const parseOgg = (bytes: Uint8Array): OggParsed => {
  const tags: ParsedTags = {}
  if (bytes.length < 27) return { tags, complete: false }
  const magicOk = (p: number) => bytes[p] === 0x4f && bytes[p + 1] === 0x67 && bytes[p + 2] === 0x67 && bytes[p + 3] === 0x53
  if (!magicOk(0)) return { tags, complete: true }
  let pos = 0
  let serial = -1
  const packets: Uint8Array[] = []
  let current: Uint8Array[] = []
  let complete = false
  while (pos + 27 <= bytes.length) {
    if (!magicOk(pos) || bytes[pos + 4] !== 0) return { tags, complete: true }
    const pageSerial = le32(bytes, pos + 14)
    if (serial < 0) serial = pageSerial
    else if (pageSerial !== serial) return { tags, complete: true } // multiplexed/chained: unsupported
    const nseg = bytes[pos + 26]
    if (pos + 27 + nseg > bytes.length) return { tags, complete: false }
    let payloadLen = 0
    for (let i = 0; i < nseg; i++) payloadLen += bytes[pos + 27 + i]
    const payloadStart = pos + 27 + nseg
    if (payloadStart + payloadLen > bytes.length) return { tags, complete: false }
    let off = payloadStart
    for (let i = 0; i < nseg; i++) {
      const seg = bytes[pos + 27 + i]
      if (seg > 0) current.push(bytes.subarray(off, off + seg))
      off += seg
      if (seg < 255) {
        packets.push(joinBytes(current))
        current = []
        if (packets.length === 2) { complete = true; break }
      }
    }
    if (complete) break
    pos = payloadStart + payloadLen
  }
  if (!complete || packets.length < 2) return { tags, complete: false }
  const p0 = packets[0]
  let prefixLen = 0
  if (p0.length >= 7 && p0[0] === 1 && decodeLatin1(p0.subarray(1, 7)) === 'vorbis') prefixLen = 7
  else if (p0.length >= 8 && decodeLatin1(p0.subarray(0, 8)) === 'OpusHead') prefixLen = 8
  else return { tags, complete: true }
  const p1 = packets[1]
  if (prefixLen === 7 && !(p1.length >= 7 && p1[0] === 3 && decodeLatin1(p1.subarray(1, 7)) === 'vorbis')) return { tags, complete: true }
  if (prefixLen === 8 && !(p1.length >= 8 && decodeLatin1(p1.subarray(0, 8)) === 'OpusTags')) return { tags, complete: true }
  let p = prefixLen
  if (p + 4 > p1.length) return { tags, complete: true }
  const vendorLen = le32(p1, p); p += 4 + vendorLen
  if (p + 4 > p1.length) return { tags, complete: true }
  const count = le32(p1, p); p += 4
  for (let i = 0; i < count && p + 4 <= p1.length; i++) {
    const len = le32(p1, p); p += 4
    if (p + len > p1.length) break
    const entry = utf8Decode(p1.subarray(p, p + len)); p += len
    const eq = entry.indexOf('=')
    if (eq < 0) continue
    const key = entry.slice(0, eq).toUpperCase()
    const value = entry.slice(eq + 1)
    if (key === 'TITLE' && !tags.title) tags.title = value
    else if (key === 'ARTIST' && !tags.artist) tags.artist = value
    else if (key === 'ALBUM' && !tags.album) tags.album = value
    else if (key === 'METADATA_BLOCK_PICTURE') {
      try {
        const pic = parseFlacPictureBlock(base64ToBytes(value))
        if (pic && pic.data.length && (!tags.picture || pic.type === 3)) tags.picture = { mime: pic.mime, data: pic.data }
      } catch {}
    }
  }
  return { tags, complete: true }
}

const readOggTags = async(path: string): Promise<ParsedTags> => {
  let len = 256 * 1024
  const maxLen = 8 * 1024 * 1024
  let tags: ParsedTags = {}
  for (let attempt = 0; attempt < 4; attempt++) {
    const parsed = parseOgg(await readRange(path, 0, len))
    tags = parsed.tags
    if (parsed.complete || len >= maxLen) break
    len = Math.min(len * 4, maxLen)
  }
  return tags
}

// --- WAV (RIFF): `id3 ` chunk preferred, LIST INFO fallback -----------------
const parseInfoList = (data: Uint8Array): ParsedTags => {
  const tags: ParsedTags = {}
  if (data.length < 4 || decodeLatin1(data.subarray(0, 4)) !== 'INFO') return tags
  const decodeInfo = (raw: Uint8Array): string => {
    let end = raw.length
    while (end > 0 && raw[end - 1] === 0) end--
    const bytes = raw.subarray(0, end)
    const utf = utf8Decode(bytes)
    return (utf.indexOf('\uFFFD') >= 0 ? decodeLatin1(bytes) : utf).trim()
  }
  let pos = 4
  while (pos + 8 <= data.length) {
    const id = decodeLatin1(data.subarray(pos, pos + 4))
    const size = le32(data, pos + 4)
    const start = pos + 8
    const end = Math.min(data.length, start + size)
    const value = decodeInfo(data.subarray(start, end))
    if (id === 'INAM' && !tags.title) tags.title = value
    else if (id === 'IART' && !tags.artist) tags.artist = value
    else if (id === 'IPRD' && !tags.album) tags.album = value
    pos = start + size + (size & 1)
    if (end >= data.length) break
  }
  return tags
}

const readWavTags = async(path: string): Promise<ParsedTags> => {
  let size = 0
  try { size = (await FileSystem.stat(path)).size } catch {}
  if (!(size > 12)) return {}
  const head = await readRange(path, 0, 12)
  if (head.length < 12 || decodeLatin1(head.subarray(0, 4)) !== 'RIFF' || decodeLatin1(head.subarray(8, 12)) !== 'WAVE') return {}
  let info: ParsedTags = {}
  let id3: ParsedTags = {}
  let pos = 12
  for (let guard = 0; guard < 128 && pos + 8 <= size; guard++) {
    const ch = await readRange(path, pos, 8)
    if (ch.length < 8) break
    const id = decodeLatin1(ch.subarray(0, 4))
    const len = le32(ch, 4)
    const dataStart = pos + 8
    if (id === 'id3 ' || id === 'ID3 ') {
      id3 = await parseId3v2(await readRange(path, dataStart, Math.min(len, 8 * 1024 * 1024)))
    } else if (id === 'LIST') {
      const list = await readRange(path, dataStart, Math.min(len, 1024 * 1024))
      if (list.length >= 4 && decodeLatin1(list.subarray(0, 4)) === 'INFO') info = parseInfoList(list)
    }
    pos = dataStart + len + (len & 1)
    if (len === 0 && id === 'data') break
  }
  return { ...info, ...id3, title: id3.title || info.title, artist: id3.artist || info.artist, album: id3.album || info.album, picture: id3.picture || info.picture }
}

// --- MP4 / M4A (iTunes ilst) -------------------------------------------------
interface Mp4Box { type: string, start: number, headerSize: number, size: number, dataStart: number, dataEnd: number }

const parseMp4Boxes = (bytes: Uint8Array, start: number, end: number): Mp4Box[] => {
  const boxes: Mp4Box[] = []
  let pos = start
  while (pos + 8 <= end) {
    let size = be32(bytes, pos)
    const type = decodeLatin1(bytes.subarray(pos + 4, pos + 8))
    let headerSize = 8
    if (size === 1) {
      if (pos + 16 > end) break
      size = be32(bytes, pos + 8) * 4294967296 + be32(bytes, pos + 12)
      headerSize = 16
    } else if (size === 0) {
      size = end - pos
    }
    if (size < headerSize || pos + size > end) break
    boxes.push({ type, start: pos, headerSize, size, dataStart: pos + headerSize, dataEnd: pos + size })
    pos += size
  }
  return boxes
}

const parseMp4IlstItems = (buf: Uint8Array, ilst: Mp4Box): ParsedTags => {
  const tags: ParsedTags = {}
  for (const item of parseMp4Boxes(buf, ilst.dataStart, ilst.dataEnd)) {
    const atoms = parseMp4Boxes(buf, item.dataStart, item.dataEnd)
    for (const d of atoms) {
      if (d.type !== 'data' || d.dataStart + 8 > d.dataEnd) continue
      const kind = be32(buf, d.dataStart)
      const payload = buf.subarray(d.dataStart + 8, d.dataEnd)
      if (item.type === '\u00a9nam' || item.type === '\u00a9ART' || item.type === '\u00a9alb') {
        const text = trimNull(kind === 2 ? decodeUtf16(payload, true) : utf8Decode(payload))
        if (item.type === '\u00a9nam' && !tags.title) tags.title = text
        else if (item.type === '\u00a9ART' && !tags.artist) tags.artist = text
        else if (item.type === '\u00a9alb' && !tags.album) tags.album = text
        break
      }
      if (item.type === 'covr' && !tags.picture) {
        let mime = kind === 14 ? 'image/png' : kind === 13 ? 'image/jpeg' : ''
        if (!mime) {
          if (payload.length >= 8 && payload[0] === 0x89 && payload[1] === 0x50 && payload[2] === 0x4e && payload[3] === 0x47) mime = 'image/png'
          else if (payload.length >= 12 && decodeLatin1(payload.subarray(0, 4)) === 'RIFF' && decodeLatin1(payload.subarray(8, 12)) === 'WEBP') mime = 'image/webp'
          else if (payload.length >= 3 && payload[0] === 0xff && payload[1] === 0xd8) mime = 'image/jpeg'
          else mime = 'image/jpeg'
        }
        tags.picture = { mime, data: payload }
        break
      }
    }
  }
  return tags
}

const parseMp4Meta = (buf: Uint8Array, meta: Mp4Box): ParsedTags => {
  // `meta` is a FullBox: 4 bytes version/flags, then hdlr/ilst/...
  for (const b of parseMp4Boxes(buf, meta.dataStart + 4, meta.dataEnd)) {
    if (b.type === 'ilst') return parseMp4IlstItems(buf, b)
  }
  return {}
}

const parseMp4Moov = (moovData: Uint8Array): ParsedTags => {
  let tags: ParsedTags = {}
  for (const b of parseMp4Boxes(moovData, 0, moovData.length)) {
    if (b.type === 'udta') {
      for (const u of parseMp4Boxes(moovData, b.dataStart, b.dataEnd)) {
        if (u.type === 'meta') tags = { ...parseMp4Meta(moovData, u), ...tags }
      }
    } else if (b.type === 'meta') {
      tags = { ...parseMp4Meta(moovData, b), ...tags }
    }
  }
  return tags
}

const readMp4Tags = async(path: string): Promise<ParsedTags> => {
  let size = 0
  try { size = (await FileSystem.stat(path)).size } catch {}
  let pos = 0
  for (let guard = 0; guard < 64 && pos + 8 <= size; guard++) {
    const head = await readRange(path, pos, 16)
    if (head.length < 8) break
    let boxSize = be32(head, 0)
    const type = decodeLatin1(head.subarray(4, 8))
    let headerSize = 8
    if (boxSize === 1) {
      if (head.length < 16) break
      boxSize = be32(head, 8) * 4294967296 + be32(head, 12)
      headerSize = 16
    } else if (boxSize === 0) {
      boxSize = size - pos
    }
    if (boxSize < headerSize) break
    if (type === 'moov') {
      const moov = await readRange(path, pos + headerSize, Math.min(boxSize - headerSize, 64 * 1024 * 1024))
      return parseMp4Moov(moov)
    }
    pos += boxSize
  }
  return {}
}

// --- APEv2 (.ape; fallback on other containers) ------------------------------
const parseApeTagBytes = (tag: Uint8Array, hasHeader: boolean): ParsedTags => {
  const tags: ParsedTags = {}
  if (tag.length < 32) return tags
  const footer = tag.length - 32
  if (decodeLatin1(tag.subarray(footer, footer + 8)) !== 'APETAGEX') return tags
  const count = le32(tag, footer + 16)
  let pos = hasHeader ? 32 : 0
  for (let i = 0; i < count && pos + 8 <= footer; i++) {
    const size = le32(tag, pos)
    pos += 8 // value size + item flags
    let keyEnd = pos
    while (keyEnd < footer && tag[keyEnd] !== 0) keyEnd++
    if (keyEnd >= footer) break
    const key = decodeLatin1(tag.subarray(pos, keyEnd)).toLowerCase()
    pos = keyEnd + 1
    if (pos + size > footer) break
    const value = tag.subarray(pos, pos + size)
    pos += size
    if (key === 'title' && !tags.title) tags.title = utf8Decode(value).replace(/\u0000+$/g, '').trim()
    else if (key === 'artist' && !tags.artist) tags.artist = utf8Decode(value).replace(/\u0000+$/g, '').trim()
    else if (key === 'album' && !tags.album) tags.album = utf8Decode(value).replace(/\u0000+$/g, '').trim()
    else if (key === 'cover art (front)' && !tags.picture) {
      let nul = -1
      for (let j = 0; j < Math.min(value.length, 256); j++) if (value[j] === 0) { nul = j; break }
      if (nul < 0) nul = 0
      const name = decodeLatin1(value.subarray(0, nul)).toLowerCase()
      const data = value.subarray(nul + 1)
      if (data.length) {
        const mime = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : name.endsWith('.gif') ? 'image/gif' : 'image/jpeg'
        tags.picture = { mime, data }
      }
    }
  }
  return tags
}

const readApeTags = async(path: string, size?: number): Promise<ParsedTags> => {
  let fileSize = size
  if (fileSize == null) {
    try { fileSize = (await FileSystem.stat(path)).size } catch { fileSize = 0 }
  }
  if (!fileSize || fileSize < 32) return {}
  const tailLen = Math.min(fileSize, 160)
  const tail = await readRange(path, fileSize - tailLen, tailLen)
  if (tail.length < 32) return {}
  let end = tail.length
  if (end >= 128 && decodeLatin1(tail.subarray(end - 128, end - 125)) === 'TAG') end -= 128
  if (end < 32) return {}
  const footer = end - 32
  if (decodeLatin1(tail.subarray(footer, footer + 8)) !== 'APETAGEX') return {}
  const version = le32(tail, footer + 8)
  if (version !== 1000 && version !== 2000) return {}
  const tagSize = le32(tail, footer + 12)
  const flags = le32(tail, footer + 16)
  const hasHeader = (flags & 0x80000000) !== 0
  const total = tagSize + (hasHeader ? 32 : 0)
  if (tagSize < 32 || total > 16 * 1024 * 1024) return {}
  const tagStart = fileSize - tailLen + end - total
  if (tagStart < 0) return {}
  const tag = await readRange(path, tagStart, total)
  return parseApeTagBytes(tag, hasHeader)
}

const readTags = async(path: string): Promise<ParsedTags> => {
  const ext = extOf(path)
  let tags: ParsedTags = {}
  try {
    if (ext === 'flac') {
      tags = parseFlac(await readRange(path, 0, 4 * 1024 * 1024))
    } else if (ext === 'ogg' || ext === 'oga' || ext === 'opus') {
      tags = await readOggTags(path)
    } else if (ext === 'wav') {
      tags = await readWavTags(path)
    } else if (ext === 'm4a' || ext === 'aac' || ext === 'm4b' || ext === 'm4r') {
      tags = await readMp4Tags(path)
    } else if (ext === 'ape') {
      tags = await readApeTags(path)
      if (!tags.title && !tags.artist && !tags.album && !tags.picture) {
        // Some .ape files carry an ID3v2 tag at the head instead of APEv2.
        const head = await readRange(path, 0, 10)
        if (head.length >= 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
          const tagSize = syncsafe(head, 6)
          tags = await parseId3v2(await readRange(path, 0, Math.min(10 + tagSize, 8 * 1024 * 1024)))
        }
      }
    } else {
      // mp3 and unknown extensions: ID3v2 head, then ID3v1 / APEv2 tail fallback.
      const head = await readRange(path, 0, 10)
      if (head.length >= 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
        const tagSize = syncsafe(head, 6)
        tags = await parseId3v2(await readRange(path, 0, Math.min(10 + tagSize, 8 * 1024 * 1024)))
      }
      if (!tags.title || !tags.artist || !tags.album || !tags.picture) {
        try {
          const info = await FileSystem.stat(path)
          if (!tags.title || !tags.artist || !tags.album) {
            const tail = await readRange(path, Math.max(0, info.size - 128), 128)
            const v1 = await parseId3v1(tail)
            tags = { ...v1, ...tags, title: tags.title || v1.title, artist: tags.artist || v1.artist, album: tags.album || v1.album }
          }
          if (!tags.title || !tags.artist || !tags.album || !tags.picture) {
            // APEv2 at the end (common on MP3 files for ReplayGain / cover art).
            const ape = await readApeTags(path, info.size)
            tags = {
              ...ape,
              ...tags,
              title: tags.title || ape.title,
              artist: tags.artist || ape.artist,
              album: tags.album || ape.album,
              picture: tags.picture || ape.picture,
            }
          }
        } catch {}
      }
    }
  } catch {}
  return tags
}

const normalizeType = (ext: string): MusicMetadataFull['type'] => {
  if (ext === 'flac') return 'flac'
  if (ext === 'ogg' || ext === 'oga' || ext === 'opus') return 'ogg'
  if (ext === 'wav') return 'wav'
  if (ext === 'm4a' || ext === 'm4b' || ext === 'm4r') return 'm4a'
  if (ext === 'aac') return 'aac'
  if (ext === 'ape') return 'ape'
  return 'mp3'
}

// --- Duration readers -------------------------------------------------------
// Pure-JS duration estimation for the common containers. Enough for list
// display/sorting and metadata editing; unknown/unsupported layouts return 0
// (the UI leaves the duration blank and the player backfills it after loading).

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
  // Ogg Opus granule positions always count samples at 48 kHz (RFC 7845),
  // regardless of the original input sample rate in OpusHead. Vorbis uses the
  // sample rate from its identification header.
  let sampleRate = 0
  if (indexOfAscii(head, 'OpusHead', 0, head.length) >= 0) sampleRate = 48000
  else {
    const vorbis = indexOfAscii(head, 'vorbis', 0, head.length)
    if (vorbis >= 0) sampleRate = le32(head, vorbis + 11)
  }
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
    const writeChunks = async(target: string): Promise<void> => {
      if (!bytes.length) {
        await bridge.files.write({ path: target, data: '', encoding: 'base64', offset: 0 })
        return
      }
      for (let offset = 0; offset < bytes.length; offset += CHUNK) {
        await bridge.files.write({
          path: target,
          data: bytesToBase64(bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK))),
          encoding: 'base64',
          offset,
          append: false,
        })
      }
    }
    // Atomic-ish rewrite: write the whole new file to a sibling temp path and
    // move it over the original. A crash, cancellation or disk-full error
    // mid-write therefore leaves the original audio file intact instead of a
    // half-written tag. If the host refuses the move (e.g. an exotic picked
    // location), fall back to the previous in-place chunked write.
    const tmpPath = path + '.zygote-tmp'
    try {
      await writeChunks(tmpPath)
      await bridge.files.move(tmpPath, path)
      return
    } catch {
      try { await bridge.files.delete({ path: tmpPath }) } catch {}
    }
    await writeChunks(path)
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
      let embedded = false
      try {
        embedded = await patchEmbedded(filePath, { lyric: lyric || null })
      } catch {
        embedded = false
      }
      // Containers we can read tags from but cannot safely rewrite (e.g. raw
      // ADTS AAC, unsupported Ogg layouts) or a failed rewrite still get the
      // .lrc sidecar instead of losing the lyrics.
      if (embedded) return
    }
    const lrcPath = filePath.replace(/\.[^./]+$/, '.lrc')
    if (lyric) await FileSystem.writeFile(lrcPath, lyric, 'utf8')
  } catch {}
}

export interface MediaTagWrite {
  /** Title/artist/album to write; omit to leave text tags untouched. */
  metadata?: MusicMetadata
  /** Local image path to embed as the cover; null removes it; undefined keeps it. */
  picturePath?: string | null
  /** Embedded lyrics; null/'' removes them; undefined keeps existing lyrics. */
  lyric?: string | null
}

/**
 * Apply metadata + cover + lyrics in ONE read/rewrite/write pass.
 *
 * The download flow (src/core/download/index.ts embedMeta) used to call
 * writeMetadata + writePic + writeLyric back to back, which read and rewrote
 * the whole audio file three times (slow and 3x the flash wear on UWP). Callers
 * that already have the cover file and lyric text can use this instead.
 * Returns true when the tags were embedded; containers without an embedded
 * writer (or raw ADTS AAC / unsupported Ogg layouts) get the lyric as an .lrc
 * sidecar and false is returned (metadata/cover are skipped, as before).
 */
export const writeMediaTags = async(filePath: string, input: MediaTagWrite): Promise<boolean> => {
  const ext = extOf(filePath)
  const lyric = input.lyric
  const writeSidecar = async(): Promise<void> => {
    if (!lyric) return
    try { await FileSystem.writeFile(filePath.replace(/\.[^./]+$/, '.lrc'), lyric, 'utf8') } catch {}
  }
  if (!canWriteEmbeddedTags(ext)) {
    await writeSidecar()
    return false
  }
  const patch: Parameters<typeof patchAudioTags>[2] = {}
  if (input.metadata) {
    patch.title = input.metadata.name || ''
    patch.artist = input.metadata.singer || ''
    patch.album = input.metadata.albumName || ''
  }
  if (lyric !== undefined) patch.lyric = lyric || null
  if (input.picturePath !== undefined) {
    if (input.picturePath) {
      const data = await readWhole(input.picturePath)
      if (data.length) {
        const picExt = extOf(input.picturePath)
        patch.picture = { mime: picExt === 'png' ? 'image/png' : picExt === 'webp' ? 'image/webp' : 'image/jpeg', data }
      }
    } else {
      patch.picture = null
    }
  }
  let ok = false
  try { ok = await patchEmbedded(filePath, patch) } catch { ok = false }
  if (!ok) await writeSidecar()
  return ok
}

export default { readMetadata, writeMetadata, readPic, writePic, readLyric, writeLyric, writeMediaTags }
