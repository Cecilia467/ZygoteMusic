// Pure byte-level audio tag writer for the web/UWP port.
//
// Android uses jaudiotagger; EdgeHTML has no native tag editor, so downloaded
// audio files are rewritten here. The functions are pure
// (Uint8Array -> Uint8Array) so they can be unit-tested in Node without a
// bridge. Every writer is best-effort: when the container layout is not one we
// can safely rewrite the function returns null and the caller keeps the
// original file (lyrics fall back to an .lrc sidecar).
//
// Supported containers:
//   mp3        ID3v2.3 (TIT2/TPE1/TALB/APIC/USLT), other ID3v2 frames kept
//   flac       Vorbis comments (TITLE/ARTIST/ALBUM/LYRICS) + PICTURE
//   ogg / oga  Ogg Vorbis: comment header rewritten (METADATA_BLOCK_PICTURE for
//              the cover); audio pages are kept byte-for-byte, only sequence
//              numbers + CRCs are recomputed
//   opus       Ogg Opus: OpusTags comment header rewritten the same way
//   wav        RIFF: ID3v2.3 in an `id3 ` chunk (title/artist/album/cover/
//              lyrics) + LIST INFO INAM/IART/IPRD for legacy readers
//   m4a / aac  MP4 iTunes metadata (moov/udta/meta/ilst ©nam/©ART/©alb/©lyr/
//              covr); stco/co64 chunk offsets are shifted when moov moves.
//              Raw ADTS AAC streams cannot carry tags -> null.
//   ape        APEv2 tag at the end (Title/Artist/Album/Lyrics/Cover Art
//              (Front)); a trailing ID3v1 block is preserved.
//
// Not supported: WMA/ASF, Matroska, fragmented-MP4 (moof) absolute offsets,
// multiplexed/chained Ogg streams.

export interface PictureData {
  mime: string
  data: Uint8Array
}

export interface TagPatch {
  title?: string
  artist?: string
  album?: string
  /** undefined = keep existing cover; null = remove front cover; object = replace it. */
  picture?: PictureData | null
  /** undefined = keep existing lyrics; null/'' = remove; string = replace. */
  lyric?: string | null
}

const enc = new TextEncoder()
const dec = new TextDecoder('utf-8')

const ascii = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff
  return out
}
const asciiText = (b: Uint8Array, from: number, to: number): string => {
  let s = ''
  for (let i = from; i < to && i < b.length; i++) s += String.fromCharCode(b[i])
  return s
}
const concat = (...parts: Uint8Array[]): Uint8Array => {
  let total = 0
  for (const p of parts) total += p.length
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const u32be = (n: number): Uint8Array => new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff])
const u32le = (n: number): Uint8Array => new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff])
const be32 = (b: Uint8Array, o: number): number => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
const le32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
const syncsafe = (b: Uint8Array, o: number): number => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f)
const syncsafeBytes = (n: number): Uint8Array => new Uint8Array([(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f])

const utf16le = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length * 2)
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    out[i * 2] = c & 0xff
    out[i * 2 + 1] = (c >> 8) & 0xff
  }
  return out
}
const utf16leText = (b: Uint8Array, from = 0, to = b.length): string => {
  let s = ''
  for (let i = from; i + 1 < to; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8))
  return s
}
const utf16beText = (b: Uint8Array, from = 0, to = b.length): string => {
  let s = ''
  for (let i = from; i + 1 < to; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1])
  return s
}

// --- base64 (no atob/btoa dependency: EdgeHTML 15 + Node + vm tests) --------
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const base64Encode = (bytes: Uint8Array): string => {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += B64_CHARS.charAt(a >> 2)
    out += B64_CHARS.charAt(((a & 3) << 4) | (b >> 4))
    out += i + 1 < bytes.length ? B64_CHARS.charAt(((b & 15) << 2) | (c >> 6)) : '='
    out += i + 2 < bytes.length ? B64_CHARS.charAt(c & 63) : '='
  }
  return out
}
const base64Decode = (text: string): Uint8Array => {
  const out: number[] = []
  let buffer = 0
  let bits = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 61) break // '='
    let v = -1
    if (code >= 65 && code <= 90) v = code - 65
    else if (code >= 97 && code <= 122) v = code - 71
    else if (code >= 48 && code <= 57) v = code + 4
    else if (code === 43) v = 62
    else if (code === 47) v = 63
    if (v < 0) continue
    buffer = (buffer << 6) | v
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >>> bits) & 0xff)
      buffer &= (1 << bits) - 1
    }
  }
  return new Uint8Array(out)
}

// ---------------------------------------------------------------------------
// ID3v2 (MP3, WAV `id3 ` chunk)
// ---------------------------------------------------------------------------
interface Id3Frame { id: string, body: Uint8Array }

const parseId3 = (bytes: Uint8Array): { frames: Id3Frame[], audioStart: number, audioEnd: number } => {
  let audioStart = 0
  const frames: Id3Frame[] = []
  if (bytes.length >= 10 && asciiText(bytes, 0, 3) === 'ID3') {
    const version = bytes[3]
    const flags = bytes[5]
    const tagSize = syncsafe(bytes, 6)
    audioStart = 10 + tagSize
    if (flags & 0x10) audioStart += 10 // footer
    if (audioStart > bytes.length) audioStart = bytes.length
    if (version === 3 || version === 4) {
      let pos = 10
      const end = Math.min(10 + tagSize, bytes.length)
      while (pos + 10 <= end) {
        const id = asciiText(bytes, pos, pos + 4)
        if (!/^[A-Z0-9]{4}$/.test(id)) break
        const size = version === 4 ? syncsafe(bytes, pos + 4) : be32(bytes, pos + 4)
        if (size <= 0 || pos + 10 + size > end) break
        frames.push({ id, body: bytes.subarray(pos + 10, pos + 10 + size) })
        pos += 10 + size
      }
    }
  }
  let audioEnd = bytes.length
  if (audioEnd - 128 >= audioStart && asciiText(bytes, audioEnd - 128, audioEnd - 125) === 'TAG') {
    audioEnd -= 128
  }
  return { frames, audioStart, audioEnd }
}

const id3Frame = (id: string, body: Uint8Array): Uint8Array => concat(ascii(id), u32be(body.length), new Uint8Array([0, 0]), body)

const id3TextFrame = (id: string, text: string): Uint8Array => id3Frame(id, concat(new Uint8Array([1, 0xff, 0xfe]), utf16le(text)))

const id3ApicFrame = (pic: PictureData): Uint8Array => {
  const mime = ascii((pic.mime || 'image/jpeg').toLowerCase())
  const body = concat(
    new Uint8Array([0]), // ISO-8859-1
    mime,
    new Uint8Array([0]),
    new Uint8Array([3]), // front cover
    new Uint8Array([0]), // empty description terminator
    pic.data,
  )
  return id3Frame('APIC', body)
}

const id3UsltFrame = (lyric: string): Uint8Array => {
  // encoding 1 (UTF-16 with BOM): BOM + empty descriptor + NUL, then UTF-16LE text.
  const body = concat(
    new Uint8Array([1]),
    ascii('eng'),
    new Uint8Array([0xff, 0xfe, 0x00, 0x00]),
    utf16le(lyric),
  )
  return id3Frame('USLT', body)
}

/** Build a fresh ID3v2.3 tag from existing frames + patch. null = no frames at all. */
const buildId3Tag = (frames: Id3Frame[], patch: TagPatch): Uint8Array | null => {
  const drop = new Set<string>()
  if (patch.title !== undefined) drop.add('TIT2')
  if (patch.artist !== undefined) drop.add('TPE1')
  if (patch.album !== undefined) drop.add('TALB')
  if (patch.picture !== undefined) drop.add('APIC')
  if (patch.lyric !== undefined) drop.add('USLT')
  const out: Uint8Array[] = []
  for (const f of frames) {
    if (drop.has(f.id)) continue
    // ID3v2.2 three-character frames cannot be carried into a v2.3 tag.
    if (f.id.length !== 4) continue
    out.push(id3Frame(f.id, f.body))
  }
  if (patch.title) out.push(id3TextFrame('TIT2', patch.title))
  if (patch.artist) out.push(id3TextFrame('TPE1', patch.artist))
  if (patch.album) out.push(id3TextFrame('TALB', patch.album))
  if (patch.picture) out.push(id3ApicFrame(patch.picture))
  if (patch.lyric) out.push(id3UsltFrame(patch.lyric))
  if (!out.length) return null
  const body = concat(...out)
  return concat(ascii('ID3'), new Uint8Array([3, 0, 0]), syncsafeBytes(body.length), body)
}

const writeMp3 = (bytes: Uint8Array, patch: TagPatch): Uint8Array => {
  const { frames, audioStart, audioEnd } = parseId3(bytes)
  const tag = buildId3Tag(frames, patch)
  const audio = bytes.subarray(audioStart, audioEnd)
  return tag ? concat(tag, audio) : audio
}

const decodeId3Text = (body: Uint8Array): string => {
  if (!body.length) return ''
  const encoding = body[0]
  const raw = body.subarray(1)
  let text = ''
  if (encoding === 1) {
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) text = utf16leText(raw, 2)
    else if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
      for (let i = 2; i + 1 < raw.length; i += 2) text += String.fromCharCode((raw[i] << 8) | raw[i + 1])
    } else text = utf16leText(raw)
  } else if (encoding === 2) {
    for (let i = 0; i + 1 < raw.length; i += 2) text += String.fromCharCode((raw[i] << 8) | raw[i + 1])
  } else if (encoding === 3) {
    text = dec.decode(raw)
  } else {
    text = asciiText(raw, 0, raw.length)
  }
  return text.replace(/\u0000+$/g, '')
}

const readId3Lyric = (bytes: Uint8Array): string => {
  const { frames } = parseId3(bytes)
  for (const f of frames) {
    if (f.id !== 'USLT' || f.body.length < 4) continue
    const encoding = f.body[0]
    let pos = 4 // encoding + language
    if (encoding === 1 || encoding === 2) {
      // Skip the descriptor: UTF-16 code units until 0x0000 (allow a leading BOM).
      while (pos + 1 < f.body.length) {
        const cu = encoding === 1 ? (f.body[pos] | (f.body[pos + 1] << 8)) : ((f.body[pos] << 8) | f.body[pos + 1])
        pos += 2
        if (cu === 0) break
      }
      let text = encoding === 1 ? utf16leText(f.body, pos) : ''
      if (encoding === 2) {
        for (let i = pos; i + 1 < f.body.length; i += 2) text += String.fromCharCode((f.body[i] << 8) | f.body[i + 1])
      }
      return text.replace(/^\uFEFF/, '').replace(/\u0000+$/g, '')
    }
    while (pos < f.body.length && f.body[pos] !== 0) pos++
    pos++
    const raw = f.body.subarray(pos)
    return (encoding === 3 ? dec.decode(raw) : asciiText(raw, 0, raw.length)).replace(/\u0000+$/g, '')
  }
  return ''
}

// ---------------------------------------------------------------------------
// Vorbis comments (FLAC, Ogg Vorbis, Opus)
// ---------------------------------------------------------------------------
const LYRIC_KEYS = ['LYRICS', 'UNSYNCEDLYRICS', 'UNSYNCED LYRICS', 'LYRIC']

const parseVorbisComment = (data: Uint8Array): { vendor: string, comments: string[] } | null => {
  try {
    let pos = 0
    if (pos + 4 > data.length) return null
    const vlen = le32(data, pos); pos += 4
    if (pos + vlen > data.length) return null
    const vendor = dec.decode(data.subarray(pos, pos + vlen)); pos += vlen
    if (pos + 4 > data.length) return null
    const count = le32(data, pos); pos += 4
    const comments: string[] = []
    for (let i = 0; i < count; i++) {
      if (pos + 4 > data.length) break
      const len = le32(data, pos); pos += 4
      if (pos + len > data.length) break
      comments.push(dec.decode(data.subarray(pos, pos + len)))
      pos += len
    }
    return { vendor, comments }
  } catch {
    return null
  }
}

const buildVorbisComment = (vendor: string, comments: string[]): Uint8Array => {
  const v = enc.encode(vendor)
  const parts: Uint8Array[] = [u32le(v.length), v, u32le(comments.length)]
  for (const c of comments) {
    const b = enc.encode(c)
    parts.push(u32le(b.length), b)
  }
  return concat(...parts)
}

const buildFlacPicture = (pic: PictureData): Uint8Array => {
  const mime = enc.encode((pic.mime || 'image/jpeg').toLowerCase())
  return concat(
    u32be(3), // front cover
    u32be(mime.length), mime,
    u32be(0), // description
    u32be(0), u32be(0), u32be(0), u32be(0), // width/height/depth/colors
    u32be(pic.data.length), pic.data,
  )
}

const lyricFromComments = (comments: string[]): string => {
  for (const key of LYRIC_KEYS) {
    for (const c of comments) {
      const eq = c.indexOf('=')
      if (eq < 0) continue
      if (c.slice(0, eq).toUpperCase() === key) return c.slice(eq + 1)
    }
  }
  return ''
}

// ---------------------------------------------------------------------------
// FLAC (Vorbis comments + PICTURE)
// ---------------------------------------------------------------------------
interface FlacBlock { type: number, data: Uint8Array }

const parseFlacBlocks = (bytes: Uint8Array): { blocks: FlacBlock[], audio: Uint8Array } | null => {
  if (bytes.length < 8 || asciiText(bytes, 0, 4) !== 'fLaC') return null
  const blocks: FlacBlock[] = []
  let pos = 4
  let last = false
  while (!last) {
    if (pos + 4 > bytes.length) return null
    last = (bytes[pos] & 0x80) !== 0
    const type = bytes[pos] & 0x7f
    const len = (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]
    pos += 4
    if (pos + len > bytes.length) return null
    blocks.push({ type, data: bytes.subarray(pos, pos + len) })
    pos += len
  }
  return { blocks, audio: bytes.subarray(pos) }
}

const writeFlac = (bytes: Uint8Array, patch: TagPatch): Uint8Array | null => {
  const parsed = parseFlacBlocks(bytes)
  if (!parsed || !parsed.blocks.some(b => b.type === 0)) return null
  const blocks = parsed.blocks
  const commentIdx = blocks.findIndex(b => b.type === 4)
  const hasTextPatch = patch.title !== undefined || patch.artist !== undefined || patch.album !== undefined || patch.lyric !== undefined
  let vc = commentIdx >= 0 ? parseVorbisComment(blocks[commentIdx].data) : null
  if (hasTextPatch) {
    if (!vc) vc = { vendor: 'Zygote Music', comments: [] }
    const comments = vc.comments.filter(c => {
      const key = c.split('=')[0].toUpperCase()
      if (patch.title !== undefined && key === 'TITLE') return false
      if (patch.artist !== undefined && key === 'ARTIST') return false
      if (patch.album !== undefined && key === 'ALBUM') return false
      if (patch.lyric !== undefined && LYRIC_KEYS.indexOf(key) >= 0) return false
      return true
    })
    if (patch.title) comments.push('TITLE=' + patch.title)
    if (patch.artist) comments.push('ARTIST=' + patch.artist)
    if (patch.album) comments.push('ALBUM=' + patch.album)
    if (patch.lyric) comments.push('LYRICS=' + patch.lyric)
    vc = { vendor: vc.vendor || 'Zygote Music', comments }
  }
  const out: FlacBlock[] = []
  let commentPlaced = false
  for (const b of blocks) {
    if (b.type === 1) continue // drop padding
    if (b.type === 4) {
      if (!commentPlaced) {
        if (vc) out.push({ type: 4, data: buildVorbisComment(vc.vendor, vc.comments) })
        commentPlaced = true
      }
      continue
    }
    if (b.type === 6 && patch.picture !== undefined) {
      const picType = b.data.length >= 4 ? be32(b.data, 0) : 0
      if (picType === 3 || picType === 0) continue // replace/remove front cover
    }
    out.push(b)
  }
  if (hasTextPatch && vc && !commentPlaced) out.push({ type: 4, data: buildVorbisComment(vc.vendor, vc.comments) })
  if (patch.picture) {
    const picBlock: FlacBlock = { type: 6, data: buildFlacPicture(patch.picture) }
    // Place pictures after comments, before any padding/application blocks at the end.
    const insertAt = out.findIndex(b => b.type !== 0 && b.type !== 4 && b.type !== 6)
    if (insertAt >= 0) out.splice(insertAt, 0, picBlock)
    else out.push(picBlock)
  }
  if (!out.length || out[0].type !== 0) return null
  const parts: Uint8Array[] = [ascii('fLaC')]
  for (let i = 0; i < out.length; i++) {
    const b = out[i]
    const len = b.data.length
    parts.push(new Uint8Array([(i === out.length - 1 ? 0x80 : 0) | b.type, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff]))
    parts.push(b.data)
  }
  parts.push(parsed.audio)
  return concat(...parts)
}

const readFlacLyric = (bytes: Uint8Array): string => {
  const parsed = parseFlacBlocks(bytes)
  if (!parsed) return ''
  for (const b of parsed.blocks) {
    if (b.type !== 4) continue
    const vc = parseVorbisComment(b.data)
    if (!vc) continue
    const lyric = lyricFromComments(vc.comments)
    if (lyric) return lyric
  }
  return ''
}

// ---------------------------------------------------------------------------
// Ogg (Vorbis + Opus) comment header rewrite
// ---------------------------------------------------------------------------
//
// Ogg is a page stream. The first logical packets are headers: Vorbis has
// identification / comment / setup, Opus has OpusHead / OpusTags. We rebuild
// only the header pages from the (new) header packets, then keep every audio
// page's payload, granule position and flags untouched while renumbering the
// page sequence and recomputing CRCs. Layouts where a header packet shares a
// page with audio data, or multiplexed/chained streams, are left untouched.

/** Ogg CRC-32 (poly 0x04c11db7, init 0, no reflection, no final xor). Exported for tests. */
const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = (i << 24) >>> 0
    for (let j = 0; j < 8; j++) r = ((r & 0x80000000) ? (((r << 1) >>> 0) ^ 0x04c11db7) : ((r << 1) >>> 0)) >>> 0
    table[i] = r >>> 0
  }
  return table
})()

export const oggCrc32 = (bytes: Uint8Array, from = 0, to = bytes.length): number => {
  let crc = 0
  for (let i = from; i < to; i++) crc = (((crc << 8) >>> 0) ^ OGG_CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0
  return crc >>> 0
}

interface OggPage {
  headerType: number
  granuleLo: number
  granuleHi: number
  serial: number
  seq: number
  segments: number[]
  payload: Uint8Array
}

const parseOggPages = (bytes: Uint8Array): OggPage[] | null => {
  const pages: OggPage[] = []
  let pos = 0
  while (pos < bytes.length) {
    if (pos + 27 > bytes.length) break
    if (asciiText(bytes, pos, pos + 4) !== 'OggS' || bytes[pos + 4] !== 0) return null
    const headerType = bytes[pos + 5]
    const granuleLo = le32(bytes, pos + 6)
    const granuleHi = le32(bytes, pos + 10)
    const serial = le32(bytes, pos + 14)
    const seq = le32(bytes, pos + 18)
    const nseg = bytes[pos + 26]
    if (pos + 27 + nseg > bytes.length) return null
    const segments: number[] = []
    let payloadLen = 0
    for (let i = 0; i < nseg; i++) {
      const s = bytes[pos + 27 + i]
      segments.push(s)
      payloadLen += s
    }
    const payloadStart = pos + 27 + nseg
    if (payloadStart + payloadLen > bytes.length) return null
    pages.push({ headerType, granuleLo, granuleHi, serial, seq, segments, payload: bytes.subarray(payloadStart, payloadStart + payloadLen) })
    pos = payloadStart + payloadLen
  }
  return pages.length ? pages : null
}

const buildOggPage = (headerType: number, granuleLo: number, granuleHi: number, serial: number, seq: number, segments: number[], payload: Uint8Array): Uint8Array => {
  const header = new Uint8Array(27 + segments.length)
  header.set(ascii('OggS'), 0)
  header[4] = 0
  header[5] = headerType
  header.set(u32le(granuleLo), 6)
  header.set(u32le(granuleHi), 10)
  header.set(u32le(serial), 14)
  header.set(u32le(seq), 18)
  // CRC field stays 0 while it is computed.
  header[26] = segments.length
  for (let i = 0; i < segments.length; i++) header[27 + i] = segments[i]
  const page = concat(header, payload)
  const crc = oggCrc32(page)
  page[22] = crc & 0xff
  page[23] = (crc >>> 8) & 0xff
  page[24] = (crc >>> 16) & 0xff
  page[25] = (crc >>> 24) & 0xff
  return page
}

type OggStreamKind = 'vorbis' | 'opus'

const oggStreamKind = (firstPacket: Uint8Array): OggStreamKind | null => {
  if (firstPacket.length >= 7 && firstPacket[0] === 1 && asciiText(firstPacket, 1, 7) === 'vorbis') return 'vorbis'
  if (firstPacket.length >= 8 && asciiText(firstPacket, 0, 8) === 'OpusHead') return 'opus'
  return null
}

const oggCommentPrefix = (kind: OggStreamKind): Uint8Array => kind === 'vorbis' ? new Uint8Array([3, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]) : ascii('OpusTags')

interface OggHeader {
  pages: OggPage[]
  serial: number
  kind: OggStreamKind
  headerPackets: Uint8Array[]
  audioStartPage: number
}

const parseOggHeader = (bytes: Uint8Array): OggHeader | null => {
  const pages = parseOggPages(bytes)
  if (!pages || pages.length < 2) return null
  const serial = pages[0].serial
  if (!(pages[0].headerType & 0x02)) return null // first page must be BOS
  for (const p of pages) if (p.serial !== serial) return null // multiplexed/chained: unsupported
  const packets: { data: Uint8Array, startPage: number, endPage: number, endedAtPageEnd: boolean }[] = []
  let current: Uint8Array[] = []
  let startPage = -1
  let needed = 0
  let kind: OggStreamKind | null = null
  for (let pi = 0; pi < pages.length; pi++) {
    const p = pages[pi]
    let off = 0
    for (const seg of p.segments) {
      if (startPage < 0) startPage = pi
      if (seg > 0) current.push(p.payload.subarray(off, off + seg))
      off += seg
      if (seg < 255) {
        const data = concat(...current)
        packets.push({ data, startPage, endPage: pi, endedAtPageEnd: off === p.payload.length })
        current = []
        startPage = -1
        if (packets.length === 1) {
          kind = oggStreamKind(data)
          if (!kind) return null
          needed = kind === 'vorbis' ? 3 : 2
        }
      }
    }
    if (needed > 0 && packets.length >= needed) break
  }
  if (!kind || packets.length < needed) return null
  // The identification header must sit alone on the BOS page and the last
  // header packet must end exactly at a page boundary; otherwise audio data
  // would share a header page and rebuilding the header would change audio
  // page boundaries. (The comment and setup headers may share pages.)
  if (!packets[0].endedAtPageEnd || packets[0].startPage !== 0 || packets[0].endPage !== 0) return null
  if (packets[1].startPage !== 1) return null
  if (!packets[needed - 1].endedAtPageEnd) return null
  const lastEnd = packets[needed - 1].endPage
  return { pages, serial, kind, headerPackets: packets.map(p => p.data), audioStartPage: lastEnd + 1 }
}

const parseOggCommentPacket = (packet: Uint8Array): { prefix: Uint8Array, vendor: string, comments: string[] } | null => {
  let prefixLen = 0
  if (packet.length >= 7 && packet[0] === 3 && asciiText(packet, 1, 7) === 'vorbis') prefixLen = 7
  else if (packet.length >= 8 && asciiText(packet, 0, 8) === 'OpusTags') prefixLen = 8
  else return null
  const parsed = parseVorbisComment(packet.subarray(prefixLen))
  if (!parsed) return null
  return { prefix: packet.subarray(0, prefixLen), vendor: parsed.vendor, comments: parsed.comments }
}

const lacingFor = (length: number): number[] => {
  const out: number[] = []
  let left = length
  while (left >= 255) { out.push(255); left -= 255 }
  out.push(left)
  return out
}

/** Rebuild all header pages: page 0 holds the identification header alone; the remaining header packets are laced together. */
const buildOggHeaderPages = (headerPackets: Uint8Array[], serial: number): Uint8Array[] => {
  const out: Uint8Array[] = []
  const first = headerPackets[0]
  const firstLacing = lacingFor(first.length)
  // Identification headers are tiny (< 65 KB); if not, the layout cannot be rebuilt safely.
  if (firstLacing.length > 255) throw new Error('ogg identification header too large')
  out.push(buildOggPage(0x02, 0, 0, serial, 0, firstLacing, first))
  interface Entry { len: number, data: Uint8Array, last: boolean }
  const entries: Entry[] = []
  for (let i = 1; i < headerPackets.length; i++) {
    const packet = headerPackets[i]
    const lacing = lacingFor(packet.length)
    let off = 0
    for (let j = 0; j < lacing.length; j++) {
      const len = lacing[j]
      entries.push({ len, data: packet.subarray(off, off + len), last: j === lacing.length - 1 })
      off += len
    }
  }
  let seq = 1
  let at = 0
  let continued = false
  while (at < entries.length) {
    const pageEntries = entries.slice(at, at + 255)
    at += pageEntries.length
    const segments = pageEntries.map(e => e.len)
    const payload = concat(...pageEntries.map(e => e.data))
    const completesPacket = pageEntries.some(e => e.last)
    // Header pages have granule 0 when a packet ends on them, -1 when a packet spans the whole page.
    const granuleLo = completesPacket ? 0 : 0xffffffff
    const granuleHi = completesPacket ? 0 : 0xffffffff
    out.push(buildOggPage(continued ? 0x01 : 0x00, granuleLo, granuleHi, serial, seq++, segments, payload))
    continued = !pageEntries[pageEntries.length - 1].last
  }
  return out
}

const writeOgg = (bytes: Uint8Array, patch: TagPatch): Uint8Array | null => {
  const header = parseOggHeader(bytes)
  if (!header) return null
  const commentPacket = header.headerPackets[1]
  const parsed = parseOggCommentPacket(commentPacket)
  if (!parsed) return null
  const comments = parsed.comments.filter(c => {
    const eq = c.indexOf('=')
    if (eq < 0) return true
    const key = c.slice(0, eq).toUpperCase()
    if (patch.title !== undefined && key === 'TITLE') return false
    if (patch.artist !== undefined && key === 'ARTIST') return false
    if (patch.album !== undefined && key === 'ALBUM') return false
    if (patch.lyric !== undefined && LYRIC_KEYS.indexOf(key) >= 0) return false
    if (patch.picture !== undefined && (key === 'METADATA_BLOCK_PICTURE' || key === 'COVERART')) return false
    return true
  })
  if (patch.title) comments.push('TITLE=' + patch.title)
  if (patch.artist) comments.push('ARTIST=' + patch.artist)
  if (patch.album) comments.push('ALBUM=' + patch.album)
  if (patch.lyric) comments.push('LYRICS=' + patch.lyric)
  if (patch.picture) comments.push('METADATA_BLOCK_PICTURE=' + base64Encode(buildFlacPicture(patch.picture)))
  const newCommentPacket = concat(parsed.prefix, buildVorbisComment(parsed.vendor || 'Zygote Music', comments))
  const newHeaderPackets = header.headerPackets.slice()
  newHeaderPackets[1] = newCommentPacket
  let headerPages: Uint8Array[]
  try {
    headerPages = buildOggHeaderPages(newHeaderPackets, header.serial)
  } catch {
    return null
  }
  const parts: Uint8Array[] = headerPages.slice()
  let seq = headerPages.length
  for (let i = header.audioStartPage; i < header.pages.length; i++) {
    const p = header.pages[i]
    // Audio pages keep payload/granule/flags verbatim; only sequence + CRC change.
    parts.push(buildOggPage(p.headerType, p.granuleLo, p.granuleHi, header.serial, seq++, p.segments, p.payload))
  }
  return concat(...parts)
}

const readOggLyric = (bytes: Uint8Array): string => {
  const header = parseOggHeader(bytes)
  if (!header) return ''
  const parsed = parseOggCommentPacket(header.headerPackets[1])
  return parsed ? lyricFromComments(parsed.comments) : ''
}

// ---------------------------------------------------------------------------
// WAV (RIFF): ID3v2.3 in an `id3 ` chunk + LIST INFO text fields
// ---------------------------------------------------------------------------
interface RiffChunk { id: string, data: Uint8Array }

const parseRiff = (bytes: Uint8Array): RiffChunk[] | null => {
  if (bytes.length < 12 || asciiText(bytes, 0, 4) !== 'RIFF' || asciiText(bytes, 8, 12) !== 'WAVE') return null
  const chunks: RiffChunk[] = []
  let pos = 12
  while (pos + 8 <= bytes.length) {
    const id = asciiText(bytes, pos, pos + 4)
    const size = le32(bytes, pos + 4)
    const dataStart = pos + 8
    const dataEnd = Math.min(bytes.length, dataStart + size)
    chunks.push({ id, data: bytes.subarray(dataStart, dataEnd) })
    pos = dataStart + size + (size & 1)
    if (dataEnd >= bytes.length) break
  }
  return chunks
}

const riffChunk = (id: string, data: Uint8Array): Uint8Array => {
  const pad = data.length & 1
  return concat(ascii(id), u32le(data.length), data, pad ? new Uint8Array(1) : new Uint8Array(0))
}

interface InfoItem { id: string, value: Uint8Array }

const parseInfoSubchunks = (data: Uint8Array): InfoItem[] | null => {
  if (data.length < 4 || asciiText(data, 0, 4) !== 'INFO') return null
  const items: InfoItem[] = []
  let pos = 4
  while (pos + 8 <= data.length) {
    const id = asciiText(data, pos, pos + 4)
    const size = le32(data, pos + 4)
    const start = pos + 8
    const end = Math.min(data.length, start + size)
    items.push({ id, value: data.subarray(start, end) })
    pos = start + size + (size & 1)
    if (end >= data.length) break
  }
  return items
}

const buildInfoChunk = (items: InfoItem[]): Uint8Array => {
  const parts: Uint8Array[] = [ascii('INFO')]
  for (const it of items) parts.push(ascii(it.id), u32le(it.value.length), it.value, it.value.length & 1 ? new Uint8Array(1) : new Uint8Array(0))
  return riffChunk('LIST', concat(...parts))
}

const writeWav = (bytes: Uint8Array, patch: TagPatch): Uint8Array | null => {
  const chunks = parseRiff(bytes)
  if (!chunks || !chunks.some(c => c.id === 'fmt ')) return null
  const id3Chunk = chunks.find(c => c.id === 'id3 ' || c.id === 'ID3 ')
  const existingFrames = id3Chunk ? parseId3(id3Chunk.data).frames : []
  const tag = buildId3Tag(existingFrames, patch)
  const infoPatch = patch.title !== undefined || patch.artist !== undefined || patch.album !== undefined
  const infoIdx = chunks.findIndex(c => c.id === 'LIST' && c.data.length >= 4 && asciiText(c.data, 0, 4) === 'INFO')
  let infoItems: InfoItem[] | null = infoIdx >= 0 ? parseInfoSubchunks(chunks[infoIdx].data) : null
  let infoChanged = false
  if (infoPatch) {
    if (!infoItems) infoItems = []
    infoItems = infoItems.filter(it => {
      if (patch.title !== undefined && it.id === 'INAM') return false
      if (patch.artist !== undefined && it.id === 'IART') return false
      if (patch.album !== undefined && it.id === 'IPRD') return false
      return true
    })
    if (patch.title) infoItems.push({ id: 'INAM', value: concat(enc.encode(patch.title), new Uint8Array(1)) })
    if (patch.artist) infoItems.push({ id: 'IART', value: concat(enc.encode(patch.artist), new Uint8Array(1)) })
    if (patch.album) infoItems.push({ id: 'IPRD', value: concat(enc.encode(patch.album), new Uint8Array(1)) })
    infoChanged = true
  }
  const outChunks: Uint8Array[] = []
  let infoPlaced = false
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]
    if (c.id === 'id3 ' || c.id === 'ID3 ') continue
    if (i === infoIdx) {
      infoPlaced = true
      if (infoItems && infoItems.length) outChunks.push(buildInfoChunk(infoItems))
      continue
    }
    outChunks.push(riffChunk(c.id, c.data))
  }
  if (infoChanged && infoIdx < 0 && infoItems && infoItems.length) outChunks.push(buildInfoChunk(infoItems))
  if (tag) outChunks.push(riffChunk('id3 ', tag))
  const body = concat(...outChunks)
  return concat(ascii('RIFF'), u32le(4 + body.length), ascii('WAVE'), body)
}

const readWavLyric = (bytes: Uint8Array): string => {
  const chunks = parseRiff(bytes)
  if (!chunks) return ''
  for (const c of chunks) {
    if (c.id !== 'id3 ' && c.id !== 'ID3 ') continue
    const lyric = readId3Lyric(c.data)
    if (lyric) return lyric
  }
  return ''
}

// ---------------------------------------------------------------------------
// MP4 / M4A / MP4-wrapped AAC (iTunes ilst)
// ---------------------------------------------------------------------------
interface Mp4Box { type: string, start: number, headerSize: number, size: number, dataStart: number, dataEnd: number }

const parseMp4Boxes = (bytes: Uint8Array, start: number, end: number): Mp4Box[] => {
  const boxes: Mp4Box[] = []
  let pos = start
  while (pos + 8 <= end) {
    let size = be32(bytes, pos)
    const type = asciiText(bytes, pos + 4, pos + 8)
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

const mp4Box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const body = concat(...parts)
  return concat(u32be(8 + body.length), ascii(type), body)
}

const MP4_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'udta', 'edts', 'dinf', 'mvex', 'traf'])

const mp4DataAtom = (kind: number, payload: Uint8Array): Uint8Array => mp4Box('data', u32be(kind), u32be(0), payload)

const buildIlst = (existingIlst: Uint8Array | null, patch: TagPatch): Uint8Array => {
  const items: Uint8Array[] = []
  const drop = new Set<string>()
  if (patch.title !== undefined) drop.add('\u00a9nam')
  if (patch.artist !== undefined) drop.add('\u00a9ART')
  if (patch.album !== undefined) drop.add('\u00a9alb')
  if (patch.picture !== undefined) drop.add('covr')
  if (patch.lyric !== undefined) drop.add('\u00a9lyr')
  if (existingIlst) {
    for (const b of parseMp4Boxes(existingIlst, 0, existingIlst.length)) {
      if (drop.has(b.type)) continue
      items.push(existingIlst.subarray(b.start, b.dataEnd))
    }
  }
  if (patch.title) items.push(mp4Box('\u00a9nam', mp4DataAtom(1, enc.encode(patch.title))))
  if (patch.artist) items.push(mp4Box('\u00a9ART', mp4DataAtom(1, enc.encode(patch.artist))))
  if (patch.album) items.push(mp4Box('\u00a9alb', mp4DataAtom(1, enc.encode(patch.album))))
  if (patch.picture) {
    const mime = (patch.picture.mime || 'image/jpeg').toLowerCase()
    const kind = mime === 'image/png' ? 14 : mime === 'image/jpeg' ? 13 : 0
    items.push(mp4Box('covr', mp4DataAtom(kind, patch.picture.data)))
  }
  if (patch.lyric) items.push(mp4Box('\u00a9lyr', mp4DataAtom(1, enc.encode(patch.lyric))))
  return concat(...items)
}

const MP4_META_HDLR = (): Uint8Array => mp4Box('hdlr', new Uint8Array(8), ascii('mdir'), ascii('appl'), new Uint8Array(9))

/** Shift every stco/co64 chunk offset that points at or after the old moov end by delta (moov grew/shrank in place). */
const shiftMp4Offsets = (buf: Uint8Array, start: number, end: number, oldMoovEnd: number, delta: number): void => {
  for (const b of parseMp4Boxes(buf, start, end)) {
    if (b.type === 'stco' || b.type === 'co64') {
      const wide = b.type === 'co64'
      let p = b.dataStart + 4
      if (p + 4 > b.dataEnd) continue
      const count = be32(buf, p)
      p += 4
      for (let i = 0; i < count; i++) {
        if (wide) {
          if (p + 8 > b.dataEnd) break
          const hi = be32(buf, p)
          const lo = be32(buf, p + 4)
          const value = hi * 4294967296 + lo
          if (value >= oldMoovEnd) {
            const next = value + delta
            const nhi = Math.floor(next / 4294967296)
            const nlo = next >>> 0
            buf[p] = (nhi >>> 24) & 0xff; buf[p + 1] = (nhi >>> 16) & 0xff; buf[p + 2] = (nhi >>> 8) & 0xff; buf[p + 3] = nhi & 0xff
            buf[p + 4] = (nlo >>> 24) & 0xff; buf[p + 5] = (nlo >>> 16) & 0xff; buf[p + 6] = (nlo >>> 8) & 0xff; buf[p + 7] = nlo & 0xff
          }
          p += 8
        } else {
          if (p + 4 > b.dataEnd) break
          const value = be32(buf, p)
          if (value >= oldMoovEnd) {
            const next = value + delta
            buf[p] = (next >>> 24) & 0xff; buf[p + 1] = (next >>> 16) & 0xff; buf[p + 2] = (next >>> 8) & 0xff; buf[p + 3] = next & 0xff
          }
          p += 4
        }
      }
    } else if (MP4_CONTAINERS.has(b.type)) {
      shiftMp4Offsets(buf, b.dataStart, b.dataEnd, oldMoovEnd, delta)
    }
  }
}

const writeMp4 = (bytes: Uint8Array, patch: TagPatch): Uint8Array | null => {
  const top = parseMp4Boxes(bytes, 0, bytes.length)
  if (!top.length) return null
  if (!top.some(b => b.type === 'ftyp') && !top.some(b => b.type === 'moov')) return null
  const moov = top.find(b => b.type === 'moov')
  if (!moov) return null
  const moovData = bytes.subarray(moov.dataStart, moov.dataEnd)
  const children = parseMp4Boxes(moovData, 0, moovData.length)
  const newMetaBox = (): Uint8Array => mp4Box('meta', new Uint8Array(4), MP4_META_HDLR(), mp4Box('ilst', buildIlst(null, patch)))
  const patchMeta = (metaData: Uint8Array): Uint8Array => {
    const metaChildren = parseMp4Boxes(metaData, 4, metaData.length)
    const ilstBox = metaChildren.find(b => b.type === 'ilst')
    const ilstData = ilstBox ? metaData.subarray(ilstBox.dataStart, ilstBox.dataEnd) : null
    const parts: Uint8Array[] = [metaData.subarray(0, 4)]
    for (const b of metaChildren) {
      if (b.type === 'ilst' || b.type === 'free') continue
      parts.push(metaData.subarray(b.start, b.dataEnd))
    }
    parts.push(mp4Box('ilst', buildIlst(ilstData, patch)))
    return mp4Box('meta', ...parts)
  }
  let replaced = false
  const newChildren: Uint8Array[] = []
  for (const b of children) {
    if (!replaced && b.type === 'udta') {
      const udtaData = moovData.subarray(b.dataStart, b.dataEnd)
      const udtaChildren = parseMp4Boxes(udtaData, 0, udtaData.length)
      const parts: Uint8Array[] = []
      let hasMeta = false
      for (const u of udtaChildren) {
        if (u.type === 'meta') {
          hasMeta = true
          parts.push(patchMeta(udtaData.subarray(u.dataStart, u.dataEnd)))
        } else {
          parts.push(udtaData.subarray(u.start, u.dataEnd))
        }
      }
      if (!hasMeta) parts.push(newMetaBox())
      newChildren.push(mp4Box('udta', ...parts))
      replaced = true
    } else if (!replaced && b.type === 'meta') {
      newChildren.push(patchMeta(moovData.subarray(b.dataStart, b.dataEnd)))
      replaced = true
    } else {
      newChildren.push(moovData.subarray(b.start, b.dataEnd))
    }
  }
  if (!replaced) newChildren.push(mp4Box('udta', newMetaBox()))
  const newMoovData = concat(...newChildren)
  const newMoov = concat(u32be(8 + newMoovData.length), ascii('moov'), newMoovData)
  const delta = newMoov.length - moov.size
  if (delta !== 0) {
    // Offsets inside moov that point to media data after the old moov must
    // follow the data when moov grows/shrinks. Offsets before moov (moov at
    // the end of the file) stay unchanged.
    shiftMp4Offsets(newMoov, 8, newMoov.length, moov.start + moov.size, delta)
  }
  return concat(bytes.subarray(0, moov.start), newMoov, bytes.subarray(moov.start + moov.size))
}

const mp4TextOfDataAtoms = (buf: Uint8Array, item: Mp4Box): string => {
  for (const d of parseMp4Boxes(buf, item.dataStart, item.dataEnd)) {
    if (d.type !== 'data' || d.dataStart + 8 > d.dataEnd) continue
    const kind = be32(buf, d.dataStart)
    const payload = buf.subarray(d.dataStart + 8, d.dataEnd)
    const text = kind === 2 ? utf16beText(payload) : dec.decode(payload)
    return text.replace(/\u0000+$/g, '')
  }
  return ''
}

const readMp4Lyric = (bytes: Uint8Array): string => {
  const top = parseMp4Boxes(bytes, 0, bytes.length)
  const moov = top.find(b => b.type === 'moov')
  if (!moov) return ''
  const moovData = bytes.subarray(moov.dataStart, moov.dataEnd)
  const metas: Uint8Array[] = []
  for (const b of parseMp4Boxes(moovData, 0, moovData.length)) {
    if (b.type === 'udta') {
      const udta = moovData.subarray(b.dataStart, b.dataEnd)
      for (const u of parseMp4Boxes(udta, 0, udta.length)) if (u.type === 'meta') metas.push(udta.subarray(u.dataStart, u.dataEnd))
    } else if (b.type === 'meta') {
      metas.push(moovData.subarray(b.dataStart, b.dataEnd))
    }
  }
  for (const metaData of metas) {
    for (const b of parseMp4Boxes(metaData, 4, metaData.length)) {
      if (b.type !== 'ilst') continue
      for (const item of parseMp4Boxes(metaData, b.dataStart, b.dataEnd)) {
        if (item.type !== '\u00a9lyr') continue
        const text = mp4TextOfDataAtoms(metaData, item)
        if (text) return text
      }
    }
  }
  return ''
}

// ---------------------------------------------------------------------------
// APEv2 (.ape; also read as a fallback on other containers)
// ---------------------------------------------------------------------------
const APE_MAGIC = 'APETAGEX'
const APE_FLAG_HAS_HEADER = 0x80000000
const APE_FLAG_IS_HEADER = 0x20000000

interface ApeItem { key: string, flags: number, value: Uint8Array }

const locateApe = (bytes: Uint8Array): { items: ApeItem[], tagStart: number, trailing: Uint8Array } | null => {
  let end = bytes.length
  let trailing: Uint8Array = new Uint8Array(0)
  // Some taggers keep an ID3v1 block after the APE tag; preserve it verbatim.
  if (end >= 128 && asciiText(bytes, end - 128, end - 125) === 'TAG') {
    end -= 128
    trailing = bytes.subarray(end)
  }
  if (end < 32) return null
  const footer = end - 32
  if (asciiText(bytes, footer, footer + 8) !== APE_MAGIC) return null
  const version = le32(bytes, footer + 8)
  if (version !== 1000 && version !== 2000) return null
  const tagSize = le32(bytes, footer + 12)
  const count = le32(bytes, footer + 16)
  const flags = le32(bytes, footer + 20)
  const hasHeader = (flags & APE_FLAG_HAS_HEADER) !== 0
  const total = tagSize + (hasHeader ? 32 : 0)
  if (tagSize < 32 || total > end) return null
  const tagStart = end - total
  let pos = tagStart + (hasHeader ? 32 : 0)
  const items: ApeItem[] = []
  for (let i = 0; i < count && pos + 8 <= footer; i++) {
    const size = le32(bytes, pos)
    const itemFlags = le32(bytes, pos + 4)
    pos += 8
    let keyEnd = pos
    while (keyEnd < footer && bytes[keyEnd] !== 0) keyEnd++
    if (keyEnd >= footer) break
    const key = asciiText(bytes, pos, keyEnd)
    pos = keyEnd + 1
    if (pos + size > footer) break
    items.push({ key, flags: itemFlags, value: bytes.subarray(pos, pos + size) })
    pos += size
  }
  return { items, tagStart, trailing }
}

const buildApe = (items: ApeItem[]): Uint8Array => {
  const parts: Uint8Array[] = []
  for (const it of items) parts.push(u32le(it.value.length), u32le(it.flags), ascii(it.key), new Uint8Array(1), it.value)
  const body = concat(...parts)
  const tagSize = body.length + 32
  const header = concat(ascii(APE_MAGIC), u32le(2000), u32le(tagSize), u32le(items.length), u32le(APE_FLAG_HAS_HEADER | APE_FLAG_IS_HEADER), new Uint8Array(8))
  const footer = concat(ascii(APE_MAGIC), u32le(2000), u32le(tagSize), u32le(items.length), u32le(APE_FLAG_HAS_HEADER), new Uint8Array(8))
  return concat(header, body, footer)
}

const writeApe = (bytes: Uint8Array, patch: TagPatch): Uint8Array => {
  const located = locateApe(bytes)
  const audioEnd = located ? located.tagStart : bytes.length
  const trailing = located ? located.trailing : new Uint8Array(0)
  const items: ApeItem[] = []
  for (const it of located ? located.items : []) {
    const key = it.key.toLowerCase()
    if (patch.title !== undefined && key === 'title') continue
    if (patch.artist !== undefined && key === 'artist') continue
    if (patch.album !== undefined && key === 'album') continue
    if (patch.lyric !== undefined && (key === 'lyrics' || key === 'unsyncedlyrics' || key === 'unsynced lyrics')) continue
    if (patch.picture !== undefined && key === 'cover art (front)') continue
    items.push(it)
  }
  if (patch.title) items.push({ key: 'Title', flags: 0, value: enc.encode(patch.title) })
  if (patch.artist) items.push({ key: 'Artist', flags: 0, value: enc.encode(patch.artist) })
  if (patch.album) items.push({ key: 'Album', flags: 0, value: enc.encode(patch.album) })
  if (patch.lyric) items.push({ key: 'Lyrics', flags: 0, value: enc.encode(patch.lyric) })
  if (patch.picture) {
    const mime = (patch.picture.mime || 'image/jpeg').toLowerCase()
    const name = mime === 'image/png' ? 'cover.png' : mime === 'image/webp' ? 'cover.webp' : 'cover.jpg'
    items.push({ key: 'Cover Art (Front)', flags: 2, value: concat(ascii(name), new Uint8Array(1), patch.picture.data) })
  }
  const audio = bytes.subarray(0, audioEnd)
  if (!items.length) return concat(audio, trailing)
  return concat(audio, buildApe(items), trailing)
}

const readApeLyric = (bytes: Uint8Array): string => {
  const located = locateApe(bytes)
  if (!located) return ''
  for (const it of located.items) {
    const key = it.key.toLowerCase()
    if (key === 'lyrics' || key === 'unsyncedlyrics' || key === 'unsynced lyrics') {
      return dec.decode(it.value).replace(/\u0000+$/g, '')
    }
  }
  return ''
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Apply a tag patch. Returns null for containers without a (safe) writer or when the layout is unsupported. */
export const patchAudioTags = (bytes: Uint8Array, ext: string, patch: TagPatch): Uint8Array | null => {
  const e = (ext || '').toLowerCase()
  try {
    if (e === 'mp3') return writeMp3(bytes, patch)
    if (e === 'flac') return writeFlac(bytes, patch)
    if (e === 'ogg' || e === 'oga' || e === 'opus') return writeOgg(bytes, patch)
    if (e === 'wav') return writeWav(bytes, patch)
    if (e === 'm4a' || e === 'aac' || e === 'm4b' || e === 'm4r') return writeMp4(bytes, patch)
    if (e === 'ape') return writeApe(bytes, patch)
  } catch {}
  return null
}

/** Read embedded lyrics (ID3 USLT / Vorbis LYRICS / MP4 ©lyr / APE Lyrics), or '' when absent. */
export const readEmbeddedLyric = (bytes: Uint8Array, ext: string): string => {
  const e = (ext || '').toLowerCase()
  try {
    if (e === 'mp3') {
      const lyric = readId3Lyric(bytes)
      // APEv2 tags at the end of MP3 files (ReplayGain, cover, Lyrics) are preserved by writeMp3.
      return lyric || readApeLyric(bytes)
    }
    if (e === 'flac') return readFlacLyric(bytes)
    if (e === 'ogg' || e === 'oga' || e === 'opus') return readOggLyric(bytes)
    if (e === 'wav') return readWavLyric(bytes)
    if (e === 'm4a' || e === 'aac' || e === 'm4b' || e === 'm4r') return readMp4Lyric(bytes)
    if (e === 'ape') return readApeLyric(bytes)
  } catch {}
  return ''
}

/** True when the container supports native tag embedding in this port (best-effort; raw ADTS AAC still returns null from patchAudioTags). */
export const canWriteEmbeddedTags = (ext: string): boolean => {
  const e = (ext || '').toLowerCase()
  return e === 'mp3' || e === 'flac' || e === 'ogg' || e === 'oga' || e === 'opus' || e === 'wav' || e === 'm4a' || e === 'aac' || e === 'm4b' || e === 'm4r' || e === 'ape'
}
