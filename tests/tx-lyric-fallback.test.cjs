const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, esm } = require('./flows-a-helpers.cjs')

const LRC = '[ti:晴天]\n[ar:周杰伦]\n[00:00.00]晴天 - 周杰伦\n[00:12.50]故事的小黄花\n'
const TRANS = '[00:12.50]The little yellow flower\n'
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64')

function loadTxLyric({ newApi, legacy, songInfo = { songId: 97773 }, musicInfo } = {}) {
  const calls = []
  // loadTs mocks are synchronous module factories; wrap resolved bodies so both
  // paths behave like the real httpFetch promise.
  const wrappedFetch = (url, options) => {
    calls.push({ url, options })
    const source = url.includes('/lyric/fcgi-bin/fcg_query_lyric_new.fcg') ? legacy : newApi
    let body
    try { body = typeof source === 'function' ? source(url) : source } catch (err) { return { promise: Promise.reject(err) } }
    if (body && typeof body.then === 'function') return { promise: body.then((b) => ({ body: b })) }
    return { promise: Promise.resolve({ body }) }
  }
  const mod = loadTs('src/utils/musicSdk/tx/lyric.js', {
    '../../request': esm({ httpFetch: wrappedFetch }),
    './musicInfo': esmDefault(async() => {
      if (musicInfo === null) throw new Error('song detail unavailable')
      return musicInfo ?? { songId: songInfo.songId }
    }),
    './qrcDecode': esm({ decodeQrc: async(text) => text === 'qrc-lrc' ? '[00:01.00]new api lyric' : '' }),
    '../../index': esm({ decodeName: (text) => text }),
  }, { Buffer })
  return { lyric: mod.default, calls }
}

test('tx lyric: legacy endpoint is used when the new musicu endpoint rejects with 500001', async() => {
  const { lyric, calls } = loadTxLyric({
    newApi: { code: 500001 },
    legacy: { retcode: 0, code: 0, lyric: b64(LRC), trans: b64(TRANS) },
  })
  const info = await lyric.getLyric({ songId: 97773, songmid: '0039MnYb0qxYhV' }).promise
  assert.match(info.lyric, /\[00:12\.50\]故事的小黄花/)
  assert.match(info.tlyric, /The little yellow flower/)
  assert.equal(info.rlyric, '')
  assert.ok(calls.some((c) => c.url.includes('u.y.qq.com/cgi-bin/musicu.fcg')))
  const legacyCall = calls.find((c) => c.url.includes('c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg'))
  assert.ok(legacyCall, 'legacy lyric endpoint was requested')
  assert.match(legacyCall.url, /songmid=0039MnYb0qxYhV/)
})

test('tx lyric: new QRC endpoint wins when it returns usable data', async() => {
  const { lyric } = loadTxLyric({
    newApi: { code: 0, req: { code: 0, data: { lyric: 'qrc-lrc', trans: '', roma: '' } } },
    legacy: { retcode: -1 },
  })
  const info = await lyric.getLyric({ songId: 97773, songmid: '0039MnYb0qxYhV' }).promise
  assert.match(info.lyric, /new api lyric/)
})

test('tx lyric: saved songs without a numeric song id still resolve through the legacy endpoint', async() => {
  const { lyric, calls } = loadTxLyric({
    newApi: { code: 500001 },
    legacy: { retcode: 0, code: 0, lyric: b64(LRC), trans: '' },
    musicInfo: null,
  })
  const info = await lyric.getLyric({ songId: undefined, songmid: '0039MnYb0qxYhV' }).promise
  assert.match(info.lyric, /故事的小黄花/)
  assert.ok(calls.some((c) => c.url.includes('c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg')))
})

test('tx lyric: rejects only after both endpoints fail', async() => {
  const { lyric } = loadTxLyric({
    newApi: { code: 500001 },
    legacy: { retcode: 0, code: 0, lyric: '', trans: '' },
  })
  await assert.rejects(() => lyric.getLyric({ songId: 97773, songmid: '0039MnYb0qxYhV' }).promise, /Get lyric failed/)
})
