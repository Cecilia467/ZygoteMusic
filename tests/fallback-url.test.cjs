const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils/musicSdk/fallbackUrl.ts'), 'utf8'), {
  fileName: 'fallbackUrl.ts',
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText

function load(handler) {
  const exports = {}
  const httpFetch = (url, options) => ({ promise: Promise.resolve(handler(url, options)) })
  vm.runInNewContext(code, { exports, module: { exports }, require: name => name === '@/utils/request' ? { httpFetch } : {}, console })
  return exports
}

test('fallback resolver: Kuwo 128k returns HTTP CDN URL and upgrades failed flac to 320k', async () => {
  const calls = []
  const { getFallbackMusicUrl } = load((url) => {
    calls.push(url)
    if (/format=flac/.test(url)) return { body: { code: -1, msg: 'refuse request!', url: '' } }
    if (/br=320kmp3/.test(url)) return { body: { code: 200, url: 'https://kw-bj.kuwo.cn/abc/320.mp3' } }
    return { body: { code: 200, url: 'https://kw-bj.kuwo.cn/abc/128.mp3' } }
  })
  const info = { source: 'kw', songmid: '228908', meta: {} }
  const normal = await getFallbackMusicUrl(info, '128k')
  assert.deepEqual({ url: normal.url, type: normal.type }, { url: 'http://kw-bj.kuwo.cn/abc/128.mp3', type: '128k' })
  assert.match(calls[0], /rid=MUSIC_228908&format=mp3&response=url/)

  calls.length = 0
  const high = await getFallbackMusicUrl(info, 'flac')
  assert.deepEqual({ url: high.url, type: high.type }, { url: 'http://kw-bj.kuwo.cn/abc/320.mp3', type: '320k' })
  assert.equal(calls.length, 2)
  assert.match(calls[0], /format=flac/)
  assert.match(calls[1], /br=320kmp3/)
})

test('fallback resolver: non-Kuwo sources are untouched and empty responses return null', async () => {
  const { getFallbackMusicUrl } = load(() => ({ body: { code: 200, url: '' } }))
  assert.equal(await getFallbackMusicUrl({ source: 'wy', songmid: '186016', meta: {} }, '128k'), null)
  assert.equal(await getFallbackMusicUrl({ source: 'kw', songmid: '1', meta: {} }, '128k'), null)
  assert.equal(await getFallbackMusicUrl({ source: 'kw', meta: {} }, '128k'), null)
})
