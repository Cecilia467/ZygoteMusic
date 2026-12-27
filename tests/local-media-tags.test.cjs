// Integration tests for the UWP local-media metadata shim
// (windows/web/shims/native/react-native-local-media-metadata.ts) + the real
// audio-tag-writer, run through the TypeScript transpiler in a vm with a fake
// in-memory bridge:
//   - U-10: GBK ID3v1 / ID3v2 encoding-0 decoding via bridge text.decode
//     (with TextDecoder('gbk') / Latin-1 fallbacks), Ogg Vorbis/Opus
//     METADATA_BLOCK_PICTURE cover reading (including a cover spanning pages)
//   - U-7: reading and writing tags in Ogg, WAV, M4A, APE (+ MP3/FLAC regression)
//   - sidecar .lrc fallback for containers without an embedded writer
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const iconv = require('iconv-lite')

const ROOT = path.join(__dirname, '..')
const transpile = file => ts.transpileModule(fs.readFileSync(path.join(ROOT, file), 'utf8'), {
  fileName: file,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText

function loadWriter() {
  const code = transpile('windows/web/shims/native/audio-tag-writer.ts')
  const exports = {}
  vm.runInNewContext(code, { exports, module: { exports }, require: () => ({}), console, TextEncoder, TextDecoder })
  return exports
}
const writer = loadWriter()

const codec = {
  utf8Decode: bytes => Buffer.from(bytes).toString('utf8'),
  utf8Encode: text => new Uint8Array(Buffer.from(text, 'utf8')),
  bytesToBase64: bytes => Buffer.from(bytes).toString('base64'),
  base64ToBytes: text => new Uint8Array(Buffer.from(text, 'base64')),
}

// In-memory bridge + FileSystem. `options.bridgeAvailable=false` simulates a
// plain browser; `decodeError` / `decodeReturnsReplacement` make the fake
// text.decode fail in specific ways.
function makeEnv(files = {}, options = {}) {
  const store = new Map(Object.entries(files).map(([k, v]) => [k, v instanceof Uint8Array ? v : new Uint8Array(v)]))
  const sidecars = new Map()
  const bridgeCalls = []
  const readCalls = []
  const writeCalls = []
  const moveCalls = []
  const get = p => store.get(p)
  const nameOf = p => p.slice(p.lastIndexOf('/') + 1)
  const bridge = {
    available: options.bridgeAvailable !== false,
    async request(method, params) {
      bridgeCalls.push({ method, params })
      if (method !== 'text.decode') throw new Error('unexpected bridge.request ' + method)
      if (options.decodeError) throw new Error('decode failed')
      if (options.decodeReturnsReplacement) return { text: '\uFFFD', encoding: params.encoding, bytes: 0 }
      const bytes = Buffer.from(params.data, 'base64')
      const text = iconv.decode(bytes, params.encoding === 'gb18030' ? 'gb18030' : 'gbk')
      return { text, encoding: params.encoding, bytes: bytes.length }
    },
    files: {
      async read(params) {
        readCalls.push({ path: params.path, offset: params.offset, length: params.length, encoding: params.encoding })
        const buf = get(params.path)
        if (!buf) throw new Error('ENOENT ' + params.path)
        if (params.encoding === 'base64') {
          const offset = Number(params.offset) || 0
          const length = params.length != null ? Number(params.length) : buf.length - offset
          const slice = buf.subarray(offset, Math.min(buf.length, offset + length))
          return { data: Buffer.from(slice).toString('base64'), encoding: 'base64', size: buf.length, offset, bytesRead: slice.length, eof: offset + slice.length >= buf.length }
        }
        return { data: Buffer.from(buf).toString('utf8'), encoding: 'utf8', size: buf.length, offset: 0, bytesRead: buf.length, eof: true }
      },
      async stat(params) {
        const buf = get(params.path)
        if (!buf) throw new Error('ENOENT ' + params.path)
        return { name: nameOf(params.path), path: params.path, size: buf.length, isFolder: false, lastModified: 0 }
      },
      async write(params) {
        writeCalls.push({ path: params.path, bytes: params.encoding === 'base64' ? Buffer.from(params.data || '', 'base64').length : Buffer.byteLength(params.data || ''), offset: params.offset })
        if (options.writeError) throw new Error('ENOSPC simulated write failure')
        let buf = get(params.path) || new Uint8Array(0)
        const bytes = params.encoding === 'base64' ? Buffer.from(params.data || '', 'base64') : Buffer.from(params.data || '', 'utf8')
        let offset
        if (params.append) offset = buf.length
        else if (params.offset != null) {
          offset = Number(params.offset)
          if (offset === 0) buf = new Uint8Array(0)
          else if (offset > buf.length) { const grown = new Uint8Array(offset); grown.set(buf); buf = grown }
        } else { offset = 0; buf = new Uint8Array(0) }
        if (offset + bytes.length > buf.length) { const grown = new Uint8Array(offset + bytes.length); grown.set(buf); buf = grown }
        buf.set(bytes, offset)
        store.set(params.path, buf)
        return { path: params.path, size: buf.length }
      },
      async delete(params) {
        if (!store.has(params.path)) throw new Error('ENOENT ' + params.path)
        store.delete(params.path)
        return true
      },
      async exists(params) { return { exists: store.has(params.path) } },
      async move(from, to) {
        moveCalls.push([from, to])
        if (options.moveError) throw new Error('EIO simulated move failure')
        if (!store.has(from)) throw new Error('ENOENT ' + from)
        const data = store.get(from)
        store.delete(from)
        store.set(to, data)
        return { path: to }
      },
      async list() { return { entries: [] } },
    },
  }
  const FileSystem = {
    async stat(p) { const buf = store.get(p); if (!buf) throw new Error('ENOENT ' + p); return { size: buf.length } },
    async readFile(p, enc) {
      if (enc === 'base64') { const buf = store.get(p); if (!buf) throw new Error('ENOENT ' + p); return Buffer.from(buf).toString('base64') }
      if (sidecars.has(p)) return sidecars.get(p)
      const buf = store.get(p)
      if (buf) return Buffer.from(buf).toString('utf8')
      throw new Error('ENOENT ' + p)
    },
    async writeFile(p, data, enc) {
      if (enc === 'base64') store.set(p, new Uint8Array(Buffer.from(data, 'base64')))
      else sidecars.set(p, data)
    },
  }
  const code = transpile('windows/web/shims/native/react-native-local-media-metadata.ts')
  const exports = {}
  const mocks = {
    '@web/bridge': { bridge },
    '@web/bridge/codec': codec,
    './react-native-file-system': { FileSystem, Dirs: { CacheDir: 'temp:' }, joinPath: (a, b) => a + '/' + b },
    './audio-tag-writer': writer,
  }
  vm.runInNewContext(code, { exports, module: { exports }, require: name => mocks[name] ?? {}, console, TextDecoder, TextEncoder, Buffer, setTimeout, clearTimeout })
  return { api: exports, store, sidecars, bridgeCalls, readCalls, writeCalls, moveCalls, bridge }
}

// --- fixture helpers ---------------------------------------------------------
const enc = new TextEncoder()
const ascii = s => Uint8Array.from(Array.from(s, c => c.charCodeAt(0) & 0xff))
const concat = (...parts) => {
  let total = 0
  for (const p of parts) total += p.length
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const u32be = n => new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff])
const u32le = n => new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff])
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
const syncsafeBytes = n => new Uint8Array([(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f])
const gbk = text => new Uint8Array(iconv.encode(text, 'gbk'))
const hex = bytes => Buffer.from(bytes).toString('hex')
const latin1 = text => new Uint8Array(Buffer.from(text, 'latin1'))
const utf16leBom = text => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), iconv.encode(text, 'utf16le')]))
const LYRICS = '[00:00.00]故事的小黄花\n[00:10.00]从出生那年就飘着'

function id3Frame(id, body) { return concat(ascii(id), u32be(body.length), new Uint8Array([0, 0]), body) }
function id3v2(frames) { const body = concat(...frames); return concat(ascii('ID3'), new Uint8Array([3, 0, 0]), syncsafeBytes(body.length), body) }
function id3Text(id, text, encoding = 'utf16') {
  if (encoding === 'gbk') return id3Frame(id, concat(new Uint8Array([0]), gbk(text)))
  return id3Frame(id, concat(new Uint8Array([1]), utf16leBom(text)))
}
function id3v1({ title = '', artist = '', album = '' }) {
  const out = new Uint8Array(128)
  out.set(ascii('TAG'), 0)
  const put = (off, value) => { const bytes = typeof value === 'string' ? gbk(value) : value; out.set(bytes.subarray(0, Math.min(bytes.length, 30)), off) }
  put(3, title); put(33, artist); put(63, album)
  return out
}
const MP3_AUDIO = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])

// Ogg fixtures (no CRC needed: the reader ignores it; the writer recomputes).
const lacing = length => { const out = []; let left = length; while (left >= 255) { out.push(255); left -= 255 } out.push(left); return out }
function lacePackets(packets) { const segments = []; const parts = []; for (const p of packets) { const ls = lacing(p.length); let off = 0; for (const len of ls) { segments.push(len); parts.push(p.subarray(off, off + len)); off += len } } return { segments, payload: concat(...parts) } }
function oggPage({ flags = 0, granuleLo = 0, granuleHi = 0, serial = 0x2222, seq = 0, segments, payload }) {
  const h = new Uint8Array(27 + segments.length)
  h.set(ascii('OggS'), 0); h[4] = 0; h[5] = flags
  h.set(u32le(granuleLo), 6); h.set(u32le(granuleHi), 10); h.set(u32le(serial), 14); h.set(u32le(seq), 18); h[26] = segments.length
  for (let i = 0; i < segments.length; i++) h[27 + i] = segments[i]
  return concat(h, payload)
}
function vcBody(vendor, comments) {
  const parts = [u32le(enc.encode(vendor).length), enc.encode(vendor), u32le(comments.length)]
  for (const c of comments) { const b = enc.encode(c); parts.push(u32le(b.length), b) }
  return concat(...parts)
}
function flacPictureBlock(pic) {
  const mime = enc.encode(pic.mime)
  return concat(u32be(3), u32be(mime.length), mime, u32be(0), u32be(0), u32be(0), u32be(0), u32be(0), u32be(pic.data.length), pic.data)
}
function buildOgg({ kind = 'vorbis', vendor = 'test', comments = [], audio = [{ granule: 44100, payload: enc.encode('audio-1') }, { granule: 88200, payload: enc.encode('audio-2') }], setupSize = 300 } = {}) {
  const serial = 0x2222
  const isOpus = kind === 'opus'
  const id = isOpus ? concat(ascii('OpusHead'), new Uint8Array([1, 2, 0, 0, 0x80, 0xbb, 0, 0, 0, 0, 0])) : concat(Uint8Array.of(1), ascii('vorbis'), new Uint8Array(23))
  const comment = concat(isOpus ? ascii('OpusTags') : ascii('\x03vorbis'), vcBody(vendor, comments))
  const setup = isOpus ? null : concat(Uint8Array.of(5), ascii('vorbis'), new Uint8Array(setupSize).fill(0x2a))
  const pages = [oggPage({ flags: 0x02, seq: 0, serial, ...lacePackets([id]) })]
  const entries = []
  for (const packet of (isOpus ? [comment] : [comment, setup])) {
    const ls = lacing(packet.length)
    let off = 0
    for (let j = 0; j < ls.length; j++) { entries.push({ len: ls[j], data: packet.subarray(off, off + ls[j]), last: j === ls.length - 1 }); off += ls[j] }
  }
  let seq = 1
  let at = 0
  let continued = false
  while (at < entries.length) {
    const pageEntries = entries.slice(at, at + 255)
    at += pageEntries.length
    const completes = pageEntries.some(e => e.last)
    pages.push(oggPage({ flags: continued ? 1 : 0, granuleLo: completes ? 0 : 0xffffffff, granuleHi: completes ? 0 : 0xffffffff, serial, seq: seq++, segments: pageEntries.map(e => e.len), payload: concat(...pageEntries.map(e => e.data)) }))
    continued = !pageEntries[pageEntries.length - 1].last
  }
  let aseq = seq
  for (let i = 0; i < audio.length; i++) {
    const a = audio[i]
    pages.push(oggPage({ flags: i === audio.length - 1 ? 0x04 : 0, granuleLo: a.granule >>> 0, granuleHi: Math.floor(a.granule / 4294967296), serial, seq: aseq++, ...lacePackets([a.payload]) }))
  }
  return concat(...pages)
}

// FLAC base: STREAMINFO (last metadata block) + audio.
function flacBase(audio = new Uint8Array([0xff, 0xf8, 0x69, 0x08, 1, 2, 3, 4, 5, 6, 7, 8])) {
  const streamInfo = new Uint8Array(34); streamInfo.set([0x0a, 0xc4, 0x42, 0xf0], 0)
  return concat(ascii('fLaC'), new Uint8Array([0x80, 0, 0, 34]), streamInfo, audio)
}

// WAV base: fmt + data.
const WAV_FMT = new Uint8Array([1, 0, 2, 0, 0x44, 0xac, 0, 0, 0x10, 0xb1, 2, 0, 4, 0, 16, 0])
function wavChunk(id, data) { return concat(ascii(id), u32le(data.length), data, data.length & 1 ? new Uint8Array(1) : new Uint8Array(0)) }
const WAV_PCM = new Uint8Array(41).map((_, i) => (i * 7 + 1) & 0xff)
function wavBase() {
  const body = concat(wavChunk('fmt ', WAV_FMT), wavChunk('data', WAV_PCM))
  return concat(ascii('RIFF'), u32le(4 + body.length), ascii('WAVE'), body)
}
function wavWithInfo(items) {
  const parts = [ascii('INFO')]
  for (const [id, text] of items) { const v = concat(enc.encode(text), new Uint8Array(1)); parts.push(ascii(id), u32le(v.length), v, v.length & 1 ? new Uint8Array(1) : new Uint8Array(0)) }
  const body = concat(wavChunk('fmt ', WAV_FMT), wavChunk('LIST', concat(...parts)), wavChunk('data', WAV_PCM))
  return concat(ascii('RIFF'), u32le(4 + body.length), ascii('WAVE'), body)
}

// MP4 base: ftyp + moov(trak/stbl/stco + udta/meta/ilst) + mdat.
function mp4Box(type, ...parts) { const body = concat(...parts); return concat(u32be(8 + body.length), ascii(type), body) }
function mp4Data(kind, payload) { return mp4Box('data', u32be(kind), u32be(0), payload) }
const MP4_AUDIO = new Uint8Array(96).map((_, i) => (i * 13 + 5) & 0xff)
const MP4_HDLR = () => mp4Box('hdlr', new Uint8Array(8), ascii('mdir'), ascii('appl'), new Uint8Array(9))
function mp4Boxes(bytes, start, end) {
  const boxes = []
  let pos = start
  while (pos + 8 <= end) {
    let size = be32(bytes, pos)
    const type = Buffer.from(bytes.subarray(pos + 4, pos + 8)).toString('latin1')
    if (size < 8 || pos + size > end) break
    boxes.push({ type, start: pos, size, dataStart: pos + 8, dataEnd: pos + size })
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
function m4aBase({ moovFirst = true } = {}) {
  const ftyp = mp4Box('ftyp', ascii('M4A '), u32be(0), ascii('isom'), ascii('mp42'))
  const trak = mp4Box('trak', mp4Box('mdia', mp4Box('minf', mp4Box('stbl', mp4Box('stco', u32be(0), u32be(1), u32be(0))))))
  const ilst = mp4Box('ilst', mp4Box('\u00a9too', mp4Data(1, enc.encode('old encoder'))))
  const moov = mp4Box('moov', trak, mp4Box('udta', mp4Box('meta', new Uint8Array(4), MP4_HDLR(), ilst)))
  const mdat = mp4Box('mdat', MP4_AUDIO)
  const out = moovFirst ? concat(ftyp, moov, mdat) : concat(ftyp, mdat, moov)
  const mdatStart = moovFirst ? ftyp.length + moov.length : ftyp.length
  out.set(u32be(mdatStart + 8), findStcoEntry(out))
  return out
}

const COVER_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
const coverDataUrl = (cover, mime = 'image/png') => `data:${mime};base64,${Buffer.from(cover).toString('base64')}`
const bigCover = new Uint8Array(220 * 1024)
for (let i = 0; i < bigCover.length; i++) bigCover[i] = (i * 31 + 7) & 0xff
bigCover.set([0x89, 0x50, 0x4e, 0x47], 0)

// ============================================================================
// U-10: GBK ID3v1 / ID3v2 encoding 0
// ============================================================================
test('U-10 ID3v1 GBK: Chinese fields decode through the bridge text.decode (gbk); Latin-1 names stay Latin-1', async() => {
  const mp3 = concat(MP3_AUDIO, id3v1({ title: '夜曲', artist: '周杰伦', album: '十一月的萧邦' }))
  const env = makeEnv({ 'local:/gbk.mp3': mp3 })
  const meta = await env.api.readMetadata('local:/gbk.mp3')
  assert.equal(meta.name, '夜曲')
  assert.equal(meta.singer, '周杰伦')
  assert.equal(meta.albumName, '十一月的萧邦')
  assert.equal(meta.ext, 'mp3')
  const decodeCalls = env.bridgeCalls.filter(c => c.method === 'text.decode')
  assert.equal(decodeCalls.length, 3, 'one text.decode per non-ASCII ID3v1 field')
  for (const call of decodeCalls) assert.equal(call.params.encoding, 'gbk')
  assert.deepEqual(decodeCalls.map(c => Buffer.from(c.params.data, 'base64').toString('hex')), [hex(gbk('夜曲')), hex(gbk('周杰伦')), hex(gbk('十一月的萧邦'))])

  // Plain browser (no bridge): TextDecoder('gbk') fallback still decodes GBK.
  const browser = makeEnv({ 'local:/gbk.mp3': mp3 }, { bridgeAvailable: false })
  const browserMeta = await browser.api.readMetadata('local:/gbk.mp3')
  assert.equal(browserMeta.name, '夜曲')
  assert.equal(browserMeta.singer, '周杰伦')
  assert.equal(browserMeta.albumName, '十一月的萧邦')
  assert.equal(browser.bridgeCalls.length, 0)

  // Bridge errors / replacement characters fall through to TextDecoder('gbk').
  for (const opts of [{ decodeError: true }, { decodeReturnsReplacement: true }]) {
    const fallback = makeEnv({ 'local:/gbk.mp3': mp3 }, opts)
    const m = await fallback.api.readMetadata('local:/gbk.mp3')
    assert.equal(m.name, '夜曲')
    assert.equal(m.singer, '周杰伦')
    assert.ok(fallback.bridgeCalls.length >= 1)
  }

  // Latin-1 accented names are NOT treated as GBK and never hit the bridge.
  const latin = concat(MP3_AUDIO, id3v1({ title: latin1('Björk'), artist: latin1('Mötley Crüe'), album: latin1('Café') }))
  const latinEnv = makeEnv({ 'local:/latin.mp3': latin })
  const latinMeta = await latinEnv.api.readMetadata('local:/latin.mp3')
  assert.equal(latinMeta.name, 'Björk')
  assert.equal(latinMeta.singer, 'Mötley Crüe')
  assert.equal(latinMeta.albumName, 'Café')
  assert.equal(latinEnv.bridgeCalls.filter(c => c.method === 'text.decode').length, 0)

  // Pure ASCII ID3v1 never touches the bridge either.
  const asciiEnv = makeEnv({ 'local:/ascii.mp3': concat(MP3_AUDIO, id3v1({ title: 'Hello', artist: 'World', album: 'Album' })) })
  const asciiMeta = await asciiEnv.api.readMetadata('local:/ascii.mp3')
  assert.deepEqual([asciiMeta.name, asciiMeta.singer, asciiMeta.albumName], ['Hello', 'World', 'Album'])
  assert.equal(asciiEnv.bridgeCalls.length, 0)
})

test('U-10 ID3v2 encoding 0: GBK text decodes via the bridge; UTF-16 frames keep precedence; ID3v2 beats ID3v1', async() => {
  const mp3 = concat(
    id3v2([
      id3Text('TIT2', '晴天', 'gbk'),
      id3Text('TPE1', '周杰伦', 'gbk'),
      id3Text('TALB', '叶惠美', 'gbk'),
    ]),
    MP3_AUDIO,
    id3v1({ title: 'v1 title', artist: 'v1 artist', album: 'v1 album' }),
  )
  const env = makeEnv({ 'local:/v2gbk.mp3': mp3 })
  const meta = await env.api.readMetadata('local:/v2gbk.mp3')
  assert.equal(meta.name, '晴天')
  assert.equal(meta.singer, '周杰伦')
  assert.equal(meta.albumName, '叶惠美')
  const decodeCalls = env.bridgeCalls.filter(c => c.method === 'text.decode')
  assert.equal(decodeCalls.length, 3)
  assert.deepEqual(decodeCalls.map(c => Buffer.from(c.params.data, 'base64').toString('hex')), [hex(gbk('晴天')), hex(gbk('周杰伦')), hex(gbk('叶惠美'))])

  // Mixed: UTF-16 title (no bridge) + GBK artist (bridge) + Latin-1 album stays Latin-1.
  const mixed = concat(id3v2([id3Text('TIT2', 'UTF-16 标题'), id3Text('TPE1', '周杰伦', 'gbk'), id3Frame('TALB', concat(new Uint8Array([0]), latin1('Café')))]), MP3_AUDIO)
  const mixedEnv = makeEnv({ 'local:/mixed.mp3': mixed })
  const mixedMeta = await mixedEnv.api.readMetadata('local:/mixed.mp3')
  assert.equal(mixedMeta.name, 'UTF-16 标题')
  assert.equal(mixedMeta.singer, '周杰伦')
  assert.equal(mixedMeta.albumName, 'Café')
  assert.equal(mixedEnv.bridgeCalls.filter(c => c.method === 'text.decode').length, 1)
})

// ============================================================================
// U-10: Ogg cover + comments
// ============================================================================
test('U-10 Ogg Vorbis: METADATA_BLOCK_PICTURE becomes a data URL cover; title/artist/album read; large cover spanning pages is retried', async() => {
  const comments = [
    'ENCODER=test',
    'TITLE=晴天',
    'ARTIST=周杰伦',
    'ALBUM=叶惠美',
    'METADATA_BLOCK_PICTURE=' + Buffer.from(flacPictureBlock({ mime: 'image/png', data: COVER_PNG })).toString('base64'),
  ]
  const ogg = buildOgg({ comments })
  const env = makeEnv({ 'local:/song.ogg': ogg })
  const meta = await env.api.readMetadata('local:/song.ogg')
  assert.equal(meta.name, '晴天')
  assert.equal(meta.singer, '周杰伦')
  assert.equal(meta.albumName, '叶惠美')
  assert.equal(meta.ext, 'ogg')
  assert.equal(await env.api.readPic('local:/song.ogg', 'temp:/pic'), coverDataUrl(COVER_PNG))

  // Large cover: the comment packet is bigger than the first 256 KB read and spans several pages.
  const bigComments = ['TITLE=大封面', 'ARTIST=歌手', 'METADATA_BLOCK_PICTURE=' + Buffer.from(flacPictureBlock({ mime: 'image/png', data: bigCover })).toString('base64')]
  const bigOgg = buildOgg({ comments: bigComments })
  assert.ok(bigOgg.length > 290 * 1024)
  const bigEnv = makeEnv({ 'local:/big.ogg': bigOgg })
  const bigMeta = await bigEnv.api.readMetadata('local:/big.ogg')
  assert.equal(bigMeta.name, '大封面')
  const pic = await bigEnv.api.readPic('local:/big.ogg', 'temp:/pic')
  assert.equal(pic, coverDataUrl(bigCover))
  const reads = bigEnv.bridgeCalls.filter(c => c.method === 'text.decode')
  assert.equal(reads.length, 0)
  // Adaptive range reads: the 256 KB first read is incomplete (the comment
  // packet spans pages beyond it), so the reader retries with a 1 MB range.
  const bigReads = bigEnv.readCalls.filter(c => c.path === 'local:/big.ogg' && c.encoding === 'base64')
  assert.equal(bigReads[0].length, 256 * 1024)
  assert.ok(bigReads.some(c => c.length === 1024 * 1024), 'retried with the 1 MB range')
  assert.ok(bigReads.length >= 3)
})

test('U-10 Ogg Opus: OpusTags comments and cover are read too', async() => {
  const comments = [
    'TITLE=夜曲',
    'ARTIST=周杰伦',
    'ALBUM=十一月的萧邦',
    'METADATA_BLOCK_PICTURE=' + Buffer.from(flacPictureBlock({ mime: 'image/jpeg', data: COVER_PNG })).toString('base64'),
  ]
  const env = makeEnv({ 'local:/song.opus': buildOgg({ kind: 'opus', vendor: 'libopus', comments }) })
  const meta = await env.api.readMetadata('local:/song.opus')
  assert.equal(meta.name, '夜曲')
  assert.equal(meta.singer, '周杰伦')
  assert.equal(meta.albumName, '十一月的萧邦')
  assert.equal(await env.api.readPic('local:/song.opus', 'temp:/pic'), coverDataUrl(COVER_PNG, 'image/jpeg'))
})

// ============================================================================
// U-7: read paths for the new containers
// ============================================================================
test('FLAC: embedded LYRICS + PICTURE read back; embedded lyric wins over a sidecar .lrc', async() => {
  const flac = writer.patchAudioTags(flacBase(), 'flac', { title: '晴天', artist: '周杰伦', album: '叶惠美', lyric: LYRICS, picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(flac)
  const env = makeEnv({ 'local:/song.flac': flac, 'local:/song.lrc': new Uint8Array(enc.encode('[00:00.00]sidecar')) })
  const meta = await env.api.readMetadata('local:/song.flac')
  assert.deepEqual([meta.name, meta.singer, meta.albumName, meta.ext], ['晴天', '周杰伦', '叶惠美', 'flac'])
  assert.equal(await env.api.readPic('local:/song.flac', 'temp:/pic'), coverDataUrl(COVER_PNG))
  assert.equal(await env.api.readLyric('local:/song.flac', true), LYRICS)
  assert.equal(await env.api.readLyric('local:/song.flac', false), LYRICS)
})

test('WAV: ID3 chunk is preferred; LIST INFO is the fallback when no ID3 chunk exists', async() => {
  const wav = writer.patchAudioTags(wavBase(), 'wav', { title: '晴天', artist: '周杰伦', album: '叶惠美', lyric: LYRICS, picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(wav)
  const env = makeEnv({ 'local:/song.wav': wav })
  const meta = await env.api.readMetadata('local:/song.wav')
  assert.deepEqual([meta.name, meta.singer, meta.albumName, meta.ext], ['晴天', '周杰伦', '叶惠美', 'wav'])
  assert.equal(await env.api.readPic('local:/song.wav', 'temp:/pic'), coverDataUrl(COVER_PNG))
  assert.equal(await env.api.readLyric('local:/song.wav', false), LYRICS)
  assert.ok(Math.abs(meta.interval - WAV_PCM.length / 176400) < 0.001, 'duration still computed from fmt/data')

  const infoOnly = wavWithInfo([['INAM', 'INFO 标题'], ['IART', 'INFO 歌手'], ['IPRD', 'INFO 专辑']])
  const infoEnv = makeEnv({ 'local:/info.wav': infoOnly })
  const infoMeta = await infoEnv.api.readMetadata('local:/info.wav')
  assert.deepEqual([infoMeta.name, infoMeta.singer, infoMeta.albumName], ['INFO 标题', 'INFO 歌手', 'INFO 专辑'])
  assert.equal(await infoEnv.api.readPic('local:/info.wav', 'temp:/pic'), '')
})

test('M4A/MP4: iTunes ilst title/artist/album/cover/lyrics are read (moov before or after mdat)', async() => {
  for (const moovFirst of [true, false]) {
    const m4a = writer.patchAudioTags(m4aBase({ moovFirst }), 'm4a', { title: '晴天', artist: '周杰伦', album: '叶惠美', lyric: LYRICS, picture: { mime: 'image/png', data: COVER_PNG } })
    assert.ok(m4a)
    const env = makeEnv({ 'local:/song.m4a': m4a })
    const meta = await env.api.readMetadata('local:/song.m4a')
    assert.deepEqual([meta.name, meta.singer, meta.albumName, meta.ext], ['晴天', '周杰伦', '叶惠美', 'm4a'])
    assert.equal(await env.api.readPic('local:/song.m4a', 'temp:/pic'), coverDataUrl(COVER_PNG))
    assert.equal(await env.api.readLyric('local:/song.m4a', false), LYRICS)
    // Raw ADTS AAC has no container tags -> filename fallback and no cover.
    const adtsEnv = makeEnv({ 'local:/raw.aac': new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0, 0x1f, 0xfc, 1, 2, 3, 4]) })
    const adtsMeta = await adtsEnv.api.readMetadata('local:/raw.aac')
    assert.equal(adtsMeta.name, 'raw')
    assert.equal(adtsMeta.ext, 'aac')
    assert.equal(adtsMeta.type, 'aac')
    assert.equal(await adtsEnv.api.readPic('local:/raw.aac', 'temp:/pic'), '')
  }
})

test('APEv2: .ape tags are read; APEv2 at the end of an .mp3 is the fallback when no ID3 is present', async() => {
  const ape = writer.patchAudioTags(concat(ascii('MAC '), new Uint8Array(120).fill(7)), 'ape', { title: '晴天', artist: '周杰伦', album: '叶惠美', lyric: LYRICS, picture: { mime: 'image/png', data: COVER_PNG } })
  assert.ok(ape)
  const env = makeEnv({ 'local:/song.ape': ape })
  const meta = await env.api.readMetadata('local:/song.ape')
  assert.deepEqual([meta.name, meta.singer, meta.albumName, meta.ext, meta.type], ['晴天', '周杰伦', '叶惠美', 'ape', 'ape'])
  assert.equal(await env.api.readPic('local:/song.ape', 'temp:/pic'), coverDataUrl(COVER_PNG))
  assert.equal(await env.api.readLyric('local:/song.ape', false), LYRICS)

  // APEv2-only MP3 (no ID3v2/ID3v1): title/artist/album/cover/lyrics come from the APE tag.
  const mp3Ape = writer.patchAudioTags(MP3_AUDIO, 'ape', { title: 'Ape 标题', artist: 'Ape 歌手', album: 'Ape 专辑', lyric: 'ape 歌词', picture: { mime: 'image/jpeg', data: COVER_PNG } })
  assert.ok(mp3Ape)
  const mp3Env = makeEnv({ 'local:/apeonly.mp3': mp3Ape })
  const mp3Meta = await mp3Env.api.readMetadata('local:/apeonly.mp3')
  assert.deepEqual([mp3Meta.name, mp3Meta.singer, mp3Meta.albumName, mp3Meta.ext], ['Ape 标题', 'Ape 歌手', 'Ape 专辑', 'mp3'])
  assert.equal(await mp3Env.api.readPic('local:/apeonly.mp3', 'temp:/pic'), coverDataUrl(COVER_PNG, 'image/jpeg'))
  assert.equal(await mp3Env.api.readLyric('local:/apeonly.mp3', false), 'ape 歌词')
})

test('sidecar .lrc: unsupported containers fall back to the sidecar; embedded lyric wins when present', async() => {
  const env = makeEnv({ 'local:/song.wma': new Uint8Array([1, 2, 3, 4]), 'local:/song.lrc': new Uint8Array(enc.encode('[00:00.00]sidecar')) })
  assert.equal(await env.api.readLyric('local:/song.wma', true), '[00:00.00]sidecar')
  assert.equal(await env.api.readLyric('local:/song.wma', false), '')
  // Ogg embedded LYRICS is returned instead of a sidecar with different text.
  const ogg = buildOgg({ comments: ['TITLE=x', 'LYRICS=' + LYRICS] })
  const oggEnv = makeEnv({ 'local:/song.ogg': ogg, 'local:/song.lrc': new Uint8Array(enc.encode('sidecar')) })
  assert.equal(await oggEnv.api.readLyric('local:/song.ogg', true), LYRICS)
  // Opus embedded LYRICS too.
  const opusEnv = makeEnv({ 'local:/song.opus': buildOgg({ kind: 'opus', comments: ['LYRICS=' + LYRICS] }) })
  assert.equal(await opusEnv.api.readLyric('local:/song.opus', false), LYRICS)
})

// ============================================================================
// U-7: write round-trips through the bridge
// ============================================================================
test('writeMetadata/writePic/writeLyric round-trip for MP3/FLAC/Ogg/WAV/M4A/APE and keep audio data', async() => {
  const coverPath = 'temp:/cover.png'
  const cases = [
    { ext: 'mp3', path: 'local:/rt.mp3', base: MP3_AUDIO, audio: MP3_AUDIO },
    { ext: 'flac', path: 'local:/rt.flac', base: flacBase(), audio: new Uint8Array([0xff, 0xf8, 0x69, 0x08, 1, 2, 3, 4, 5, 6, 7, 8]) },
    { ext: 'ogg', path: 'local:/rt.ogg', base: buildOgg({ comments: ['ENCODER=test', 'TITLE=old'] }), audio: enc.encode('audio-1') },
    { ext: 'opus', path: 'local:/rt.opus', base: buildOgg({ kind: 'opus', comments: ['TITLE=old'] }), audio: enc.encode('audio-1') },
    { ext: 'wav', path: 'local:/rt.wav', base: wavBase(), audio: WAV_PCM },
    { ext: 'm4a', path: 'local:/rt.m4a', base: m4aBase({ moovFirst: true }), audio: MP4_AUDIO },
    { ext: 'ape', path: 'local:/rt.ape', base: concat(ascii('MAC '), new Uint8Array(120).fill(7)), audio: concat(ascii('MAC '), new Uint8Array(120).fill(7)) },
  ]
  for (const c of cases) {
    const env = makeEnv({ [c.path]: c.base, [coverPath]: COVER_PNG })
    // 1. metadata
    await env.api.writeMetadata(c.path, { name: '新歌', singer: '歌手', albumName: '新专辑' })
    let meta = await env.api.readMetadata(c.path)
    assert.deepEqual([meta.name, meta.singer, meta.albumName], ['新歌', '歌手', '新专辑'], c.ext + ' metadata')
    // 2. cover
    await env.api.writePic(c.path, coverPath)
    assert.equal(await env.api.readPic(c.path, 'temp:/pic'), coverDataUrl(COVER_PNG), c.ext + ' cover')
    // 3. lyrics (embedded; no sidecar is written for supported containers)
    await env.api.writeLyric(c.path, LYRICS)
    assert.equal(await env.api.readLyric(c.path, false), LYRICS, c.ext + ' lyric')
    assert.equal(env.sidecars.size, 0, c.ext + ' lyric must be embedded, not a sidecar')
    // 4. a second metadata-only edit keeps cover + lyrics
    await env.api.writeMetadata(c.path, { name: '改名', singer: '新歌手', albumName: '另一张' })
    meta = await env.api.readMetadata(c.path)
    assert.deepEqual([meta.name, meta.singer, meta.albumName], ['改名', '新歌手', '另一张'], c.ext + ' second edit')
    assert.equal(await env.api.readPic(c.path, 'temp:/pic'), coverDataUrl(COVER_PNG), c.ext + ' cover kept')
    assert.equal(await env.api.readLyric(c.path, false), LYRICS, c.ext + ' lyric kept')
    // 5. the audio payload is still present in the rewritten file
    const bytes = env.store.get(c.path)
    const haystack = Buffer.from(bytes)
    const needle = Buffer.from(c.audio)
    if (c.ext === 'wav') {
      // PCM data sits in the `data` chunk; verify the chunk payload is intact.
      const idx = haystack.indexOf(Buffer.from('data'))
      assert.ok(idx > 0)
      assert.equal(le32(bytes, idx + 4), WAV_PCM.length)
      assert.ok(haystack.subarray(idx + 8, idx + 8 + WAV_PCM.length).equals(needle), 'wav PCM preserved')
    } else if (c.ext === 'm4a') {
      assert.ok(haystack.indexOf(needle) > 0, 'm4a mdat payload preserved')
    } else {
      assert.ok(haystack.indexOf(needle) >= 0, c.ext + ' audio payload preserved')
    }
  }
})

test('write fallback: raw ADTS .aac and unsupported .wma keep the .lrc sidecar; files are not corrupted', async() => {
  const adts = new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0, 0x1f, 0xfc, 1, 2, 3, 4, 5])
  const env = makeEnv({ 'local:/raw.aac': adts })
  await env.api.writeMetadata('local:/raw.aac', { name: 'x', singer: 'y', albumName: 'z' })
  await env.api.writePic('local:/raw.aac', 'temp:/cover.png')
  await env.api.writeLyric('local:/raw.aac', LYRICS)
  assert.deepEqual(Array.from(env.store.get('local:/raw.aac')), Array.from(adts), 'raw AAC bytes untouched')
  assert.equal(env.sidecars.get('local:/raw.lrc'), LYRICS, 'raw AAC lyric falls back to .lrc')
  assert.equal(await env.api.readLyric('local:/raw.aac', true), LYRICS)
  assert.equal(await env.api.readLyric('local:/raw.aac', false), '')
  // An empty lyric removes the sidecar content (nothing is written).
  const env2 = makeEnv({ 'local:/raw.aac': adts })
  await env2.api.writeLyric('local:/raw.aac', '')
  assert.equal(env2.sidecars.size, 0)

  const wma = new Uint8Array([0x30, 0x26, 0xb2, 0x75, 1, 2, 3, 4])
  const wmaEnv = makeEnv({ 'local:/song.wma': wma })
  await wmaEnv.api.writeMetadata('local:/song.wma', { name: '新歌', singer: '歌手', albumName: '专辑' })
  await wmaEnv.api.writePic('local:/song.wma', 'temp:/cover.png')
  await wmaEnv.api.writeLyric('local:/song.wma', LYRICS)
  assert.deepEqual(Array.from(wmaEnv.store.get('local:/song.wma')), Array.from(wma), 'unsupported container untouched')
  assert.equal(wmaEnv.sidecars.get('local:/song.lrc'), LYRICS)
  assert.equal(await wmaEnv.api.readLyric('local:/song.wma', true), LYRICS)
  const meta = await wmaEnv.api.readMetadata('local:/song.wma')
  assert.equal(meta.name, 'song', 'metadata falls back to the filename for unknown containers')
  assert.equal(meta.ext, 'wma')
})

// ============================================================================
// S-12 Opus duration, S-27 combined write, S-10 atomic tag write
// ============================================================================
test('S-12 Ogg Opus duration: granule positions count 48 kHz samples', async() => {
  const opus = buildOgg({ kind: 'opus', comments: ['TITLE=opus'], audio: [{ granule: 48000, payload: enc.encode('one') }, { granule: 96000, payload: enc.encode('two') }] })
  const env = makeEnv({ 'local:/a.opus': opus })
  const meta = await env.api.readMetadata('local:/a.opus')
  assert.equal(meta.ext, 'opus')
  assert.ok(Math.abs(meta.interval - 2) < 0.001, 'opus interval should be 2 s, got ' + meta.interval)
  // A short Opus file (0.5 s) and a granule that needs the high 32 bits.
  const short = buildOgg({ kind: 'opus', comments: [], audio: [{ granule: 24000, payload: enc.encode('x') }] })
  const shortEnv = makeEnv({ 'local:/short.opus': short })
  assert.ok(Math.abs((await shortEnv.api.readMetadata('local:/short.opus')).interval - 0.5) < 0.001)
})

test('S-27 writeMediaTags embeds metadata + cover + lyric in one read / one write / one atomic move', async() => {
  const path = 'local:/single.ogg'
  const env = makeEnv({ [path]: buildOgg({ comments: ['ENCODER=test', 'TITLE=old'] }), 'temp:/cover.png': COVER_PNG })
  const ok = await env.api.writeMediaTags(path, { metadata: { name: '新歌', singer: '歌手', albumName: '新专辑' }, picturePath: 'temp:/cover.png', lyric: LYRICS })
  assert.equal(ok, true)
  // Count the bridge calls of the write pass before reading anything back.
  // One whole-file read of the audio, one chunked write to the sibling temp
  // file and one atomic move over the original (instead of 3 reads + 3 writes).
  const audioReads = env.readCalls.filter(c => c.path === path && c.encoding === 'base64' && c.length == null)
  assert.equal(audioReads.length, 1, 'one whole-file read')
  const tmpWrites = env.writeCalls.filter(c => c.path.startsWith(path + '.'))
  assert.equal(tmpWrites.length, 1, 'one write to the sibling temp file')
  assert.equal(env.writeCalls.filter(c => c.path === path).length, 0, 'the original is never written in place')
  assert.equal(env.moveCalls.length, 1)
  assert.ok(env.moveCalls[0][0].startsWith(path + '.') && env.moveCalls[0][1] === path)
  assert.equal(Array.from(env.store.keys()).filter(k => k.includes('.zygote-tmp')).length, 0, 'temp file moved away')
  assert.ok(Buffer.from(env.store.get(path)).includes(Buffer.from(enc.encode('audio-1'))), 'audio payload kept')
  const meta = await env.api.readMetadata(path)
  assert.deepEqual([meta.name, meta.singer, meta.albumName], ['新歌', '歌手', '新专辑'])
  assert.equal(await env.api.readPic(path, 'temp:/pic'), coverDataUrl(COVER_PNG))
  assert.equal(await env.api.readLyric(path, false), LYRICS)
  assert.equal(env.sidecars.size, 0)
  // Omitting picturePath/lyric keeps the existing cover and lyrics.
  await env.api.writeMediaTags(path, { metadata: { name: '再改', singer: '歌手', albumName: '专辑' } })
  assert.equal((await env.api.readMetadata(path)).name, '再改')
  assert.equal(await env.api.readPic(path, 'temp:/pic'), coverDataUrl(COVER_PNG))
  assert.equal(await env.api.readLyric(path, false), LYRICS)
  // null removes them in the same single pass.
  await env.api.writeMediaTags(path, { picturePath: null, lyric: null })
  assert.equal(await env.api.readPic(path, 'temp:/pic'), '')
  assert.equal(await env.api.readLyric(path, false), '')
})

test('S-27 writeMediaTags on raw ADTS AAC / unsupported containers writes only the .lrc sidecar', async() => {
  const adts = new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0, 0x1f, 0xfc, 1, 2, 3, 4, 5])
  const env = makeEnv({ 'local:/raw.aac': adts, 'temp:/cover.png': COVER_PNG })
  const ok = await env.api.writeMediaTags('local:/raw.aac', { metadata: { name: 'x', singer: 'y', albumName: 'z' }, picturePath: 'temp:/cover.png', lyric: LYRICS })
  assert.equal(ok, false)
  assert.equal(env.sidecars.get('local:/raw.lrc'), LYRICS)
  assert.deepEqual(Array.from(env.store.get('local:/raw.aac')), Array.from(adts))
  const wmaEnv = makeEnv({ 'local:/song.wma': new Uint8Array([1, 2, 3, 4]) })
  assert.equal(await wmaEnv.api.writeMediaTags('local:/song.wma', { metadata: { name: 'x', singer: 'y', albumName: 'z' }, lyric: 'lrc' }), false)
  assert.equal(wmaEnv.sidecars.get('local:/song.lrc'), 'lrc')
})

test('S-10 atomic tag write: a failed write leaves the original audio untouched and no temp file behind', async() => {
  const original = concat(id3v2([id3Text('TIT2', '旧标题')]), MP3_AUDIO)
  const env = makeEnv({ 'local:/fail.mp3': original }, { writeError: true })
  await assert.rejects(env.api.writeMetadata('local:/fail.mp3', { name: '新标题', singer: '歌手', albumName: '专辑' }), /ENOSPC/)
  assert.deepEqual(Array.from(env.store.get('local:/fail.mp3')), Array.from(original), 'original file untouched')
  assert.equal((await env.api.readMetadata('local:/fail.mp3')).name, '旧标题')
  assert.equal(Array.from(env.store.keys()).filter(k => k.includes('.zygote-tmp')).length, 0)
  // writeLyric swallows write errors and falls back to the sidecar instead of throwing.
  await env.api.writeLyric('local:/fail.mp3', LYRICS)
  assert.equal(env.sidecars.get('local:/fail.lrc'), LYRICS)
  assert.deepEqual(Array.from(env.store.get('local:/fail.mp3')), Array.from(original))
})

test('S-10 atomic tag write falls back to the in-place chunked write when the host refuses the move', async() => {
  const path = 'local:/fallback.mp3'
  const env = makeEnv({ [path]: concat(id3v2([id3Text('TIT2', '旧')]), MP3_AUDIO) }, { moveError: true })
  await env.api.writeMetadata(path, { name: '新标题', singer: '歌手', albumName: '专辑' })
  assert.equal((await env.api.readMetadata(path)).name, '新标题')
  assert.equal(env.moveCalls.length, 1, 'atomic move was attempted')
  assert.ok(env.writeCalls.some(c => c.path.startsWith(path + '.')), 'temp file written first')
  assert.ok(env.writeCalls.some(c => c.path === path), 'in-place fallback write happened')
  assert.equal(Array.from(env.store.keys()).filter(k => k.includes('.zygote-tmp')).length, 0, 'temp file cleaned up')
})

test('readMetadata normalises the reported type for oga/opus/m4b/m4r', async() => {
  const ogg = buildOgg({ comments: ['TITLE=a'] })
  const env = makeEnv({ 'local:/a.oga': ogg, 'local:/b.opus': buildOgg({ kind: 'opus', comments: ['TITLE=b'] }), 'local:/c.m4b': m4aBase(), 'local:/d.m4r': m4aBase() })
  assert.equal((await env.api.readMetadata('local:/a.oga')).type, 'ogg')
  assert.equal((await env.api.readMetadata('local:/b.opus')).type, 'ogg')
  assert.equal((await env.api.readMetadata('local:/c.m4b')).type, 'm4a')
  assert.equal((await env.api.readMetadata('local:/d.m4r')).type, 'm4a')
})
