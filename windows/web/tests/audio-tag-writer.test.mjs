import test from 'node:test'
import assert from 'node:assert/strict'
import { patchAudioTags, readEmbeddedLyric } from '../shims/native/audio-tag-writer.ts'

const enc = new TextEncoder()
const dec = new TextDecoder()
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n))
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f)

function id3Frames(bytes) {
  assert.equal(ascii(bytes, 0, 3), 'ID3')
  const size = syncsafe(bytes, 6)
  const frames = {}
  let pos = 10
  while (pos + 10 <= 10 + size) {
    const id = ascii(bytes, pos, 4)
    if (!/^[A-Z0-9]{4}$/.test(id)) break
    const len = be32(bytes, pos + 4)
    frames[id] = bytes.subarray(pos + 10, pos + 10 + len)
    pos += 10 + len
  }
  return frames
}

test('MP3: writes/replaces ID3v2.3 title/artist/album, cover and lyrics, preserving audio', () => {
  const audio = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4, 5, 6, 7, 8])
  // A legacy ID3v1 block must be dropped when the tag is rewritten.
  const v1 = new Uint8Array(128); v1.set(enc.encode('TAG'), 0)
  const original = new Uint8Array(audio.length + v1.length); original.set(audio, 0); original.set(v1, audio.length)

  let out = patchAudioTags(original, 'mp3', { title: '夜曲', artist: '周杰伦', album: '十一月的萧邦' })
  assert.ok(out)
  let frames = id3Frames(out)
  const text = (body) => { assert.equal(body[0], 1); return new TextDecoder('utf-16le').decode(body.subarray(3)) }
  assert.equal(text(frames.TIT2), '夜曲')
  assert.equal(text(frames.TPE1), '周杰伦')
  assert.equal(text(frames.TALB), '十一月的萧邦')
  assert.deepEqual(Array.from(out.subarray(out.length - audio.length)), Array.from(audio))

  const cover = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 8, 7])
  out = patchAudioTags(out, 'mp3', { picture: { mime: 'image/png', data: cover } })
  out = patchAudioTags(out, 'mp3', { lyric: '[00:00.00]第一行\n[00:10.00]第二行' })
  frames = id3Frames(out)
  assert.ok(frames.APIC && frames.USLT && frames.TIT2)
  assert.equal(ascii(frames.APIC, 1, 9), 'image/png')
  assert.deepEqual(Array.from(frames.APIC.subarray(frames.APIC.length - cover.length)), Array.from(cover))
  assert.equal(readEmbeddedLyric(out, 'mp3'), '[00:00.00]第一行\n[00:10.00]第二行')

  // A later metadata-only edit must keep the embedded cover and lyrics.
  out = patchAudioTags(out, 'mp3', { title: '七里香', artist: '周杰伦', album: '七里香' })
  frames = id3Frames(out)
  assert.equal(text(frames.TIT2), '七里香')
  assert.ok(frames.APIC && frames.USLT)
  assert.equal(readEmbeddedLyric(out, 'mp3'), '[00:00.00]第一行\n[00:10.00]第二行')

  // Removing cover/lyrics (null) removes those frames.
  out = patchAudioTags(out, 'mp3', { picture: null, lyric: null })
  frames = id3Frames(out)
  assert.equal(frames.APIC, undefined)
  assert.equal(frames.USLT, undefined)
  assert.equal(readEmbeddedLyric(out, 'mp3'), '')
})

test('FLAC: updates Vorbis comments, embeds PICTURE/LYRICS, keeps STREAMINFO/audio and last-flag', () => {
  const streamInfo = new Uint8Array(34); streamInfo.set([0x0a, 0xc4, 0x42, 0xf0], 0)
  const vendor = enc.encode('test')
  const commentBody = new Uint8Array(4 + vendor.length + 4 + 4 + enc.encode('ENCODER=test').length)
  const dv = new DataView(commentBody.buffer)
  dv.setUint32(0, vendor.length, true); commentBody.set(vendor, 4)
  dv.setUint32(4 + vendor.length, 1, true); dv.setUint32(8 + vendor.length, 12, true)
  commentBody.set(enc.encode('ENCODER=test'), 12 + vendor.length)
  const audio = new Uint8Array([0xff, 0xf8, 0x69, 0x08, 1, 2, 3, 4, 5])
  const build = (comment) => {
    const parts = [enc.encode('fLaC')]
    const blocks = [[0, streamInfo], [4, comment]]
    blocks.forEach(([type, data], i) => {
      const h = new Uint8Array(4); h[0] = (i === blocks.length - 1 ? 0x80 : 0) | type
      h[1] = (data.length >> 16) & 0xff; h[2] = (data.length >> 8) & 0xff; h[3] = data.length & 0xff
      parts.push(h, data)
    })
    parts.push(audio)
    const total = parts.reduce((n, p) => n + p.length, 0)
    const out = new Uint8Array(total); let at = 0; for (const p of parts) { out.set(p, at); at += p.length }
    return out
  }
  const original = build(commentBody)
  let out = patchAudioTags(original, 'flac', { title: '晴天', artist: '周杰伦', album: '叶惠美' })
  assert.ok(out)
  const parse = (bytes) => {
    assert.equal(ascii(bytes, 0, 4), 'fLaC')
    const blocks = []; let pos = 4; let last = false
    while (!last) { last = (bytes[pos] & 0x80) !== 0; const type = bytes[pos] & 0x7f; const len = (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]; pos += 4; blocks.push({ type, data: bytes.subarray(pos, pos + len), last }); pos += len }
    return { blocks, audio: bytes.subarray(pos) }
  }
  let p = parse(out)
  assert.equal(p.blocks[0].type, 0)
  assert.deepEqual(Array.from(p.blocks[0].data), Array.from(streamInfo))
  const comments = (data) => {
    const d = new DataView(data.buffer, data.byteOffset, data.byteLength)
    let pos = 0; const vl = d.getUint32(pos, true); pos += 4 + vl; const n = d.getUint32(pos, true); pos += 4; const list = []
    for (let i = 0; i < n; i++) { const l = d.getUint32(pos, true); pos += 4; list.push(dec.decode(data.subarray(pos, pos + l))); pos += l }
    return list
  }
  let cs = comments(p.blocks.find(b => b.type === 4).data)
  assert.ok(cs.includes('ENCODER=test'))
  assert.ok(cs.includes('TITLE=晴天') && cs.includes('ARTIST=周杰伦') && cs.includes('ALBUM=叶惠美'))
  assert.deepEqual(Array.from(p.audio), Array.from(audio))

  const cover = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
  out = patchAudioTags(out, 'flac', { picture: { mime: 'image/jpeg', data: cover } })
  out = patchAudioTags(out, 'flac', { lyric: '[00:00.00]故事的小黄花' })
  p = parse(out)
  assert.equal(p.blocks[p.blocks.length - 1].last, true)
  assert.equal(p.blocks.filter(b => b.last).length, 1)
  const picBlock = p.blocks.find(b => b.type === 6)
  assert.ok(picBlock)
  assert.equal(be32(picBlock.data, 0), 3)
  assert.deepEqual(Array.from(picBlock.data.subarray(picBlock.data.length - cover.length)), Array.from(cover))
  assert.ok(comments(p.blocks.find(b => b.type === 4).data).includes('LYRICS=[00:00.00]故事的小黄花'))
  assert.equal(readEmbeddedLyric(out, 'flac'), '[00:00.00]故事的小黄花')
  assert.deepEqual(Array.from(p.audio), Array.from(audio))

  // Second metadata edit keeps cover/lyrics; null picture removes the front cover.
  out = patchAudioTags(out, 'flac', { title: '简单爱', artist: '周杰伦', album: '范特西' })
  p = parse(out)
  assert.ok(p.blocks.some(b => b.type === 6))
  assert.ok(comments(p.blocks.find(b => b.type === 4).data).includes('TITLE=简单爱'))
  out = patchAudioTags(out, 'flac', { picture: null })
  p = parse(out)
  assert.ok(!p.blocks.some(b => b.type === 6))
})

test('unsupported containers are left untouched', () => {
  const bytes = new Uint8Array([1, 2, 3, 4])
  assert.equal(patchAudioTags(bytes, 'm4a', { title: 'x' }), null)
  assert.equal(readEmbeddedLyric(bytes, 'ogg'), '')
})
