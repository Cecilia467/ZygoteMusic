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

test('fallback resolver: NetEase public API sends cookie/Referer and reports the real quality', async () => {
  const calls = []
  const { getFallbackMusicUrl } = load((url, options) => {
    calls.push({ url, headers: options.headers })
    return { body: { data: [{ id: 1901371647, code: 200, url: 'http://m702.music.126.net/abc.mp3', br: 128008, type: 'mp3' }] } }
  })
  const info = { source: 'wy', songmid: '1901371647', meta: {} }
  const result = await getFallbackMusicUrl(info, '320k')
  assert.deepEqual({ url: result.url, type: result.type }, { url: 'http://m702.music.126.net/abc.mp3', type: '128k' })
  assert.match(calls[0].url, /^http:\/\/music\.163\.com\/api\/song\/enhance\/player\/url\?ids=\[1901371647\]&br=320000$/)
  assert.equal(calls[0].headers.Cookie, 'os=pc; appver=2.9.7')
  assert.equal(calls[0].headers.Referer, 'https://music.163.com/')
  // Unavailable songs (code 404 / empty url) try the lower level and then give up.
  const emptyCalls = []
  const { getFallbackMusicUrl: getEmpty } = load((url) => {
    emptyCalls.push(url)
    return { body: { data: [{ id: 186016, code: 404, url: null }] } }
  })
  assert.equal(await getEmpty(info, '320k'), null)
  assert.equal(emptyCalls.length, 2)
})

test('fallback resolver: QQ vkey without filename returns sip + purl and maps the format', async () => {
  const calls = []
  const { getFallbackMusicUrl } = load((url, options) => {
    calls.push({ url, headers: options.headers })
    return {
      body: {
        req_0: {
          code: 0,
          data: {
            sip: ['http://aqqmusic.tc.qq.com/'],
            midurlinfo: [{ filename: 'C4000042rlGx2WHBrG.m4a', purl: 'C4000042rlGx2WHBrG.m4a?guid=10000&vkey=abc' }],
          },
        },
      },
    }
  })
  const result = await getFallbackMusicUrl({ source: 'tx', songmid: '0042rlGx2WHBrG', meta: {} }, '128k')
  assert.deepEqual({ url: result.url, type: result.type }, {
    url: 'http://aqqmusic.tc.qq.com/C4000042rlGx2WHBrG.m4a?guid=10000&vkey=abc',
    type: '128k',
  })
  const data = JSON.parse(decodeURIComponent(calls[0].url.split('data=')[1]))
  assert.deepEqual(data.req_0.param.songmid, ['0042rlGx2WHBrG'])
  assert.equal(data.req_0.param.filename, undefined)
  assert.equal(calls[0].headers.Referer, 'https://y.qq.com/')

  // VIP/login-only songs come back with an empty purl -> null.
  const { getFallbackMusicUrl: getEmpty } = load(() => ({ body: { req_0: { code: 0, data: { sip: [], midurlinfo: [{ purl: '' }] } } } }))
  assert.equal(await getEmpty({ source: 'tx', songmid: '0039MnYb0qxYhV', meta: {} }, '128k'), null)
})

test('fallback resolver: Kugou free song resolves to an HTTP CDN URL, VIP returns null', async () => {
  const calls = []
  const { getFallbackMusicUrl } = load((url) => {
    calls.push(url)
    return {
      body: {
        status: 1,
        url: 'https://sharefs.kugou.com/abc/128.mp3',
        extName: 'mp3',
        bitRate: 128000,
      },
    }
  })
  const info = { source: 'kg', hash: '48c685f679ffc7cf08b8a8341ca9db44', _types: { '320k': { hash: 'hq-hash' } }, meta: {} }
  const result = await getFallbackMusicUrl(info, '128k')
  assert.deepEqual({ url: result.url, type: result.type }, { url: 'http://sharefs.kugou.com/abc/128.mp3', type: '128k' })
  assert.match(calls[0], /getSongInfo\.php\?cmd=playInfo&hash=48c685f679ffc7cf08b8a8341ca9db44$/)

  const { getFallbackMusicUrl: getEmpty } = load(() => ({ body: { status: 0, errcode: 0, url: '', error: '需要付费' } }))
  assert.equal(await getEmpty({ source: 'kg', hash: 'b3a52a7a958bf0aed0ebfba2e9a818b7', meta: {} }, '128k'), null)
})

test('fallback resolver: unsupported sources and missing ids return null without throwing', async () => {
  const { getFallbackMusicUrl } = load(() => { throw new Error('should not be called') })
  assert.equal(await getFallbackMusicUrl({ source: 'mg', copyrightId: '60054701923', meta: {} }, '128k'), null)
  assert.equal(await getFallbackMusicUrl({ source: 'kw', meta: {} }, '128k'), null)
  assert.equal(await getFallbackMusicUrl({ source: 'wy', meta: {} }, '128k'), null)
  assert.equal(await getFallbackMusicUrl({ source: 'tx', meta: {} }, '128k'), null)
  assert.equal(await getFallbackMusicUrl({ source: 'kg', meta: {} }, '128k'), null)

  const { getFallbackMusicUrl: getThrowing } = load(() => { throw new Error('network down') })
  assert.equal(await getThrowing({ source: 'wy', songmid: '1', meta: {} }, '128k'), null)
})
