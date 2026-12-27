// Unit tests for the extended container writers in audio-tag-writer.ts:
// Ogg Vorbis / Opus, WAV (ID3 chunk + LIST INFO), M4A/MP4 (iTunes ilst),
// APEv2 (.ape, .mp3 fallback). Pure byte-level tests, no bridge required.
import test from 'node:test'
import assert from 'node:assert/strict'
import { patchAudioTags, readEmbeddedLyric, canWriteEmbeddedTags, oggCrc32 } from '../shims/native/audio-tag-writer.ts'

const enc = new TextEncoder()
const dec = new TextDecoder()
const ascii = (s) => Uint8Array.from(Array.from(s, c => c.charCodeAt(0) & 0xff))
const concat = (...parts) => {
  let total = 0
  for (const p of parts) total += p.length
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const u32be = (n) => new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff])
const u32le = (n) => new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff])
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
const utf16le = (text) => { const out = new Uint8Array(text.length * 2); for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[i * 2] = c & 0xff; out[i * 2 + 1] = (c >> 8) & 0xff } return out }
const b64 = (bytes) => Buffer.from(bytes).toString('base64')
const unb64 = (text) => new Uint8Array(Buffer.from(text, 'base64'))

// ---------------------------------------------------------------------------
// Ogg helpers
// ---------------------------------------------------------------------------
// Independent bit-by-bit reference for the Ogg CRC (poly 0x04c11db7, init 0).
function crcRef(bytes) {
  let crc = 0
  for (const byte of bytes) {
    crc = (crc ^ (byte << 24)) >>> 0
    for (let i = 0; i < 8; i++) crc = (crc & 0x80000000) ? (((crc << 1) >>> 0) ^ 0x04c11db7) >>> 0 : ((crc << 1) >>> 0)
  }
  return crc >>> 0
}
const lacing = (length) => { const out = []; let left = length; while (left >= 255) { out.push(255); left -= 255 } out.push(left); return out }
function makePage({ flags = 0, granule = 0, granuleLo, granuleHi, serial = 0x12345678, seq = 0, segments, payload }) {
  const lo = granuleLo != null ? granuleLo : (granule >>> 0)
  const hi = granuleHi != null ? granuleHi : Math.floor(granule / 4294967296)
  const h = new Uint8Array(27 + segments.length)
  h.set(ascii('OggS'), 0); h[4] = 0; h[5] = flags
  h.set(u32le(lo), 6); h.set(u32le(hi), 10); h.set(u32le(serial), 14); h.set(u32le(seq), 18); h[26] = segments.length
  for (let i = 0; i < segments.length; i++) h[27 + i] = segments[i]
  const page = concat(h, payload)
  const crc = crcRef(page)
  page[22] = crc & 0xff; page[23] = (crc >>> 8) & 0xff; page[24] = (crc >>> 16) & 0xff; page[25] = (crc >>> 24) & 0xff
  return page
}
function lacePackets(packets) {
  const segments = []
  const parts = []
  for (const p of packets) {
    const ls = lacing(p.length)
    let off = 0
    for (const len of ls) { segments.push(len); parts.push(p.subarray(off, off + len)); off += len }
  }
  return { segments, payload: concat(...parts) }
}
function parsePages(bytes) {
  const pages = []
  let pos = 0
  while (pos + 27 <= bytes.length) {
    assert.equal(Buffer.from(bytes.subarray(pos, pos + 4)).toString('latin1'), 'OggS', 'page magic at ' + pos)
    assert.equal(bytes[pos + 4], 0)
    const nseg = bytes[pos + 26]
    const segments = Array.from(bytes.subarray(pos + 27, pos + 27 + nseg))
    let len = 0
    for (const s of segments) len += s
    const start = pos + 27 + nseg
    const raw = bytes.subarray(pos, start + len)
    const stored = le32(bytes, pos + 22)
    const zeroed = raw.slice(); zeroed[22] = 0; zeroed[23] = 0; zeroed[24] = 0; zeroed[25] = 0
    pages.push({
      flags: bytes[pos + 5], granuleLo: le32(bytes, pos + 6), granuleHi: le32(bytes, pos + 10), serial: le32(bytes, pos + 14), seq: le32(bytes, pos + 18),
      segments, payload: bytes.subarray(start, start + len), raw, storedCrc: stored, calcCrc: crcRef(zeroed),
    })
    pos = start + len
  }
  assert.equal(pos, bytes.length, 'pages consume the whole stream')
  return pages
}
function packetsOf(pages) {
  const packets = []
  let current = []
  for (const p of pages) {
    let off = 0
    for (const seg of p.segments) {
      if (seg > 0) current.push(p.payload.subarray(off, off + seg))
      off += seg
      if (seg < 255) { packets.push(concat(...current)); current = [] }
    }
  }
  return packets
}
function vcBody(vendor, comments) {
  const parts = [u32le(enc.encode(vendor).length), enc.encode(vendor), u32le(comments.length)]
  for (const c of comments) { const b = enc.encode(c); parts.push(u32le(b.length), b) }
  return concat(...parts)
}
function parseComments(packet, prefixLen) {
  const out = []
  let p = prefixLen
  const vendorLen = le32(packet, p); p += 4
  const vendor = dec.decode(packet.subarray(p, p + vendorLen)); p += vendorLen
  const count = le32(packet, p); p += 4
  for (let i = 0; i < count; i++) { const len = le32(packet, p); p += 4; out.push(dec.decode(packet.subarray(p, p + len))); p += len }
  return { vendor, comments: out }
}
function buildVorbisStream({ vendor = 'test', comments = [], audio = [{ granule: 44100, payload: enc.encode('audio-one') }, { granule: 88200, payload: enc.encode('audio-two'), eos: true }], setupSize = 300 } = {}) {
  const serial = 0x12345678
  const id = concat(Uint8Array.of(1), ascii('vorbis'), new Uint8Array(23))
  const comment = concat(ascii('\x03vorbis'), vcBody(vendor, comments))
  const setup = concat(Uint8Array.of(5), ascii('vorbis'), new Uint8Array(setupSize).fill(0x2a))
  const pages = []
  pages.push(makePage({ flags: 0x02, granule: 0, serial, seq: 0, ...lacePackets([id]) }))
  pages.push(makePage({ flags: 0, granule: 0, serial, seq: 1, ...lacePackets([comment, setup]) }))
  let seq = 2
  for (const a of audio) {
    pages.push(makePage({ flags: a.eos ? 0x04 : 0, granule: a.granule, serial, seq: seq++, ...lacePackets([a.payload]) }))
  }
  return { bytes: concat(...pages), audioPages: pages.slice(2), idPacket: id, setupPacket: setup }
}
function buildOpusStream({ vendor = 'libopus', comments = [], audio = [{ granule: 48000, payload: enc.encode('opus-audio-1') }, { granule: 96000, payload: enc.encode('opus-audio-2'), eos: true }] } = {}) {
  const serial = 0x0badcafe
  const head = concat(ascii('OpusHead'), new Uint8Array([1, 2, 0, 0, 0x80, 0xbb, 0, 0, 0, 0, 0]))
  const tags = concat(ascii('OpusTags'), vcBody(vendor, comments))
  const pages = []
  pages.push(makePage({ flags: 0x02, granule: 0, serial, seq: 0, ...lacePackets([head]) }))
  pages.push(makePage({ flags: 0, granule: 0, serial, seq: 1, ...lacePackets([tags]) }))
  let seq = 2
  for (const a of audio) pages.push(makePage({ flags: a.eos ? 0x04 : 0, granule: a.granule, serial, seq: seq++, ...lacePackets([a.payload]) }))
  return { bytes: concat(...pages), audioPages: pages.slice(2) }
}
function pictureBlock(pic) {
  const mime = enc.encode(pic.mime)
  return concat(u32be(3), u32be(mime.length), mime, u32be(0), u32be(0), u32be(0), u32be(0), u32be(0), u32be(pic.data.length), pic.data)
}
const COVER_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8])
const LYRICS = '[00:00.00]故事的小黄花\n[00:10.00]从出生那年就飘着'

// ---------------------------------------------------------------------------
// Ogg
// ---------------------------------------------------------------------------
test('Ogg CRC matches the reference implementation and the known check vector', () => {
  assert.equal(oggCrc32(enc.encode('123456789')), 0x89a1897f)
  const sample = new Uint8Array(300).map((_, i) => (i * 37 + 11) & 0xff)
  assert.equal(oggCrc32(sample), crcRef(sample))
})

test('Ogg Vorbis: rewrites comments + METADATA_BLOCK_PICTURE, keeps audio pages and CRCs', () => {
  const original = buildVorbisStream({ vendor: 'test-vendor', comments: ['ENCODER=test', 'TITLE=旧标题', 'ARTIST=旧歌手', 'ALBUM=旧专辑', 'LYRICS=旧歌词', 'REPLAYGAIN_TRACK_GAIN=-3 dB'] })
  const before = parsePages(original.bytes)
  assert.equal(before.length, 4)
  assert.equal(before[2].storedCrc, before[2].calcCrc, 'fixture pages have valid CRCs')

  let out = patchAudioTags(original.bytes, 'ogg', { title: '晴天', artist: '周杰伦', album: '叶惠美', lyric: LYRICS, picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(out)
  const pages = parsePages(out)
  for (const p of pages) assert.equal(p.storedCrc, p.calcCrc, 'CRC recomputed for every page')
  // Header pages: BOS page 0, then comment+setup. Audio pages unchanged byte-for-byte (same seq, payload, granule).
  assert.equal(pages[0].flags & 0x02, 0x02)
  assert.equal(pages[0].seq, 0)
  assert.equal(pages.length, before.length)
  for (let i = 2; i < pages.length; i++) {
    assert.deepEqual(Array.from(pages[i].raw), Array.from(before[i].raw), 'audio page ' + i + ' is byte-identical')
    assert.equal(pages[i].serial, before[i].serial)
  }
  assert.equal(pages[pages.length - 1].flags & 0x04, 0x04, 'EOS kept')
  assert.deepEqual(pages.map(p => p.seq), [0, 1, 2, 3])

  const packets = packetsOf(pages)
  assert.deepEqual(Array.from(packets[0]), Array.from(original.idPacket))
  assert.equal(Buffer.from(packets[1].subarray(0, 7)).toString('latin1'), '\x03vorbis')
  assert.deepEqual(Array.from(packets[2]), Array.from(original.setupPacket), 'setup header preserved')
  const vc = parseComments(packets[1], 7)
  assert.equal(vc.vendor, 'test-vendor')
  assert.ok(vc.comments.includes('ENCODER=test'))
  assert.ok(vc.comments.includes('REPLAYGAIN_TRACK_GAIN=-3 dB'))
  assert.ok(vc.comments.includes('TITLE=晴天'))
  assert.ok(vc.comments.includes('ARTIST=周杰伦'))
  assert.ok(vc.comments.includes('ALBUM=叶惠美'))
  assert.ok(vc.comments.includes('LYRICS=' + LYRICS))
  assert.ok(!vc.comments.some(c => c.startsWith('TITLE=旧')))
  const picComment = vc.comments.find(c => c.startsWith('METADATA_BLOCK_PICTURE='))
  assert.ok(picComment)
  const picBytes = unb64(picComment.slice('METADATA_BLOCK_PICTURE='.length))
  assert.equal(be32(picBytes, 0), 3, 'front cover picture type')
  const mimeLen = be32(picBytes, 4)
  assert.equal(dec.decode(picBytes.subarray(8, 8 + mimeLen)), 'image/png')
  assert.deepEqual(Array.from(picBytes.subarray(picBytes.length - COVER_PNG.length)), Array.from(COVER_PNG))
  assert.equal(readEmbeddedLyric(out, 'ogg'), LYRICS)

  // Metadata-only edit keeps cover/lyrics and still preserves the audio pages.
  out = patchAudioTags(out, 'ogg', { title: '七里香', artist: '周杰伦', album: '七里香' })
  let pages2 = parsePages(out)
  for (let i = 2; i < pages2.length; i++) assert.deepEqual(Array.from(pages2[i].raw), Array.from(before[i].raw))
  let vc2 = parseComments(packetsOf(pages2)[1], 7)
  assert.ok(vc2.comments.includes('TITLE=七里香'))
  assert.ok(vc2.comments.some(c => c.startsWith('METADATA_BLOCK_PICTURE=')))
  assert.ok(vc2.comments.includes('LYRICS=' + LYRICS))
  assert.equal(readEmbeddedLyric(out, 'ogg'), LYRICS)

  // Removing cover/lyrics drops those comments only.
  out = patchAudioTags(out, 'ogg', { picture: null, lyric: null })
  vc2 = parseComments(packetsOf(parsePages(out))[1], 7)
  assert.ok(!vc2.comments.some(c => c.startsWith('METADATA_BLOCK_PICTURE=')))
  assert.ok(!vc2.comments.some(c => c.startsWith('LYRICS=')))
  assert.ok(vc2.comments.includes('TITLE=七里香'))
  assert.equal(readEmbeddedLyric(out, 'ogg'), '')
})

test('Ogg Vorbis: a large cover spans several comment pages with continuation flags and -1 granule', () => {
  const cover = new Uint8Array(150 * 1024)
  for (let i = 0; i < cover.length; i++) cover[i] = (i * 31 + 7) & 0xff
  const original = buildVorbisStream({ comments: ['TITLE=old'] })
  const before = parsePages(original.bytes)
  const out = patchAudioTags(original.bytes, 'ogg', { title: '大封面', lyric: LYRICS, picture: { mime: 'image/jpeg', data: cover } })
  assert.ok(out)
  const pages = parsePages(out)
  const audioStart = pages.length - original.audioPages.length
  assert.ok(audioStart > 2, 'comment header now occupies ' + (audioStart - 1) + ' pages')
  for (const p of pages) assert.equal(p.storedCrc, p.calcCrc)
  // Continuation pages carry 0x01 and granule -1 until the page where a packet ends.
  assert.equal(pages[0].flags & 0x02, 0x02)
  assert.equal(pages[0].flags & 0x01, 0)
  let continuedPages = 0
  let openGranulePages = 0
  for (let i = 1; i < audioStart; i++) {
    if (pages[i].flags & 0x01) continuedPages++
    // Pages on which no packet ends carry granule -1 (0xffff...).
    if (pages[i].granuleLo === 0xffffffff && pages[i].granuleHi === 0xffffffff) openGranulePages++
  }
  assert.ok(continuedPages >= 2, 'cover packet spans pages: ' + continuedPages + ' continuation pages')
  assert.ok(openGranulePages >= 1, 'pages with no packet end carry granule -1: ' + openGranulePages)
  assert.equal(pages[1].flags & 0x01, 0, 'first comment page starts a packet')
  assert.equal(pages[1].granuleLo, 0xffffffff)
  assert.equal(pages[audioStart - 1].granuleLo, 0, 'last header page completes the setup packet')
  assert.equal(pages[audioStart - 1].granuleHi, 0)
  // Sequence numbers are contiguous and audio pages keep payload/granule/flags.
  assert.deepEqual(pages.map(p => p.seq), pages.map((_, i) => i))
  for (let i = audioStart; i < pages.length; i++) {
    const src = before[i - audioStart + 2]
    assert.deepEqual(Array.from(pages[i].payload), Array.from(src.payload))
    assert.equal(pages[i].granuleLo, src.granuleLo)
    assert.equal(pages[i].granuleHi, src.granuleHi)
    assert.equal(pages[i].flags, src.flags)
  }
  assert.equal(pages[pages.length - 1].flags & 0x04, 0x04)
  const packets = packetsOf(pages)
  const vc = parseComments(packets[1], 7)
  assert.equal(vc.vendor, 'test')
  assert.ok(vc.comments.includes('TITLE=大封面'))
  const picBytes = unb64(vc.comments.find(c => c.startsWith('METADATA_BLOCK_PICTURE=')).slice('METADATA_BLOCK_PICTURE='.length))
  assert.equal(picBytes.length, pictureBlock({ mime: 'image/jpeg', data: cover }).length)
  assert.ok(Buffer.from(picBytes.subarray(picBytes.length - cover.length)).equals(Buffer.from(cover)), 'cover bytes round-trip')
  const picHead = pictureBlock({ mime: 'image/jpeg', data: cover })
  assert.ok(Buffer.from(picBytes.subarray(0, 32)).equals(Buffer.from(picHead.subarray(0, 32))), 'picture block header (type 3 / mime / sizes)')
  assert.deepEqual(Array.from(packets[2]), Array.from(original.setupPacket))
  assert.equal(readEmbeddedLyric(out, 'ogg'), LYRICS)
})

test('Ogg Opus: rewrites OpusTags comments, keeps OpusHead and audio pages', () => {
  const original = buildOpusStream({ vendor: 'libopus 1.3', comments: ['ENCODER=opusenc', 'TITLE=old', 'ARTIST=old'] })
  const before = parsePages(original.bytes)
  const out = patchAudioTags(original.bytes, 'opus', { title: '夜曲', artist: '周杰伦', album: '十一月的萧邦', lyric: LYRICS, picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(out)
  const pages = parsePages(out)
  for (const p of pages) assert.equal(p.storedCrc, p.calcCrc)
  assert.equal(pages.length, before.length)
  assert.equal(pages[0].serial, 0x0badcafe)
  assert.deepEqual(Array.from(pages[0].payload), Array.from(before[0].payload))
  for (let i = 2; i < pages.length; i++) assert.deepEqual(Array.from(pages[i].raw), Array.from(before[i].raw), 'opus audio page unchanged')
  const packets = packetsOf(pages)
  assert.equal(Buffer.from(packets[1].subarray(0, 8)).toString('latin1'), 'OpusTags')
  const vc = parseComments(packets[1], 8)
  assert.equal(vc.vendor, 'libopus 1.3')
  assert.ok(vc.comments.includes('ENCODER=opusenc'))
  assert.ok(vc.comments.includes('TITLE=夜曲') && vc.comments.includes('ARTIST=周杰伦') && vc.comments.includes('ALBUM=十一月的萧邦'))
  assert.ok(vc.comments.includes('LYRICS=' + LYRICS))
  assert.ok(vc.comments.some(c => c.startsWith('METADATA_BLOCK_PICTURE=')))
  assert.equal(readEmbeddedLyric(out, 'opus'), LYRICS)
  // Opus comments can also be read/written through the .ogg extension.
  assert.equal(readEmbeddedLyric(out, 'ogg'), LYRICS)
  assert.ok(patchAudioTags(out, 'ogg', { title: 'x' }))
  // A metadata-only patch keeps the cover.
  const out2 = patchAudioTags(out, 'opus', { album: '范特西' })
  const vc2 = parseComments(packetsOf(parsePages(out2))[1], 8)
  assert.ok(vc2.comments.includes('ALBUM=范特西') && vc2.comments.some(c => c.startsWith('METADATA_BLOCK_PICTURE=')))
})

test('Ogg: unsupported layouts are left untouched', () => {
  assert.equal(patchAudioTags(new Uint8Array([1, 2, 3, 4]), 'ogg', { title: 'x' }), null)
  assert.equal(readEmbeddedLyric(new Uint8Array([1, 2, 3, 4]), 'ogg'), '')
  // Multiplexed / chained streams (different serial) are refused.
  const original = buildVorbisStream({ comments: ['TITLE=old'] })
  const pages = parsePages(original.bytes)
  const chained = concat(pages[0].raw, pages[1].raw, makePage({ flags: 0x02, granule: 0, serial: 0x99999999, seq: 0, ...lacePackets([enc.encode('other')]) }))
  assert.equal(patchAudioTags(chained, 'ogg', { title: 'x' }), null)
})

// ---------------------------------------------------------------------------
// WAV helpers + tests
// ---------------------------------------------------------------------------
function riffChunk(id, data) { return concat(ascii(id), u32le(data.length), data, data.length & 1 ? new Uint8Array(1) : new Uint8Array(0)) }
function infoChunk(items) {
  const parts = [ascii('INFO')]
  for (const [id, text] of items) { const v = concat(enc.encode(text), new Uint8Array(1)); parts.push(ascii(id), u32le(v.length), v, v.length & 1 ? new Uint8Array(1) : new Uint8Array(0)) }
  return riffChunk('LIST', concat(...parts))
}
const FMT = new Uint8Array([1, 0, 2, 0, 0x44, 0xac, 0, 0, 0x10, 0xb1, 2, 0, 4, 0, 16, 0])
function buildWav({ data = enc.encode('pcm-data-odd!'), info = null } = {}) {
  const chunks = [riffChunk('fmt ', FMT)]
  if (info) chunks.push(infoChunk(info))
  chunks.push(riffChunk('data', data))
  const body = concat(...chunks)
  return concat(ascii('RIFF'), u32le(4 + body.length), ascii('WAVE'), body)
}
function riffChunks(bytes) {
  assert.equal(Buffer.from(bytes.subarray(0, 4)).toString('latin1'), 'RIFF')
  assert.equal(Buffer.from(bytes.subarray(8, 12)).toString('latin1'), 'WAVE')
  assert.equal(le32(bytes, 4), bytes.length - 8, 'RIFF size covers the file')
  const chunks = []
  let pos = 12
  while (pos + 8 <= bytes.length) {
    const id = Buffer.from(bytes.subarray(pos, pos + 4)).toString('latin1')
    const size = le32(bytes, pos + 4)
    const start = pos + 8
    assert.ok(start + size <= bytes.length, 'chunk ' + id + ' fits')
    chunks.push({ id, size, data: bytes.subarray(start, start + size) })
    pos = start + size + (size & 1)
  }
  assert.equal(pos, bytes.length, 'chunks consume the file')
  return chunks
}
function parseInfoItems(listData) {
  assert.equal(Buffer.from(listData.subarray(0, 4)).toString('latin1'), 'INFO')
  const items = []
  let pos = 4
  while (pos + 8 <= listData.length) {
    const id = Buffer.from(listData.subarray(pos, pos + 4)).toString('latin1')
    const size = le32(listData, pos + 4)
    let end = size
    while (end > 0 && listData[pos + 8 + end - 1] === 0) end--
    items.push({ id, text: dec.decode(listData.subarray(pos + 8, pos + 8 + end)) })
    pos += 8 + size + (size & 1)
  }
  return items
}
function id3Frames(tag) {
  assert.equal(Buffer.from(tag.subarray(0, 3)).toString('latin1'), 'ID3')
  assert.equal(tag[3], 3)
  const size = ((tag[6] & 0x7f) << 21) | ((tag[7] & 0x7f) << 14) | ((tag[8] & 0x7f) << 7) | (tag[9] & 0x7f)
  assert.equal(10 + size, tag.length, 'ID3 size matches its chunk')
  const frames = {}
  let pos = 10
  while (pos + 10 <= tag.length) {
    const id = Buffer.from(tag.subarray(pos, pos + 4)).toString('latin1')
    const len = be32(tag, pos + 4)
    frames[id] = tag.subarray(pos + 10, pos + 10 + len)
    pos += 10 + len
  }
  assert.equal(pos, tag.length)
  return frames
}
const id3Text = (body) => { assert.equal(body[0], 1); assert.deepEqual([body[1], body[2]], [0xff, 0xfe]); return new TextDecoder('utf-16le').decode(body.subarray(3)) }

test('WAV: writes ID3 chunk (title/artist/album/cover/lyrics) and LIST INFO, keeps fmt/data chunks', () => {
  const pcm = new Uint8Array(41).map((_, i) => (i * 7 + 1) & 0xff) // odd length -> pad byte
  const original = buildWav({ data: pcm, info: [['INAM', 'Old title'], ['ICMT', 'keep me']] })
  let out = patchAudioTags(original, 'wav', { title: '晴天', artist: '周杰伦', album: '叶惠美', lyric: LYRICS, picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(out)
  let chunks = riffChunks(out)
  assert.deepEqual(chunks.map(c => c.id), ['fmt ', 'LIST', 'data', 'id3 '])
  assert.deepEqual(Array.from(chunks.find(c => c.id === 'fmt ').data), Array.from(FMT))
  assert.deepEqual(Array.from(chunks.find(c => c.id === 'data').data), Array.from(pcm), 'PCM data preserved')
  const info = parseInfoItems(chunks.find(c => c.id === 'LIST').data)
  assert.deepEqual(info.find(i => i.id === 'INAM').text, '晴天')
  assert.deepEqual(info.find(i => i.id === 'IART').text, '周杰伦')
  assert.deepEqual(info.find(i => i.id === 'IPRD').text, '叶惠美')
  assert.equal(info.find(i => i.id === 'ICMT').text, 'keep me', 'unrelated INFO items kept')
  let frames = id3Frames(chunks.find(c => c.id === 'id3 ').data)
  assert.equal(id3Text(frames.TIT2), '晴天')
  assert.equal(id3Text(frames.TPE1), '周杰伦')
  assert.equal(id3Text(frames.TALB), '叶惠美')
  assert.ok(frames.APIC && frames.USLT)
  assert.equal(Buffer.from(frames.APIC.subarray(1, 10)).toString('latin1'), 'image/png')
  assert.deepEqual(Array.from(frames.APIC.subarray(frames.APIC.length - COVER_PNG.length)), Array.from(COVER_PNG))
  assert.equal(readEmbeddedLyric(out, 'wav'), LYRICS)

  // Metadata-only edit: cover/lyrics kept, INFO updated.
  out = patchAudioTags(out, 'wav', { title: '七里香', artist: '周杰伦', album: '七里香' })
  chunks = riffChunks(out)
  frames = id3Frames(chunks.find(c => c.id === 'id3 ').data)
  assert.equal(id3Text(frames.TIT2), '七里香')
  assert.ok(frames.APIC && frames.USLT)
  assert.equal(readEmbeddedLyric(out, 'wav'), LYRICS)
  assert.equal(parseInfoItems(chunks.find(c => c.id === 'LIST').data).find(i => i.id === 'INAM').text, '七里香')

  // Removing cover/lyrics and clearing a field: APIC/USLT gone, INAM removed.
  out = patchAudioTags(out, 'wav', { title: '', picture: null, lyric: null })
  chunks = riffChunks(out)
  frames = id3Frames(chunks.find(c => c.id === 'id3 ').data)
  assert.equal(frames.APIC, undefined)
  assert.equal(frames.USLT, undefined)
  assert.equal(frames.TIT2, undefined)
  assert.ok(!parseInfoItems(chunks.find(c => c.id === 'LIST').data).some(i => i.id === 'INAM'))
  assert.equal(readEmbeddedLyric(out, 'wav'), '')
  assert.deepEqual(Array.from(chunks.find(c => c.id === 'data').data), Array.from(pcm))
})

test('WAV: creates LIST INFO when absent and refuses non-WAV bytes', () => {
  const original = buildWav({ info: null })
  const out = patchAudioTags(original, 'wav', { title: '新歌', artist: '歌手', album: '专辑' })
  assert.ok(out)
  const chunks = riffChunks(out)
  assert.deepEqual(chunks.map(c => c.id), ['fmt ', 'data', 'LIST', 'id3 '])
  const info = parseInfoItems(chunks.find(c => c.id === 'LIST').data)
  assert.equal(info.find(i => i.id === 'INAM').text, '新歌')
  assert.equal(readEmbeddedLyric(out, 'wav'), '')
  assert.equal(patchAudioTags(new Uint8Array([1, 2, 3, 4]), 'wav', { title: 'x' }), null)
  // RIFF/WAVE without fmt is not a valid WAV for us.
  assert.equal(patchAudioTags(concat(ascii('RIFF'), u32le(4), ascii('WAVE')), 'wav', { title: 'x' }), null)
})

// ---------------------------------------------------------------------------
// MP4 / M4A helpers + tests
// ---------------------------------------------------------------------------
function mp4Box(type, ...parts) { const body = concat(...parts); return concat(u32be(8 + body.length), ascii(type), body) }
function mp4Data(kind, payload) { return mp4Box('data', u32be(kind), u32be(0), payload) }
function mp4Text(type, text) { return mp4Box(type, mp4Data(1, enc.encode(text))) }
const MP4_HDLR = () => mp4Box('hdlr', new Uint8Array(8), ascii('mdir'), ascii('appl'), new Uint8Array(9))
function mp4Boxes(bytes, start, end) {
  const boxes = []
  let pos = start
  while (pos + 8 <= end) {
    let size = be32(bytes, pos)
    const type = Buffer.from(bytes.subarray(pos + 4, pos + 8)).toString('latin1')
    let header = 8
    if (size === 1) { size = be32(bytes, pos + 8) * 4294967296 + be32(bytes, pos + 12); header = 16 }
    if (size < header || pos + size > end) break
    boxes.push({ type, start: pos, size, dataStart: pos + header, dataEnd: pos + size })
    pos += size
  }
  return boxes
}
function findStcoEntry(bytes) {
  const moov = mp4Boxes(bytes, 0, bytes.length).find(b => b.type === 'moov')
  const walk = (start, end) => {
    for (const b of mp4Boxes(bytes, start, end)) {
      if (b.type === 'stco') return b.dataStart + 8
      if (['trak', 'mdia', 'minf', 'stbl', 'udta'].includes(b.type)) { const r = walk(b.dataStart, b.dataEnd); if (r != null) return r }
    }
    return null
  }
  return walk(moov.dataStart, moov.dataEnd)
}
const MP4_AUDIO = new Uint8Array(96).map((_, i) => (i * 13 + 5) & 0xff)
function buildM4a({ moovFirst = true, withMeta = true, audio = MP4_AUDIO } = {}) {
  const ftyp = mp4Box('ftyp', ascii('M4A '), u32be(0), ascii('isom'), ascii('mp42'))
  const trak = mp4Box('trak', mp4Box('mdia', mp4Box('minf', mp4Box('stbl', mp4Box('stco', u32be(0), u32be(1), u32be(0))))))
  let moov
  if (withMeta) {
    const ilst = mp4Box('ilst',
      mp4Text('\u00a9too', 'old encoder'),
      mp4Text('\u00a9nam', 'Old title'),
      mp4Box('trkn', mp4Data(0, new Uint8Array([0, 0, 0, 1, 0, 2, 0, 0]))),
    )
    moov = mp4Box('moov', trak, mp4Box('udta', mp4Box('meta', new Uint8Array(4), MP4_HDLR(), ilst)))
  } else {
    moov = mp4Box('moov', trak)
  }
  const mdat = mp4Box('mdat', audio)
  const out = moovFirst ? concat(ftyp, moov, mdat) : concat(ftyp, mdat, moov)
  const mdatStart = moovFirst ? ftyp.length + moov.length : ftyp.length
  const entry = findStcoEntry(out)
  assert.ok(entry != null)
  out.set(u32be(mdatStart + 8), entry)
  return out
}
function readM4a(bytes) {
  const top = mp4Boxes(bytes, 0, bytes.length)
  const moov = top.find(b => b.type === 'moov')
  const mdat = top.find(b => b.type === 'mdat')
  const items = []
  for (const c of mp4Boxes(bytes, moov.dataStart, moov.dataEnd)) {
    const metas = []
    if (c.type === 'udta') { for (const u of mp4Boxes(bytes, c.dataStart, c.dataEnd)) if (u.type === 'meta') metas.push(u) }
    else if (c.type === 'meta') metas.push(c)
    for (const meta of metas) {
      for (const m of mp4Boxes(bytes, meta.dataStart + 4, meta.dataEnd)) {
        if (m.type !== 'ilst') continue
        for (const it of mp4Boxes(bytes, m.dataStart, m.dataEnd)) {
          const atoms = []
          for (const d of mp4Boxes(bytes, it.dataStart, it.dataEnd)) {
            if (d.type !== 'data') continue
            atoms.push({ kind: be32(bytes, d.dataStart), payload: bytes.subarray(d.dataStart + 8, d.dataEnd) })
          }
          items.push({ type: it.type, atoms })
        }
      }
    }
  }
  const entry = findStcoEntry(bytes)
  return { top, moov, mdat, items, stcoEntry: entry, stcoOffset: entry != null ? be32(bytes, entry) : null }
}

test('M4A (moov before mdat): writes iTunes ilst, shifts stco offsets and keeps mdat audio', () => {
  const original = buildM4a({ moovFirst: true })
  const before = readM4a(original)
  assert.equal(before.stcoOffset, before.mdat.dataStart)
  assert.deepEqual(Array.from(original.subarray(before.stcoOffset, before.stcoOffset + MP4_AUDIO.length)), Array.from(MP4_AUDIO))

  let out = patchAudioTags(original, 'm4a', { title: '晴天', artist: '周杰伦', album: '叶惠美', lyric: LYRICS, picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(out)
  let m = readM4a(out)
  assert.deepEqual(m.top.map(b => b.type), ['ftyp', 'moov', 'mdat'])
  assert.deepEqual(Array.from(out.subarray(m.mdat.dataStart, m.mdat.dataEnd)), Array.from(MP4_AUDIO), 'mdat payload untouched')
  assert.equal(m.stcoOffset, m.mdat.dataStart, 'stco points at the shifted mdat payload')
  assert.deepEqual(Array.from(out.subarray(m.stcoOffset, m.stcoOffset + MP4_AUDIO.length)), Array.from(MP4_AUDIO))
  const item = (type) => m.items.filter(i => i.type === type)
  assert.equal(item('\u00a9nam').length, 1)
  assert.equal(dec.decode(item('\u00a9nam')[0].atoms[0].payload), '晴天')
  assert.equal(item('\u00a9nam')[0].atoms[0].kind, 1)
  assert.equal(dec.decode(item('\u00a9ART')[0].atoms[0].payload), '周杰伦')
  assert.equal(dec.decode(item('\u00a9alb')[0].atoms[0].payload), '叶惠美')
  assert.equal(dec.decode(item('\u00a9lyr')[0].atoms[0].payload), LYRICS)
  assert.equal(item('covr')[0].atoms[0].kind, 14)
  assert.deepEqual(Array.from(item('covr')[0].atoms[0].payload), Array.from(COVER_PNG))
  assert.equal(dec.decode(item('\u00a9too')[0].atoms[0].payload), 'old encoder', 'unrelated items kept')
  assert.deepEqual(Array.from(item('trkn')[0].atoms[0].payload), [0, 0, 0, 1, 0, 2, 0, 0])
  assert.ok(!m.items.some(i => i.type === '\u00a9nam' && dec.decode(i.atoms[0].payload) === 'Old title'))
  assert.equal(readEmbeddedLyric(out, 'm4a'), LYRICS)

  // Metadata-only edit keeps cover/lyrics; stco still valid.
  out = patchAudioTags(out, 'm4a', { title: '七里香', artist: '周杰伦', album: '七里香' })
  m = readM4a(out)
  assert.equal(m.stcoOffset, m.mdat.dataStart)
  assert.deepEqual(Array.from(out.subarray(m.stcoOffset, m.stcoOffset + MP4_AUDIO.length)), Array.from(MP4_AUDIO))
  assert.equal(dec.decode(m.items.find(i => i.type === '\u00a9nam').atoms[0].payload), '七里香')
  assert.ok(m.items.some(i => i.type === 'covr') && m.items.some(i => i.type === '\u00a9lyr'))
  assert.equal(readEmbeddedLyric(out, 'm4a'), LYRICS)

  // Removing cover/lyrics drops covr/©lyr; title '' removes ©nam.
  out = patchAudioTags(out, 'm4a', { title: '', picture: null, lyric: null })
  m = readM4a(out)
  assert.ok(!m.items.some(i => i.type === 'covr'))
  assert.ok(!m.items.some(i => i.type === '\u00a9lyr'))
  assert.ok(!m.items.some(i => i.type === '\u00a9nam'))
  assert.equal(readEmbeddedLyric(out, 'm4a'), '')
  assert.equal(m.stcoOffset, m.mdat.dataStart)
})

test('M4A (moov after mdat): stco offsets stay absolute and point at unchanged mdat', () => {
  const original = buildM4a({ moovFirst: false })
  const before = readM4a(original)
  assert.equal(before.stcoOffset, before.mdat.dataStart)
  const out = patchAudioTags(original, 'm4a', { title: '夜曲', artist: '周杰伦', album: '十一月的萧邦', lyric: LYRICS, picture: { mime: 'image/jpeg', data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]) } })
  assert.ok(out)
  const m = readM4a(out)
  assert.deepEqual(m.top.map(b => b.type), ['ftyp', 'mdat', 'moov'])
  assert.equal(m.mdat.start, before.mdat.start, 'mdat stays at the same position')
  assert.equal(m.stcoOffset, before.mdat.dataStart, 'offsets before moov are unchanged')
  assert.deepEqual(Array.from(out.subarray(m.stcoOffset, m.stcoOffset + MP4_AUDIO.length)), Array.from(MP4_AUDIO))
  assert.equal(dec.decode(m.items.find(i => i.type === '\u00a9nam').atoms[0].payload), '夜曲')
  assert.equal(m.items.find(i => i.type === 'covr').atoms[0].kind, 13)
  assert.equal(readEmbeddedLyric(out, 'm4a'), LYRICS)
})

test('M4A: creates udta/meta/ilst when absent; .aac with MP4 container works; raw ADTS is refused', () => {
  const bare = buildM4a({ moovFirst: true, withMeta: false })
  const out = patchAudioTags(bare, 'm4a', { title: '新歌', artist: '歌手', album: '专辑', lyric: '歌词', picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(out)
  const m = readM4a(out)
  assert.equal(m.stcoOffset, m.mdat.dataStart)
  assert.deepEqual(Array.from(out.subarray(m.stcoOffset, m.stcoOffset + MP4_AUDIO.length)), Array.from(MP4_AUDIO))
  assert.equal(dec.decode(m.items.find(i => i.type === '\u00a9nam').atoms[0].payload), '新歌')
  assert.equal(readEmbeddedLyric(out, 'm4a'), '歌词')
  // MP4-wrapped AAC uses the same ilst writer/reader.
  const wrapped = patchAudioTags(bare, 'aac', { title: 'AAC 标题', artist: '歌手' })
  assert.ok(wrapped)
  assert.equal(readEmbeddedLyric(patchAudioTags(wrapped, 'aac', { lyric: 'aac 歌词' }), 'aac'), 'aac 歌词')
  // Raw ADTS AAC: no container, no tag -> null / '' (caller falls back to an .lrc sidecar).
  const adts = new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0, 0x1f, 0xfc, 1, 2, 3, 4, 5])
  assert.equal(patchAudioTags(adts, 'aac', { title: 'x' }), null)
  assert.equal(readEmbeddedLyric(adts, 'aac'), '')
  assert.equal(patchAudioTags(new Uint8Array([1, 2, 3, 4]), 'm4a', { title: 'x' }), null)
})

// ---------------------------------------------------------------------------
// APEv2 helpers + tests
// ---------------------------------------------------------------------------
function apeItem(key, value, flags = 0) { return concat(u32le(value.length), u32le(flags), ascii(key), new Uint8Array(1), value) }
function buildApe(items, hasHeader = true) {
  const body = concat(...items.map(i => apeItem(i.key, i.value, i.flags || 0)))
  const tagSize = body.length + 32
  const header = hasHeader ? concat(ascii('APETAGEX'), u32le(2000), u32le(tagSize), u32le(items.length), u32le(0xa0000000), new Uint8Array(8)) : new Uint8Array(0)
  const footer = concat(ascii('APETAGEX'), u32le(2000), u32le(tagSize), u32le(items.length), u32le(hasHeader ? 0x80000000 : 0), new Uint8Array(8))
  return concat(header, body, footer)
}
function readApe(bytes) {
  let end = bytes.length
  let trailing = new Uint8Array(0)
  if (end >= 128 && Buffer.from(bytes.subarray(end - 128, end - 125)).toString('latin1') === 'TAG') { end -= 128; trailing = bytes.subarray(end) }
  const footer = end - 32
  assert.equal(Buffer.from(bytes.subarray(footer, footer + 8)).toString('latin1'), 'APETAGEX')
  const tagSize = le32(bytes, footer + 12)
  const count = le32(bytes, footer + 16)
  const flags = le32(bytes, footer + 20)
  const hasHeader = (flags & 0x80000000) !== 0
  const tagStart = end - tagSize - (hasHeader ? 32 : 0)
  assert.equal(Buffer.from(bytes.subarray(tagStart, tagStart + 8)).toString('latin1'), 'APETAGEX', 'header present')
  assert.equal(le32(bytes, tagStart + 20), 0xa0000000, 'header flags: has header + is header')
  const items = {}
  let pos = tagStart + (hasHeader ? 32 : 0)
  for (let i = 0; i < count; i++) {
    const size = le32(bytes, pos); const itemFlags = le32(bytes, pos + 4); pos += 8
    let keyEnd = pos; while (bytes[keyEnd] !== 0) keyEnd++
    const key = Buffer.from(bytes.subarray(pos, keyEnd)).toString('latin1'); pos = keyEnd + 1
    items[key] = { flags: itemFlags, value: bytes.subarray(pos, pos + size) }
    pos += size
  }
  assert.equal(pos, footer)
  return { audio: bytes.subarray(0, tagStart), trailing, items, tagSize }
}
const APE_AUDIO = concat(ascii('MAC '), new Uint8Array(200).map((_, i) => (i * 11 + 3) & 0xff))
const APE_COVER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6, 5, 4])

test('APEv2 (.ape): rewrites items, cover art and lyrics, keeps audio + unknown items', () => {
  const original = concat(APE_AUDIO, buildApe([
    { key: 'Title', value: enc.encode('Old title') },
    { key: 'ReplayGain', value: enc.encode('-6.5 dB') },
    { key: 'Cover Art (Front)', flags: 2, value: concat(enc.encode('old.jpg'), new Uint8Array(1), new Uint8Array([1, 2, 3])) },
  ]))
  let out = patchAudioTags(original, 'ape', { title: '晴天', artist: '周杰伦', album: '叶惠美', lyric: LYRICS, picture: { mime: 'image/jpeg', data: APE_COVER } })
  assert.ok(out)
  let a = readApe(out)
  assert.deepEqual(Array.from(a.audio), Array.from(APE_AUDIO), 'audio before the tag preserved')
  assert.equal(dec.decode(a.items.Title.value), '晴天')
  assert.equal(dec.decode(a.items.Artist.value), '周杰伦')
  assert.equal(dec.decode(a.items.Album.value), '叶惠美')
  assert.equal(dec.decode(a.items.Lyrics.value), LYRICS)
  assert.equal(a.items.Lyrics.flags, 0, 'Lyrics is a UTF-8 text item')
  assert.equal(dec.decode(a.items.ReplayGain.value), '-6.5 dB', 'unknown items kept')
  assert.equal(a.items['Cover Art (Front)'].flags, 2, 'cover is a binary item')
  const coverValue = a.items['Cover Art (Front)'].value
  assert.equal(dec.decode(coverValue.subarray(0, 9)), 'cover.jpg')
  assert.equal(coverValue[9], 0)
  assert.deepEqual(Array.from(coverValue.subarray(10)), Array.from(APE_COVER))
  assert.equal(readEmbeddedLyric(out, 'ape'), LYRICS)

  // Metadata-only edit keeps cover/lyrics.
  out = patchAudioTags(out, 'ape', { title: '七里香', artist: '周杰伦', album: '七里香' })
  a = readApe(out)
  assert.equal(dec.decode(a.items.Title.value), '七里香')
  assert.ok(a.items['Cover Art (Front)'])
  assert.equal(dec.decode(a.items.Lyrics.value), LYRICS)
  assert.equal(readEmbeddedLyric(out, 'ape'), LYRICS)

  // Remove cover/lyrics: front cover + Lyrics dropped, other items kept.
  out = patchAudioTags(out, 'ape', { picture: null, lyric: null })
  a = readApe(out)
  assert.equal(a.items['Cover Art (Front)'], undefined)
  assert.equal(a.items.Lyrics, undefined)
  assert.ok(a.items.Title && a.items.ReplayGain)
  assert.equal(readEmbeddedLyric(out, 'ape'), '')
  assert.deepEqual(Array.from(a.audio), Array.from(APE_AUDIO))
})

test('APEv2: adds a tag to untagged .ape, preserves a trailing ID3v1 block, .mp3 fallback', () => {
  const fresh = patchAudioTags(APE_AUDIO, 'ape', { title: '新歌', artist: '歌手', picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(fresh)
  const a = readApe(fresh)
  assert.deepEqual(Array.from(a.audio), Array.from(APE_AUDIO))
  assert.equal(dec.decode(a.items.Title.value), '新歌')
  assert.equal(dec.decode(a.items['Cover Art (Front)'].value.subarray(0, 9)), 'cover.png')
  assert.deepEqual(Array.from(a.items['Cover Art (Front)'].value.subarray(10)), Array.from(COVER_PNG))

  // ID3v1 block after the APE tag (some taggers write it there) is preserved verbatim.
  const v1 = new Uint8Array(128); v1.set(ascii('TAG'), 0); v1.set(ascii('V1 title'), 3)
  const withV1 = concat(APE_AUDIO, buildApe([{ key: 'Title', value: enc.encode('old') }]), v1)
  const patched = patchAudioTags(withV1, 'ape', { title: '带 ID3v1', lyric: 'ape lyric' })
  const av = readApe(patched)
  assert.deepEqual(Array.from(av.trailing), Array.from(v1), 'trailing ID3v1 kept')
  assert.equal(dec.decode(av.items.Title.value), '带 ID3v1')
  assert.equal(readEmbeddedLyric(patched, 'ape'), 'ape lyric')
  assert.deepEqual(Array.from(av.audio), Array.from(APE_AUDIO))

  // MP3 with an APEv2 tag at the end: writeMp3 preserves the tag; lyrics read back from it.
  const mp3Audio = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4, 5, 6, 7, 8])
  const mp3WithApe = concat(mp3Audio, buildApe([{ key: 'Title', value: enc.encode('Ape on mp3') }, { key: 'Lyrics', value: enc.encode('mp3-ape-lyric') }]))
  assert.equal(readEmbeddedLyric(mp3WithApe, 'mp3'), 'mp3-ape-lyric')
  const patchedMp3 = patchAudioTags(mp3WithApe, 'mp3', { title: 'ID3 标题' })
  assert.ok(patchedMp3)
  assert.equal(readEmbeddedLyric(patchedMp3, 'mp3'), 'mp3-ape-lyric', 'APE lyrics still readable when no USLT is present')
  const frames = id3Frames(patchedMp3.subarray(0, 10 + (((patchedMp3[6] & 0x7f) << 21) | ((patchedMp3[7] & 0x7f) << 14) | ((patchedMp3[8] & 0x7f) << 7) | (patchedMp3[9] & 0x7f))))
  assert.equal(id3Text(frames.TIT2), 'ID3 标题')
  assert.deepEqual(Array.from(patchedMp3.subarray(patchedMp3.length - (buildApe([{ key: 'Title', value: enc.encode('Ape on mp3') }, { key: 'Lyrics', value: enc.encode('mp3-ape-lyric') }]).length))), Array.from(buildApe([{ key: 'Title', value: enc.encode('Ape on mp3') }, { key: 'Lyrics', value: enc.encode('mp3-ape-lyric') }])))
})

test('canWriteEmbeddedTags covers the supported containers and excludes the rest', () => {
  for (const ext of ['mp3', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'aac', 'm4b', 'm4r', 'ape', 'MP3', 'Flac']) assert.equal(canWriteEmbeddedTags(ext), true, ext)
  for (const ext of ['wma', 'mka', 'mp4', 'txt', '', 'm4p']) assert.equal(canWriteEmbeddedTags(ext), false, ext)
})
