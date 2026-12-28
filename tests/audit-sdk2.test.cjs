'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const pako = require('pako')
const { loadTs, esmDefault, esm } = require('./flows-a-helpers.cjs')

const getQrcHex = () => fs.readFileSync(path.join(__dirname, 'fixtures/qrc-lyric-hex.txt'), 'utf8').trim()

// ---------------------------------------------------------------------------
// pako 3 migrations: QRC + KRC lyrics
// ---------------------------------------------------------------------------
test('MS2-01: QQ QRC lyrics decode with pako 3 (Z_SYNC_FLUSH, no constants object)', async() => {
  const { decodeQrc } = loadTs('src/utils/musicSdk/tx/qrcDecode.js', { pako }, { Buffer })
  const xml = await decodeQrc(getQrcHex())
  assert.ok(xml.length > 500, 'QRC should decode to XML instead of empty string')
  assert.match(xml, /<LyricContent|LyricContent="/)
})

test('MS2-02: Kugou KRC decodeLyric returns a string usable by parseLyric', async() => {
  const text = '[ti:test]\n[00:01.00]hello'
  const key = Buffer.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69])
  const deflated = Buffer.from(pako.deflate(Buffer.from(text)))
  for (let i = 0; i < deflated.length; i++) deflated[i] ^= key[i % 16]
  const content = Buffer.concat([Buffer.alloc(4), deflated]).toString('base64')
  const { decodeLyric } = loadTs('src/utils/musicSdk/kg/util.js', {
    pako,
    buffer: { Buffer },
    '../utils': esm({ toMD5: value => value }),
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({}) }) }),
  }, { Buffer })
  const result = await decodeLyric(content)
  assert.equal(typeof result, 'string')
  assert.equal(result, text)
  assert.doesNotThrow(() => result.replace(/\r/g, ''))
})

// ---------------------------------------------------------------------------
// Migu
// ---------------------------------------------------------------------------
function loadMgSongList(httpFetch) {
  return loadTs('src/utils/musicSdk/mg/songList.js', {
    '../../request': esm({ httpFetch }),
    '../../index': esm({ formatPlayCount: value => String(value) }),
    './musicInfo': esm({ filterMusicInfoListV5: list => list }),
    './musicSearch': esm({ createSignature: () => ({ sign: '', deviceId: '' }) }),
    './utils/index': esm({ createHttpFetch: async() => ({}) }),
  }).default
}

test('MS2-03: Migu path-style playlist URLs resolve instead of failing id parse', async() => {
  const requests = []
  const songList = loadMgSongList(url => {
    requests.push(url)
    if (url.includes('playlist/song')) {
      return { promise: Promise.resolve({ body: { code: '000000', data: { songList: [], totalCount: 0 } } }) }
    }
    return { promise: Promise.resolve({ body: { code: '000000', data: { title: 't', imgItem: { img: 'i' }, summary: '', ownerName: 'o', opNumItem: { playNum: 1 } } } }) }
  })
  const result = await songList.getListDetail('https://music.migu.cn/v3/music/playlist/234249115', 1)
  assert.equal(result.info.name, 't')
  assert.equal(requests.length, 2)
})

test('MS2-04: Migu recommendation list reports one page so load-more terminates', async() => {
  const songList = loadMgSongList(() => ({
    promise: Promise.resolve({
      body: { code: '000000', data: { contents: [{ resType: '2021', resId: '1', txt: 'a', img: 'i' }] } },
    }),
  }))
  const result = await songList.getList('recommend', undefined, 1)
  assert.equal(result.list.length, 1)
  assert.equal(result.total, 1)
  assert.equal(result.limit, 1)
})

test('MS2-06: legacy Migu songmid=copyrightId resolves songId through search', async() => {
  const { default: getSongId } = loadTs('src/utils/musicSdk/mg/songId.js', {
    './musicInfo': esm({ getMusicInfo: async id => id === '1125704822' ? { songmid: '1125704822' } : undefined }),
    './musicSearch': esmDefault({ search: async() => ({ list: [{ songmid: '1125704822', copyrightId: '69078803776' }] }) }),
  })
  assert.equal(await getSongId({ songmid: '69078803776', copyrightId: '69078803776', name: 'Rollin On', singer: 'x' }), '1125704822')
  await assert.rejects(getSongId({ songmid: '1', copyrightId: '1', name: 'none', singer: '' }), /获取歌曲信息失败/)
})

test('MS2-07/MS2-23: Migu V5 covers get an origin and hh:mm:ss lengths keep hours', () => {
  const mgInfo = loadTs('src/utils/musicSdk/mg/musicInfo.js', {
    '../../index': esm({ sizeFormate: value => String(value), formatPlayTime: value => String(value) }),
    './utils': esm({ createHttpFetch: async() => ({}) }),
    '../utils': esm({ formatSingerName: list => (list || []).map(item => item.name).join('、') }),
  })
  const v5 = mgInfo.filterMusicInfoListV5([{
    songId: '1',
    songName: 'n',
    singerList: [{ name: 'a' }],
    album: 'al',
    albumId: '1',
    copyrightId: '2',
    duration: 100,
    img3: '/data/oss/x.webp',
    audioFormats: [{ formatType: 'PQ', size: '100' }],
  }])
  assert.equal(v5[0].img, 'http://d.musicapp.migu.cn/data/oss/x.webp')
  const ri = mgInfo.filterMusicInfoList([{
    songId: '1',
    songName: 'n',
    artists: [{ name: 'a' }],
    album: 'al',
    albumId: '1',
    copyrightId: '2',
    length: '01:04:05',
    albumImgs: [{ img: 'https://x' }],
    newRateFormats: [{ formatType: 'PQ', size: '100' }],
  }])
  assert.equal(ri[0].interval, '64:05')
  const short = mgInfo.filterMusicInfoList([{
    songId: '2',
    songName: 'n',
    artists: [{ name: 'a' }],
    album: 'al',
    albumId: '1',
    copyrightId: '2',
    length: '00:04:05',
    albumImgs: [{ img: 'https://x' }],
    newRateFormats: [{ formatType: 'PQ', size: '100' }],
  }])
  assert.equal(short[0].interval, '04:05')
})

function loadMgLyric({ getMusicInfo, getSongId, httpFetch }) {
  return loadTs('src/utils/musicSdk/mg/lyric.js', {
    '../../request': esm({ httpFetch }),
    './musicInfo': esm({ getMusicInfo }),
    './utils/mrc': esm({ decrypt: value => value }),
    './songId': esmDefault(getSongId ?? (async() => '')),
  }).default
}

test('MS2-08/MS2-09/MS2-10: Migu lyric falls back to LRC, tolerates trc failure, skips detail when lrcUrl exists', async() => {
  const calls = []
  const httpFetch = url => {
    calls.push(url)
    if (url.includes('mrc')) return { promise: Promise.reject(new Error('mrc 404')) }
    if (url.includes('trc')) return { promise: Promise.resolve({ statusCode: 404, body: '' }) }
    return { promise: Promise.resolve({ statusCode: 200, body: '[00:01.00]hello' }) }
  }
  const lyric = loadMgLyric({ getMusicInfo: async() => undefined, httpFetch })
  const mrcFallback = await lyric.getLyric({ songmid: '1', mrcUrl: 'http://mrc', lrcUrl: 'http://lrc', trcUrl: '' }).promise
  assert.match(mrcFallback.lyric, /hello/)

  const trc = await lyric.getLyric({ songmid: '1', mrcUrl: '', lrcUrl: 'http://lrc', trcUrl: 'http://trc' }).promise
  assert.match(trc.lyric, /hello/)
  assert.equal(trc.tlyric, '')

  let detailCalls = 0
  const noDetail = loadMgLyric({
    getMusicInfo: async() => { detailCalls++; return undefined },
    httpFetch: () => ({ promise: Promise.resolve({ statusCode: 200, body: '[00:01.00]hello' }) }),
  })
  const direct = await noDetail.getLyric({ songmid: 'legacy', lrcUrl: 'http://lrc' }).promise
  assert.match(direct.lyric, /hello/)
  assert.equal(detailCalls, 0)

  const legacy = loadMgLyric({
    getMusicInfo: async id => id === '1125704822' ? { songmid: '1125704822', lrcUrl: 'http://lrc', mrcUrl: '', trcUrl: '' } : undefined,
    getSongId: async() => '1125704822',
    httpFetch: () => ({ promise: Promise.resolve({ statusCode: 200, body: '[00:01.00]hello' }) }),
  })
  const mapped = await legacy.getLyric({ songmid: '69078803776', copyrightId: '69078803776', name: 'n', singer: 's' }).promise
  assert.match(mapped.lyric, /hello/)
})

test('MS2-11: Migu suggestion endpoint HTML degrades to an empty list without retry storm', async() => {
  let calls = 0
  const tip = loadTs('src/utils/musicSdk/mg/tipSearch.js', {
    '../../request': esm({
      httpFetch: () => {
        calls++
        return { promise: Promise.resolve({ statusCode: 200, body: '<!doctype html><html></html>' }), cancelHttp() {} }
      },
    }),
  }).default
  assert.deepEqual(Array.from(await tip.search('周杰伦')), [])
  assert.equal(calls, 1)
  const ok = loadTs('src/utils/musicSdk/mg/tipSearch.js', {
    '../../request': esm({
      httpFetch: () => ({
        promise: Promise.resolve({ statusCode: 200, body: { code: '000000', data: { songs: [{ name: '晴天', singerName: '周杰伦' }] } } }),
        cancelHttp() {},
      }),
    }),
  }).default
  assert.deepEqual(Array.from(await ok.search('晴天')), ['晴天 - 周杰伦'])
})

test('MS2-26: Migu song search retries transient failures', async() => {
  let calls = 0
  const search = loadTs('src/utils/musicSdk/mg/musicSearch.js', {
    '../../request': esm({
      httpFetch: () => {
        calls++
        if (calls < 3) return { promise: Promise.resolve({ body: { code: '999999', info: 'busy' } }) }
        return {
          promise: Promise.resolve({
            body: {
              code: '000000',
              songResultData: {
                totalCount: 1,
                resultList: [[{ songId: '1', copyrightId: '2', name: 'n', singerList: [{ name: 'a' }], album: 'al', albumId: '1', duration: 100, audioFormats: [] }]],
              },
            },
          }),
        }
      },
    }),
    '../../index': esm({ sizeFormate: value => String(value), formatPlayTime: value => String(value) }),
    '../utils': esm({ toMD5: value => value, formatSingerName: list => (list || []).map(item => item.name).join('、') }),
  }).default
  const result = await search.search('n', 1, 20)
  assert.equal(calls, 3)
  assert.equal(result.list.length, 1)
})

// ---------------------------------------------------------------------------
// NetEase / Kuwo / Kugou
// ---------------------------------------------------------------------------
test('MS2-05/MS2-29: NetEase cookie is per-playlist and path-style playlist URLs resolve', async() => {
  const calls = []
  const wySongList = loadTs('src/utils/musicSdk/wy/songList.js', {
    '../../request': esm({
      httpFetch: (url, options) => {
        calls.push({ url, headers: options?.headers ?? {} })
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 200,
              playlist: { name: 'p', coverImgUrl: 'c', description: '', playCount: 1, creator: { nickname: 'u' }, trackIds: [{ id: 1 }], tracks: [] },
              privileges: [],
            },
          }),
        }
      },
    }),
    '../../index': esm({ formatPlayTime: value => String(value), sizeFormate: value => String(value), dateFormat: value => String(value), formatPlayCount: value => String(value) }),
    './musicDetail': esmDefault({ getList: async ids => ({ source: 'wy', list: ids.map(id => ({ songmid: id })) }) }),
    './utils/index': esm({ eapiRequest: () => ({ promise: Promise.reject(new Error('unused')) }) }),
    '../utils': esm({ formatSingerName: list => (list || []).map(item => item.name).join('、') }),
  }).default
  await wySongList.getListDetail('123###SECRET_TOKEN', 1)
  await wySongList.getListDetail('456', 1)
  assert.equal(calls[0].headers.Cookie, 'MUSIC_U=SECRET_TOKEN')
  assert.equal(calls[1].headers.Cookie, undefined)
  assert.equal((await wySongList.getListId('https://music.163.com/playlist/123')).id, '123')
  assert.equal((await wySongList.getListId('https://music.163.com/playlist/123/456/?userid=1')).id, '123')
})

test('MS2-19: Kuwo leaderboard retries malformed/non-200 bodies instead of throwing SyntaxError', async() => {
  let calls = 0
  const kwBoard = loadTs('src/utils/musicSdk/kw/leaderboard.js', {
    '../../request': esm({
      httpFetch: () => {
        calls++
        return { promise: Promise.resolve({ statusCode: 500, body: '<html>error</html>' }) }
      },
    }),
    '../../index': esm({ formatPlayTime: value => String(value), decodeName: value => value }),
    './util': esm({
      formatSinger: value => value,
      wbdCrypto: {
        buildParam: () => 'x',
        decodeData: body => JSON.parse(Buffer.from(body, 'base64').toString()),
      },
    }),
  }, { Buffer }).default
  await assert.rejects(kwBoard.getList('93', 1), /try max num/)
  assert.equal(calls, 3)
})

test('MS2-20: Kuwo search skips one malformed item instead of failing the whole page', async() => {
  const kwSearch = loadTs('src/utils/musicSdk/kw/musicSearch.js', {
    '../../request': esm({
      httpFetch: () => ({
        promise: Promise.resolve({
          body: {
            TOTAL: '2',
            SHOW: '1',
            abslist: [
              { MUSICRID: 'MUSIC_1', SONGNAME: 'bad', ARTIST: 'a', DURATION: '100' },
              { MUSICRID: 'MUSIC_2', N_MINFO: 'level:128,bitrate:128,format:mp3,size:1M', SONGNAME: 'ok', ARTIST: 'a', DURATION: '100' },
            ],
          },
        }),
      }),
    }),
    '../../index': esm({ formatPlayTime: value => String(value), decodeName: value => value }),
    './util': esm({ formatSinger: value => value }),
  }).default
  const result = await kwSearch.search('x', 1, 30)
  assert.equal(result.list.length, 1)
  assert.equal(result.list[0].name, 'ok')
})

test('MS2-21/MS2-31/MS2-32: Kugou lyric timelength handles old/new interval units and bad bodies', async() => {
  const urls = []
  const kgLyric = loadTs('src/utils/musicSdk/kg/lyric.js', {
    '../../request': esm({
      httpFetch: url => {
        urls.push(url)
        return { promise: Promise.resolve({ body: {}, statusCode: 200 }) }
      },
    }),
    './util': esm({ decodeLyric: async() => '' }),
    '../../index': esm({ decodeName: value => value }),
  }).default
  assert.equal(kgLyric.getIntv('04:29'), 269000)
  assert.equal(kgLyric.getIntv('--/--'), 0)
  await kgLyric.getLyric({ name: 'song', hash: 'abc', _interval: 269, interval: '04:29' }).promise.catch(() => {})
  await kgLyric.getLyric({ name: 'song', hash: 'abc', _interval: 269000, interval: '04:29' }).promise.catch(() => {})
  await kgLyric.getLyric({ name: 'song', hash: 'abc', interval: '--/--' }).promise.catch(() => {})
  assert.deepEqual(urls.map(url => url.match(/timelength=(\d+)/)[1]), ['269000', '269000', '0'])
  // Non-JSON 200 body no longer throws TypeError; it rejects with a clear error.
  await assert.rejects(kgLyric.getLyric({ name: 'song', hash: 'abc', interval: '04:29' }).promise, /Get lyric failed/)
})

test('MS2-24: Kuwo reply images are URI-decoded like top-level comment images', () => {
  const comment = loadTs('src/utils/musicSdk/kw/comment.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({}) }) }),
    '../../index': esm({ dateFormat2: value => String(value) }),
  }).default
  const list = comment.filterComment([{
    id: 1,
    msg: 'm',
    time: '1',
    u_name: 'u',
    u_pic: '',
    u_id: 1,
    like_num: 1,
    mpic: 'http%3A%2F%2Fa',
    child_comments: [{ id: 2, msg: 'c', time: '1', u_name: 'u', u_pic: '', u_id: 1, like_num: 1, mpic: 'http%3A%2F%2Fb' }],
  }])
  assert.deepEqual(Array.from(list[0].images), ['http://a'])
  assert.deepEqual(Array.from(list[0].reply[0].images), ['http://b'])
})

test('MS2-25: Kugou special list reads song_count as total', () => {
  const songList = loadTs('src/utils/musicSdk/kg/songList.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({}) }) }),
    '../../index': esm({ decodeName: value => value, formatPlayTime: value => String(value), sizeFormate: value => String(value), dateFormat: value => String(value), formatPlayCount: value => String(value) }),
    './vendors/infSign.min': esmDefault(() => {}),
    './util': esm({ signatureParams: () => '' }),
  }).default
  const list = songList.filterList([{
    specialid: 1,
    specialname: 'n',
    nickname: 'a',
    img: 'i',
    publish_time: '2023-01-10 19:31:00',
    total_play_count: '1万',
    song_count: 12,
    songcount: undefined,
    grade: 0,
    intro: '',
  }])
  assert.equal(list[0].total, 12)
})

test('MS2-36: Kugou/Migu comment dates parse non-ISO strings without relying on Hermes Date.parse', () => {
  const kgComment = loadTs('src/utils/musicSdk/kg/comment.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({}) }) }),
    '../../index': esm({ decodeName: value => value, dateFormat2: value => String(value) }),
    './util': esm({ signatureParams: () => '' }),
  }).default
  const kgTime = new Date(2026, 11, 28, 15, 53, 12).getTime()
  const kgList = kgComment.filterComment([{ id: 1, content: 'c', addtime: '2026-12-28 15:53:12', user_name: 'u', user_pic: '', user_id: 1, like: { likenum: 0 }, reply_num: 0 }])
  assert.equal(kgList[0].timeStr, String(kgTime))

  const mgComment = loadTs('src/utils/musicSdk/mg/comment.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({}) }) }),
    './songId': esmDefault(async() => '1'),
    '../../index': esm({ dateFormat2: value => String(value) }),
  }).default
  const mgTime = new Date(2026, 11, 16, 23, 58, 0).getTime()
  const mgList = mgComment.filterComment([{
    commentId: 1,
    commentInfo: 'c',
    commentTime: '2026-12-16 23:58',
    user: { nickName: 'u', userId: 1 },
    opNumItem: { thumbNum: 0 },
    replyTotalCount: 0,
    replyComments: [],
  }])
  assert.equal(mgList[0].timeStr, String(mgTime))
})

test('MS2-33: Migu comment page 2 lazily fills its cursor when page 1 was not loaded', async() => {
  const calls = []
  const comment = loadTs('src/utils/musicSdk/mg/comment.js', {
    '../../request': esm({
      httpFetch: url => {
        calls.push(url)
        const page1 = url.includes('commentId=&')
        const id = page1 ? 'a' : 'b'
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: '000000',
              data: {
                commentNums: 3,
                comments: page1
                  ? [{ commentId: 'a', commentInfo: '1', commentTime: '2026-12-16 23:58', user: { nickName: 'u', userId: 1 }, opNumItem: { thumbNum: 0 }, replyTotalCount: 0 }, { commentId: 'b', commentInfo: '2', commentTime: '2026-12-16 23:58', user: { nickName: 'u', userId: 1 }, opNumItem: { thumbNum: 0 }, replyTotalCount: 0 }]
                  : [{ commentId: id, commentInfo: '3', commentTime: '2026-12-16 23:58', user: { nickName: 'u', userId: 1 }, opNumItem: { thumbNum: 0 }, replyTotalCount: 0 }],
              },
            },
          }),
        }
      },
    }),
    './songId': esmDefault(async() => '1'),
    '../../index': esm({ dateFormat2: value => String(value) }),
  }).default
  const result = await comment.getComment({ songId: '1' }, 2, 2)
  assert.equal(calls.length, 2)
  assert.equal(result.comments.length, 1)
  assert.equal(result.comments[0].id, 'b')
  assert.match(calls[1], /commentId=b/)
})

// ---------------------------------------------------------------------------
// Cross-source matching + fallback
// ---------------------------------------------------------------------------
test('MS2-17: findMusic matches songs whose interval is unknown (--/--)', async() => {
  const kwList = [{ name: 'Song', singer: 'A', albumName: '', interval: '--/--', source: 'kw', songmid: '1' }]
  const sdk = loadTs('src/utils/musicSdk/index.js', {
    './kw': esmDefault({ musicSearch: { search: async() => ({ list: kwList }) } }),
    './kg': esmDefault({ musicSearch: { search: async() => ({ list: [] }) } }),
    './tx': esmDefault({ musicSearch: { search: async() => ({ list: [] }) } }),
    './wy': esmDefault({ musicSearch: { search: async() => ({ list: [] }) } }),
    './mg': esmDefault({ musicSearch: { search: async() => ({ list: [] }) } }),
    './bili': esmDefault({ musicSearch: { search: async() => ({ list: [] }) } }),
    './xm': esmDefault({}),
    './api-source': esm({ supportQuality: {} }),
    './versionChars': esm({ versionChars: ['live'] }),
  })
  assert.equal((await sdk.findMusic({ name: 'Song', singer: 'A', albumName: '', interval: '--/--', source: 'local' })).length, 1)
})

test('MS2-34: QQ fallback requests the configured quality first and downgrades on empty purl', async() => {
  const calls = []
  const { getFallbackMusicUrl } = loadTs('src/utils/musicSdk/fallbackUrl.ts', {
    '@/utils/request': esm({
      httpFetch: url => {
        calls.push(url)
        const data = JSON.parse(decodeURIComponent(url.split('data=')[1]))
        const filename = data.req_0.param.filename?.[0] ?? ''
        if (filename.startsWith('F000')) {
          return { promise: Promise.resolve({ body: { req_0: { code: 0, data: { sip: ['http://s/'], midurlinfo: [{ filename, purl: '' }] } } } }) }
        }
        if (filename.startsWith('M800')) {
          return { promise: Promise.resolve({ body: { req_0: { code: 0, data: { sip: ['http://s/'], midurlinfo: [{ filename, purl: 'M800mid.mp3?vkey=x' }] } } } }) }
        }
        return { promise: Promise.resolve({ body: { req_0: { code: 0, data: { sip: ['http://s/'], midurlinfo: [{ filename: 'C400mid.m4a', purl: 'C400mid.m4a?vkey=x' }] } } } }) }
      },
    }),
  })
  const info = { source: 'tx', songmid: 'mid', strMediaMid: 'mid', meta: {} }
  const high = await getFallbackMusicUrl(info, 'flac')
  assert.equal(high.type, '320k')
  assert.match(high.url, /M800mid\.mp3/)
  assert.equal(calls.length, 2)
  assert.match(decodeURIComponent(calls[0].split('data=')[1]), /F000mid\.flac/)
  assert.match(decodeURIComponent(calls[1].split('data=')[1]), /M800mid\.mp3/)
})
