const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const transpile = file => ts.transpileModule(fs.readFileSync(path.join(__dirname, '../', file), 'utf8'), {
  fileName: file,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText

test('scanAudioFiles walks Artist/Album subdirectories and guards cycles', async () => {
  const tree = {
    'local:/Music': [
      { name: 'Artist', path: 'local:/Music/Artist', isDirectory: true, isFile: false, mimeType: '' },
      { name: 'cover.jpg', path: 'local:/Music/cover.jpg', isDirectory: false, isFile: true, mimeType: 'image/jpeg' },
      { name: 'root.mp3', path: 'local:/Music/root.mp3', isDirectory: false, isFile: true, mimeType: 'audio/mpeg' },
    ],
    'local:/Music/Artist': [
      { name: 'Album', path: 'local:/Music/Artist/Album', isDirectory: true, isFile: false, mimeType: '' },
      { name: 'loop', path: 'local:/Music', isDirectory: true, isFile: false, mimeType: '' },
    ],
    'local:/Music/Artist/Album': [
      { name: 'track.flac', path: 'local:/Music/Artist/Album/track.flac', isDirectory: false, isFile: true, mimeType: 'audio/flac' },
      { name: 'track2.ogg', path: 'local:/Music/Artist/Album/track2.ogg', isDirectory: false, isFile: true, mimeType: '' },
      { name: 'notes.txt', path: 'local:/Music/Artist/Album/notes.txt', isDirectory: false, isFile: true, mimeType: 'text/plain' },
    ],
  }
  const readDir = async dir => {
    if (!tree[dir]) throw new Error('ENOENT ' + dir)
    return tree[dir]
  }
  const code = transpile('src/utils/localMediaMetadata.ts')
  const exports = {}
  const mocks = {
    '@/utils/fs': {
      temporaryDirectoryPath: 'temp:',
      readDir,
      unlink: async() => {},
      extname: name => name.lastIndexOf('.') > 0 ? name.substring(name.lastIndexOf('.') + 1) : '',
    },
    'react-native-local-media-metadata': { readPic: async() => '' },
  }
  vm.runInNewContext(code, { exports, module: { exports }, require: name => mocks[name] ?? {}, console })
  const files = await exports.scanAudioFiles('local:/Music')
  assert.deepEqual(Array.from(files, f => f.path).sort(), [
    'local:/Music/Artist/Album/track.flac',
    'local:/Music/Artist/Album/track2.ogg',
    'local:/Music/root.mp3',
  ])
})

function makeReader(files) {
  const codec = {
    utf8Decode: bytes => Buffer.from(bytes).toString('utf8'),
    utf8Encode: text => new Uint8Array(Buffer.from(text, 'utf8')),
    bytesToBase64: bytes => Buffer.from(bytes).toString('base64'),
    base64ToBytes: text => new Uint8Array(Buffer.from(text, 'base64')),
  }
  const FileSystem = {
    stat: async p => ({ size: files[p].length }),
    readFile: async(p, enc) => enc === 'base64' ? Buffer.from(files[p]).toString('base64') : Buffer.from(files[p]).toString('utf8'),
  }
  const code = transpile('windows/web/shims/native/react-native-local-media-metadata.ts')
  const exports = {}
  const mocks = {
    '@web/bridge': { bridge: { available: false } },
    '@web/bridge/codec': codec,
    './react-native-file-system': { FileSystem, Dirs: { CacheDir: 'temp:' }, joinPath: (a, b) => a + '/' + b },
  }
  vm.runInNewContext(code, { exports, module: { exports }, require: name => mocks[name] ?? {}, console, TextDecoder, TextEncoder, Buffer })
  return exports
}

test('readMetadata estimates MP3/FLAC/WAV/Ogg durations and keeps the real extension', async () => {
  // WAV: 44100 Hz * 2 channels * 2 bytes = 176400 B/s; 2 seconds of data.
  const wav = new Uint8Array(44 + 8)
  const wavView = Buffer.from(wav.buffer)
  wavView.write('RIFF', 0, 'ascii'); wavView.write('WAVE', 8, 'ascii'); wavView.write('fmt ', 12, 'ascii')
  wavView.writeUInt32LE(16, 16); wavView.writeUInt32LE(176400, 28); wavView.write('data', 36, 'ascii'); wavView.writeUInt32LE(352800, 40)

  // FLAC STREAMINFO: 44100 Hz, 88200 samples.
  const flac = new Uint8Array(42)
  flac.set(Buffer.from('fLaC'), 0); flac[4] = 0x80; flac[7] = 34
  flac[8 + 10] = 0x0a; flac[8 + 11] = 0xc4; flac[8 + 12] = 0x42; flac[8 + 13] = 0x00; flac[8 + 14] = 0x00; flac[8 + 15] = 0x01; flac[8 + 16] = 0x58; flac[8 + 17] = 0x88

  // MP3: MPEG1 Layer III, 128 kbps, 44.1 kHz, CBR ~2 s (128 kbps = 16000 B/s).
  const mp3 = new Uint8Array(32128)
  mp3.set([0xff, 0xfb, 0x90, 0x64], 0)

  // Ogg Vorbis: sample rate 44100 in the identification header, granule 88200 in the last page.
  const ogg = new Uint8Array(128)
  ogg.set(Buffer.from('OggS'), 0)
  ogg.set(Buffer.from('vorbis'), 29, 'ascii')
  Buffer.from(ogg.buffer).writeUInt32LE(44100, 29 + 11)
  ogg.set(Buffer.from('OggS'), 60)
  Buffer.from(ogg.buffer).writeUInt32LE(88200, 66)

  const reader = makeReader({ 'local:/a.wav': wav, 'local:/b.flac': flac, 'local:/c.mp3': mp3, 'local:/d.ogg': ogg, 'local:/e.m4a': new Uint8Array(16) })
  const wavMeta = await reader.readMetadata('local:/a.wav')
  assert.equal(wavMeta.ext, 'wav')
  assert.ok(Math.abs(wavMeta.interval - 2) < 0.01, 'wav ' + wavMeta.interval)
  const flacMeta = await reader.readMetadata('local:/b.flac')
  assert.equal(flacMeta.ext, 'flac')
  assert.ok(Math.abs(flacMeta.interval - 2) < 0.01, 'flac ' + flacMeta.interval)
  const mp3Meta = await reader.readMetadata('local:/c.mp3')
  assert.equal(mp3Meta.ext, 'mp3')
  assert.ok(Math.abs(mp3Meta.interval - 2) < 0.01, 'mp3 ' + mp3Meta.interval)
  const oggMeta = await reader.readMetadata('local:/d.ogg')
  assert.equal(oggMeta.ext, 'ogg')
  assert.ok(Math.abs(oggMeta.interval - 2) < 0.01, 'ogg ' + oggMeta.interval)
  const m4aMeta = await reader.readMetadata('local:/e.m4a')
  assert.equal(m4aMeta.ext, 'm4a')
  assert.equal(m4aMeta.interval, 0)
})
