// Pure byte-level audio tag writer for the web/UWP port.
//
// Android uses jaudiotagger; EdgeHTML has no native tag editor, so downloaded
// MP3 (ID3v2.3) and FLAC (Vorbis comments + PICTURE) files are rewritten here.
// The functions are pure (Uint8Array -> Uint8Array) so they can be unit-tested
// in Node without a bridge.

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

// ---------------------------------------------------------------------------
// ID3v2 (MP3)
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

const writeMp3 = (bytes: Uint8Array, patch: TagPatch): Uint8Array => {
  const { frames, audioStart, audioEnd } = parseId3(bytes)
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
  const body = concat(...out)
  const tag = concat(ascii('ID3'), new Uint8Array([3, 0, 0]), syncsafeBytes(body.length), body)
  return concat(tag, bytes.subarray(audioStart, audioEnd))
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
      if (patch.lyric !== undefined && key === 'LYRICS') return false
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
    for (const c of vc.comments) {
      const eq = c.indexOf('=')
      if (eq < 0) continue
      if (c.slice(0, eq).toUpperCase() === 'LYRICS') return c.slice(eq + 1)
    }
  }
  return ''
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Apply a tag patch. Returns null for containers without a writer (m4a/aac/ape/ogg/wav). */
export const patchAudioTags = (bytes: Uint8Array, ext: string, patch: TagPatch): Uint8Array | null => {
  const e = (ext || '').toLowerCase()
  if (e === 'mp3') return writeMp3(bytes, patch)
  if (e === 'flac') return writeFlac(bytes, patch)
  return null
}

/** Read embedded lyrics (ID3 USLT / FLAC LYRICS), or '' when absent. */
export const readEmbeddedLyric = (bytes: Uint8Array, ext: string): string => {
  const e = (ext || '').toLowerCase()
  try {
    if (e === 'mp3') return readId3Lyric(bytes)
    if (e === 'flac') return readFlacLyric(bytes)
  } catch {}
  return ''
}

/** True when the container supports native tag embedding in this port. */
export const canWriteEmbeddedTags = (ext: string): boolean => {
  const e = (ext || '').toLowerCase()
  return e === 'mp3' || e === 'flac'
}
