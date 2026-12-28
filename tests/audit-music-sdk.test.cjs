'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, esm } = require('./flows-a-helpers.cjs')

// ---------------------------------------------------------------------------
// NetEase lyrics
// ---------------------------------------------------------------------------
function loadWyLyric(body) {
  return loadTs('src/utils/musicSdk/wy/lyric.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({ body }) }) }),
    './utils/crypto': esm({ eapi: () => ({}) }),
  }).default
}

test('MS-05/MS-29: NetEase YRC keeps translations/romanisation and matches across minute boundaries', async() => {
  const yrc = [
    JSON.stringify({ t: 59990, c: [{ tx: 'Hello' }] }),
    JSON.stringify({ t: 65000, c: [{ tx: 'World' }] }),
  ].join('\n')
  const ytlrc = [
    JSON.stringify({ t: 60000, c: [{ tx: '你好' }] }),
    JSON.stringify({ t: 65000, c: [{ tx: '世界' }] }),
  ].join('\n')
  const yromalrc = [
    JSON.stringify({ t: 59990, c: [{ tx: 'HELLO' }] }),
    JSON.stringify({ t: 65000, c: [{ tx: 'WORLD' }] }),
  ].join('\n')
  const lyric = loadWyLyric({
    code: 200,
    yrc: { lyric: yrc },
    ytlrc: { lyric: ytlrc },
    yromalrc: { lyric: yromalrc },
    lrc: { lyric: '[00:59.99]Hello\n[01:05.00]World' },
  })
  const info = await lyric(1).promise
  assert.match(info.lyric, /\[00:59\.990\]Hello/)
  assert.match(info.lyric, /\[01:05\.000\]World/)
  assert.match(info.tlyric, /你好/)
  assert.match(info.tlyric, /世界/)
  assert.match(info.rlyric, /HELLO/)
  assert.match(info.rlyric, /WORLD/)
})

// ---------------------------------------------------------------------------
// QQ lyrics
// ---------------------------------------------------------------------------
test('MS-06: an early unmatched translation/roma line does not discard the rest', async() => {
  const body = {
    code: 0,
    req: {
      code: 0,
      data: {
        lyric: '[00:12.00]Hello\n[00:20.00]World',
        trans: '[00:00.00]Credit\n[00:12.00]你好\n[00:20.00]世界',
        roma: '[0,100]Credit\n[12000,1000]Ni\n[20000,1000]Hao',
      },
    },
  }
  const mod = loadTs('src/utils/musicSdk/tx/lyric.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({ body }) }) }),
    './musicInfo': esmDefault(async() => ({ songId: 1 })),
    './qrcDecode': esm({ decodeQrc: async text => text }),
    '../../index': esm({ decodeName: text => text }),
  })
  const info = await mod.default.getLyric({ songId: 1, songmid: 'x' }).promise
  assert.match(info.lyric, /Hello/)
  assert.match(info.tlyric, /你好/)
  assert.match(info.tlyric, /世界/)
  assert.doesNotMatch(info.tlyric, /Credit/)
  assert.match(info.rlyric, /Ni/)
  assert.match(info.rlyric, /Hao/)
  assert.doesNotMatch(info.rlyric, /Credit/)
})

// ---------------------------------------------------------------------------
// NetEase search pagination metadata
// ---------------------------------------------------------------------------
test('MS-07: page 2 of NetEase search keeps the total reported on page 1', async() => {
  const responses = [
    { code: 200, data: { totalCount: 335, resources: [{ baseInfo: { id: 1, name: 'a' } }], hasMore: true } },
    { code: 200, data: { resources: [{ baseInfo: { id: 21, name: 'b' } }], hasMore: true } },
  ]
  const search = loadTs('src/utils/musicSdk/wy/musicSearch.js', {
    './musicDetail': esmDefault({ filterList: ({ songs }) => songs.map(s => ({ songmid: s.id, name: s.name, source: 'wy' })) }),
    './utils/index': esm({ eapiRequest: () => ({ promise: Promise.resolve({ body: responses.shift() }) }) }),
  }).default
  const page1 = await search.search('晴天', 1, 30)
  assert.equal(page1.total, 335)
  assert.equal(page1.allPage, 17)
  const page2 = await search.search('晴天', 2, 30)
  assert.equal(page2.total, 335)
  assert.equal(page2.allPage, 17)
})

// ---------------------------------------------------------------------------
// Deeplink parsing / validation
// ---------------------------------------------------------------------------
test('MS-08: deeplink query values may contain "="', () => {
  const { parseLinkQuery } = loadTs('src/core/init/deeplink/index.ts', {
    'react-native': { Linking: { addEventListener() {}, getInitialURL: async() => null }, Platform: { OS: 'android' } },
    './utils': { errorDialog() {} },
    './musicAction': { handleMusicAction: async() => {} },
    './playerAction': { handlePlayerAction: async() => {} },
    './songlistAction': { handleSonglistAction: async() => {} },
    '@/utils/fs': { extname: () => '', stat: async() => ({}) },
    './fileAction': { handleFileMusicAction: async() => {}, handleFileJSAction: async() => {}, handleFileLXMCAction: async() => {} },
    './launch': { getLaunchTargetKey: () => '', launchArgumentsToTarget: () => null, launchItemToTarget: () => null, launchUrlToTarget: () => null },
  })
  const params = parseLinkQuery('source=kw&url=https://y.qq.com/n/ryqq/taoge.html?id=123&empty')
  assert.equal(params.source, 'kw')
  assert.equal(params.url, 'https://y.qq.com/n/ryqq/taoge.html?id=123')
  assert.equal(params.empty, '')
})

test('MS-28: deeplink dataVerify rejects empty required strings', () => {
  const { dataVerify } = loadTs('src/core/init/deeplink/utils.js', {
    '@/utils/tools': esm({ tipDialog: async() => {} }),
  })
  const rules = [{ key: 'name', types: ['string'], required: true, max: 200 }]
  assert.throws(() => dataVerify(rules, { name: '   ' }), /name missing/)
  assert.throws(() => dataVerify(rules, { name: '' }), /name missing/)
  assert.equal(dataVerify(rules, { name: 'ok' }).name, 'ok')
})

test('MS-09: deeplink playback keeps the per-quality kugou hash', async() => {
  let added = null
  const { handleMusicAction } = loadTs('src/core/init/deeplink/musicAction.js', {
    '@/utils': esm({ decodeName: value => value, toNewMusicInfo: value => value }),
    './utils': esm({ dataVerify: (rules, data) => data, qualityFilter: (source, types) => types }),
    '@/store/player/state': esmDefault({ playMusicInfo: { musicInfo: null } }),
    '@/config/constant': esm({ LIST_IDS: { PLAY_LATER: 'play_later' } }),
    '@/core/player/player': esm({ playNext() {} }),
    '@/core/music/utils': esm({ getOtherSource: async() => [] }),
    '@/core/player/tempPlayList': esm({ addTempPlayList: list => { added = list } }),
  })
  await handleMusicAction('play', {
    data: {
      name: 'n',
      singer: 's',
      source: 'kg',
      songmid: 'mid',
      hash: '128hash',
      interval: '03:00',
      albumName: 'a',
      types: [
        { type: '128k', size: null, hash: '128hash' },
        { type: '320k', size: null, hash: 'hqhash' },
      ],
    },
  })
  assert.ok(added)
  const musicInfo = added[0].musicInfo
  assert.equal(musicInfo._types['128k'].hash, '128hash')
  assert.equal(musicInfo._types['320k'].hash, 'hqhash')
})

// ---------------------------------------------------------------------------
// Bilibili
// ---------------------------------------------------------------------------
const loadM3u8 = () => loadTs('src/utils/musicSdk/bili/m3u8.js')

function loadPlayurl({ fetchJson, fetchText, getView }) {
  return loadTs('src/utils/musicSdk/bili/playurl.js', {
    './request': esm({ fetchJson, fetchText, refreshBuvidCookie: async() => {} }),
    './musicInfo': esm({ getView }),
    './util': esm({ normalizeMediaUrl: value => String(value ?? '').trim() }),
    './m3u8': loadM3u8(),
  })
}

const MASTER_M3U8 = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="zh",DEFAULT=YES,URI="audio.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=640x360,AUDIO="aud"',
  'video.m3u8',
].join('\n')
const MEDIA_M3U8 = ['#EXTM3U', '#EXTINF:2.0,', 'seg-0.m4s'].join('\n')

test('MS-02/MS-20: Bilibili audio-only HLS is playable with a type but rejected for download', async() => {
  let viewCalls = 0
  const fetchText = async url => url.includes('master') ? MASTER_M3U8 : MEDIA_M3U8
  const playurl = loadPlayurl({
    fetchJson: async() => ({ code: 0, data: { durl: [{ url: 'https://cdn/v/master.m3u8' }] } }),
    fetchText,
    getView: async() => { viewCalls++; return { cid: 11, aid: 22 } },
  })
  const info = { bvid: 'BV1test', cid: '11', aid: '22' }
  const play = await playurl.resolveBiliAudio(info)
  assert.equal(play.audioOnly, true)
  assert.equal(play.type, '128k')
  assert.match(play.url, /audio\.m3u8$/)
  assert.equal(viewCalls, 0, 'cid/aid already known: must not call view')
  await assert.rejects(playurl.resolveBiliAudio(info, '128k', { forDownload: true }), /audio-only/)
})

test('MS-03: known cid/aid are enough even when the view endpoint fails', async() => {
  const playurl = loadPlayurl({
    fetchJson: async() => ({ code: 0, data: { dash: { audio: [{ baseUrl: 'https://cdn/audio.m4s', bandwidth: 128000 }] } } }),
    fetchText: async() => '',
    getView: async() => { throw new Error('view 412') },
  })
  const result = await playurl.resolveBiliAudio({ bvid: 'BV1test', cid: '11', aid: '22' })
  assert.equal(result.url, 'https://cdn/audio.m4s')
  assert.equal(result.audioOnly, true)
  // Without cid the view endpoint is still consulted.
  await assert.rejects(playurl.resolveBiliAudio({ bvid: 'BV1test' }), /view 412/)
})

test('MS-04: DASH picks backups when baseUrl is empty and exposes backupUrls', () => {
  const playurl = loadPlayurl({
    fetchJson: async() => ({}),
    fetchText: async() => '',
    getView: async() => ({}),
  })
  const picked = playurl.pickDashAudio({
    dash: {
      audio: [{ baseUrl: '', backupUrl: ['https://b1/audio.m4s', 'https://b2/audio.m4s'], bandwidth: 128000 }],
    },
  })
  assert.equal(picked.url, 'https://b1/audio.m4s')
  assert.deepEqual(Array.from(picked.backupUrls), ['https://b2/audio.m4s'])

  const withPrimary = playurl.pickDashAudio({
    dash: {
      audio: [{ baseUrl: 'https://p/audio.m4s', backup_url: ['https://b/audio.m4s'], bandwidth: 128000 }],
    },
  })
  assert.equal(withPrimary.url, 'https://p/audio.m4s')
  assert.deepEqual(Array.from(withPrimary.backupUrls), ['https://b/audio.m4s'])
})

test('MS-21/MS-22: m3u8 resolves relative URLs against a host-only base and follows the variant AUDIO group', () => {
  const { resolveUrl, parseM3u8, selectM3u8Audio } = loadM3u8()
  assert.equal(resolveUrl('https://cdn.example', 'a.m3u8'), 'https://cdn.example/a.m3u8')
  assert.equal(resolveUrl('https://cdn.example/', 'a.m3u8'), 'https://cdn.example/a.m3u8')
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8?x=1', 'audio.m3u8'), 'https://cdn.example/a/b/audio.m3u8')

  const master = parseM3u8([
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="g1",NAME="en",DEFAULT=YES,URI="en.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="g2",NAME="zh",DEFAULT=YES,URI="zh.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,AUDIO="g1"',
    'low.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=3000000,AUDIO="g2"',
    'high.m3u8',
  ].join('\n'), 'https://cdn/v/master.m3u8')
  assert.equal(selectM3u8Audio(master).url, 'https://cdn/v/zh.m3u8')
})

test('MS-23: Bilibili getView falls back to a stale cached view when refresh fails', async() => {
  let fail = false
  const { getView } = loadTs('src/utils/musicSdk/bili/musicInfo.js', {
    './request': esm({
      fetchJson: async() => {
        if (fail) throw new Error('412')
        return { code: 0, data: { bvid: 'BV1', cid: 123, aid: 456 } }
      },
      refreshBuvidCookie: async() => {},
    }),
  }, { setTimeout: fn => { fn(); return 0 } })
  const fresh = await getView('BV1')
  assert.equal(fresh.cid, 123)
  fail = true
  const stale = await getView('BV1', { isRefresh: true })
  assert.equal(stale.cid, 123)
})

test('MS-24: a failed buvid fetch is not cached as an empty cookie forever', async() => {
  const headersModule = loadTs('src/utils/musicSdk/bili/headers.js')
  let spiCalls = 0
  const httpFetch = url => {
    if (url.includes('/x/frontend/finger/spi')) {
      spiCalls++
      return { promise: Promise.resolve({ body: { code: 0, data: {} } }) }
    }
    return { promise: Promise.resolve({ body: { code: 0, data: { ok: 1 } } }) }
  }
  const { fetchJson } = loadTs('src/utils/musicSdk/bili/request.js', {
    '../../request': esm({ httpFetch }),
    '@/store/setting/state': esmDefault({ setting: { 'bili.cookie': '' } }),
    './headers': headersModule,
  }, { setTimeout: fn => { fn(); return 0 } })
  await fetchJson('https://api.bilibili.com/x/web-interface/view?bvid=BV1')
  assert.equal(spiCalls, 3)
  await fetchJson('https://api.bilibili.com/x/web-interface/view?bvid=BV1')
  assert.equal(spiCalls, 6, 'next request must retry the fingerprint')
})

// ---------------------------------------------------------------------------
// Kugou / Kuwo
// ---------------------------------------------------------------------------
test('MS-10: kugou lyric search receives timelength in milliseconds', async() => {
  const urls = []
  const lyric = loadTs('src/utils/musicSdk/kg/lyric.js', {
    '../../request': esm({
      httpFetch: (url) => {
        urls.push(url)
        return { promise: Promise.resolve({ body: { candidates: [] }, statusCode: 200 }) }
      },
    }),
    './util': esm({ decodeLyric: async() => '' }),
    '../../index': esm({ decodeName: value => value }),
  }).default
  await lyric.getLyric({ name: 'song', hash: 'abc', interval: '04:00' }).promise.catch(() => {})
  assert.match(urls[0], /timelength=240000(?:&|$)/)
})

test('MS-11: kugou getPic does not throw when a legacy 32-char songmid has no audioId', async() => {
  let body = null
  const pic = loadTs('src/utils/musicSdk/kg/pic.js', {
    '../../request': esm({
      httpFetch: (url, options) => {
        body = options.body
        return { promise: Promise.resolve({ body: { error_code: 0, data: [{ info: { imgsize: ['240'], image: 'https://img/{size}.jpg' } }] } }) }
      },
    }),
  }).default
  const img = await pic.getPic({ songmid: '0123456789abcdef0123456789abcdef', hash: 'h', albumId: 1, name: 'n', singer: 's' })
  assert.equal(img, 'https://img/240.jpg')
  assert.equal(body.resource[0].album_audio_id, '0123456789abcdef0123456789abcdef')
})

test('MS-19: Kuwo fallback never labels a plain flac as flac24bit', async() => {
  const { getFallbackMusicUrl } = loadTs('src/utils/musicSdk/fallbackUrl.ts', {
    '@/utils/request': esm({
      httpFetch: (url) => {
        if (/format=flac/.test(url)) return { promise: Promise.resolve({ body: { code: 200, url: 'https://kw-bj.kuwo.cn/a/flac.flac' } }) }
        return { promise: Promise.resolve({ body: { code: 200, url: 'https://kw-bj.kuwo.cn/a/320.mp3' } }) }
      },
    }),
  })
  const result = await getFallbackMusicUrl({ source: 'kw', songmid: '1', meta: {} }, 'flac24bit')
  assert.equal(result.type, 'flac')
  assert.match(result.url, /flac\.flac$/)
})

test('MS-30: Kuwo lyric keeps a translation on the very first (duplicated) timestamp', () => {
  const lyric = loadTs('src/utils/musicSdk/kw/lyric.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({}) }) }),
    './util': esm({
      decodeLyric: async() => '',
      lrcTools: {
        rxps: {
          tagLine: /\[(ver|ti|ar|al|offset|by|kuwo):\s*(\S+(?:\s+\S+)*)\s*\]/,
          wordTimeAll: /<(-?\d+),(-?\d+)(?:,-?\d+)?>/g,
        },
      },
    }),
    '../../index': esm({ decodeName: value => value }),
  }).default
  const info = lyric.parseLrc('[00:00.00]Hello\n[00:00.00]你好\n[00:01.00]World')
  // duplicate timestamp: the earlier line is treated as the translation, the
  // new line stays in the main lyric (must not be dropped either way)
  assert.match(info.lyric, /你好/)
  assert.match(info.lyric, /World/)
  assert.match(info.tlyric, /Hello/)
})

test('MS-16: kw getPic rejects instead of resolving null so cover fallback can run', async() => {
  const pic = loadTs('src/utils/musicSdk/kw/pic.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({ body: 'no image' }) }) }),
  }).default
  await assert.rejects(pic.getPic({ songmid: '1' }), /Pic get failed/)
})

// ---------------------------------------------------------------------------
// Misc SDK
// ---------------------------------------------------------------------------
test('MS-12: version marker matching does not treat "Alive" as a live version', async() => {
  const versionChars = loadTs('src/utils/musicSdk/versionChars.ts').versionChars
  const makeSource = list => ({ musicSearch: { search: async() => ({ list }) } })
  let kwList = []
  const base = { name: 'Alive', singer: 'A', albumName: '', interval: '03:00', source: 'local' }
  kwList = [{ name: 'Alive (Live)', singer: 'A', albumName: '', interval: '03:00', source: 'kw', songmid: '1' }]
  // kw source reads kwList lazily so the same module can test both cases
  const sdk2 = loadTs('src/utils/musicSdk/index.js', {
    './kw': esmDefault({ musicSearch: { search: async() => ({ list: kwList }) } }),
    './kg': esmDefault(makeSource([])),
    './tx': esmDefault(makeSource([])),
    './wy': esmDefault(makeSource([])),
    './mg': esmDefault(makeSource([])),
    './bili': esmDefault(makeSource([])),
    './xm': esmDefault({}),
    './api-source': esm({ supportQuality: {} }),
    './versionChars': esm({ versionChars }),
  })
  const live = await sdk2.findMusic(base)
  assert.equal(live.length, 0, 'studio "Alive" must not match "Alive (Live)"')
  kwList = [{ name: 'Alive', singer: 'A', albumName: '', interval: '03:00', source: 'kw', songmid: '2' }]
  const exact = await sdk2.findMusic(base)
  assert.equal(exact.length, 1)
  assert.equal(exact[0].songmid, '2')
})

test('MS-18: Migu comments without replyComments still render', () => {
  const comment = loadTs('src/utils/musicSdk/mg/comment.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({ body: {} }) }) }),
    './songId': esmDefault(async() => 1),
    '../../index': esm({ dateFormat2: value => String(value) }),
  }).default
  const list = comment.filterComment([{
    commentId: 1,
    commentInfo: 'hi',
    commentTime: 1000,
    user: { nickName: 'u', userId: 1 },
    opNumItem: { thumbNum: 2 },
    replyTotalCount: 0,
  }])
  assert.equal(list.length, 1)
  assert.deepEqual(Array.from(list[0].reply), [])
})

// ---------------------------------------------------------------------------
// NetEase public endpoints (comments / suggestions)
// ---------------------------------------------------------------------------
test('MS-01: NetEase comments use the public API with offset pagination', async() => {
  const calls = []
  const comment = loadTs('src/utils/musicSdk/wy/comment.js', {
    '../../request': esm({
      httpFetch: (url, options) => {
        calls.push({ url, options })
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 200,
              total: 100,
              comments: [{
                commentId: 1,
                content: 'hi',
                time: 1000,
                user: { nickname: 'u', avatarUrl: 'a', userId: 2 },
                likedCount: 3,
                ipLocation: { location: 'x' },
                beReplied: [],
              }],
              hotComments: [{
                commentId: 9,
                content: 'hot',
                time: 1000,
                user: { nickname: 'h', avatarUrl: 'a', userId: 3 },
                likedCount: 5,
                ipLocation: { location: '' },
                beReplied: [],
              }],
            },
          }),
        }
      },
    }),
    '../../index': esm({ dateFormat2: value => String(value) }),
  }).default
  const res = await comment.getComment({ songmid: '186016' }, 2, 20)
  assert.equal(calls[0].url, 'https://music.163.com/api/v1/resource/comments/R_SO_4_186016?offset=20&limit=20')
  assert.equal(res.comments.length, 1)
  assert.equal(res.comments[0].userName, 'u')
  assert.equal(res.total, 100)
  assert.equal(res.maxPage, 5)
  const hot = await comment.getHotComment({ songmid: '186016' }, 2, 20)
  assert.equal(calls[1].url, 'https://music.163.com/api/v1/resource/hotcomments/R_SO_4_186016?offset=20&limit=20')
  assert.equal(hot.comments[0].text, 'hot')
  assert.equal(hot.maxPage, 5)
})

test('MS-14: NetEase search suggestions use the public suggest endpoint', async() => {
  const calls = []
  const tip = loadTs('src/utils/musicSdk/wy/tipSearch.js', {
    '../../request': esm({
      httpFetch: (url, options) => {
        calls.push({ url, options })
        return { promise: Promise.resolve({ statusCode: 200, body: { code: 200, result: { songs: [{ name: '晴天', artists: [{ name: '周杰伦' }] }] } } }) }
      },
    }),
    '../utils': esm({ formatSingerName: list => list.map(s => s.name).join('、') }),
  }).default
  const list = await tip.search('晴天')
  assert.deepEqual(Array.from(list), ['晴天 - 周杰伦'])
  assert.equal(calls[0].url, 'https://music.163.com/api/search/suggest/web')
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(calls[0].options.form.s, '晴天')
})

test('MS-13: NetEase playlist detail slices tracks by page even when trackIds/privileges match', async() => {
  const tracks = Array.from({ length: 1001 }, (_, i) => ({
    id: i + 1, name: `s${i + 1}`, ar: [{ name: 'a' }], al: { id: 1, name: 'al', picUrl: 'p' }, dt: 1000, h: { size: 1 }, l: { size: 1 },
  }))
  const privileges = tracks.map(t => ({ id: t.id, maxbr: 128000 }))
  const body = {
    code: 200,
    playlist: { name: 'pl', coverImgUrl: 'c', description: '', playCount: 1, creator: { nickname: 'u' }, trackIds: tracks.map(t => ({ id: t.id })), tracks },
    privileges,
  }
  const songList = loadTs('src/utils/musicSdk/wy/songList.js', {
    '../../request': esm({ httpFetch: () => ({ promise: Promise.resolve({ statusCode: 200, body }) }) }),
    '../../index': esm({ formatPlayTime: v => String(v), sizeFormate: v => String(v), dateFormat: v => String(v), formatPlayCount: v => String(v) }),
    './musicDetail': esmDefault({ getList: async ids => ({ source: 'wy', list: ids.map(id => ({ songmid: id })) }) }),
    './utils/index': esm({ eapiRequest: () => ({ promise: Promise.reject(new Error('not used')) }) }),
    '../utils': esm({ formatSingerName: list => (list || []).map(s => s.name).join('、') }),
  }).default
  const page1 = await songList.getListDetail('3778678', 1)
  const page2 = await songList.getListDetail('3778678', 2)
  assert.equal(page1.list.length, 1000)
  assert.equal(page1.list[0].songmid, 1)
  assert.equal(page2.list.length, 1)
  assert.equal(page2.list[0].songmid, 1001)
})

// ---------------------------------------------------------------------------
// User API lifecycle
// ---------------------------------------------------------------------------
test('MS-26/MS-27: cancelRequest reports its message once and stale init status is ignored', async() => {
  let dispatch
  const messages = []
  const statuses = []
  const pending = []
  const apiSourceEvents = []
  const setting = { 'common.apiSource': 'fixture' }
  const runtime = {
    lx: { apiInitPromise: [null, true, () => {}], apis: {}, qualityList: {} },
    state_event: { on() {}, off() {}, apiSourceUpdated(source) { apiSourceEvents.push(source) } },
    i18n: { t: key => key },
  }
  const mod = loadTs('src/core/init/userApi/index.ts', {
    '@/utils/nativeModules/userApi': esm({
      onScriptAction: fn => { dispatch = fn },
      sendAction: (action, data) => messages.push({ action, data }),
    }),
    '@/core/userApi': esm({
      log: { info() {}, warn() {}, error() {} },
      setUserApiStatus: (status, message) => statuses.push([status, message]),
      setUserApiList() {},
    }),
    '@/store/setting/state': esmDefault({ setting }),
    'react-native-background-timer': esmDefault({ setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) }),
    './request': esm({
      fetchData: () => {
        let rejectRequest
        const request = new Promise((resolve, reject) => { rejectRequest = reject })
        const entry = {
          request,
          abort() {
            const err = new Error('Aborted')
            err.name = 'AbortError'
            rejectRequest(err)
          },
        }
        pending.push(entry)
        return entry
      },
    }),
    '@/utils/data': esm({ getUserApiList: async() => [] }),
    '@/utils/tools': esm({ confirmDialog: async() => false, openUrl: async() => {}, tipDialog: async() => {} }),
  }, runtime)
  await mod.default(setting)

  // init success for the active source
  dispatch({ action: 'init', data: { status: true, info: { id: 'fixture', sources: { wy: { actions: ['musicUrl'], type: 'music', qualitys: ['128k'] } } } } })
  assert.ok(runtime.lx.apis.wy)
  assert.deepEqual(statuses, [[true, undefined]])
  assert.deepEqual(apiSourceEvents, [], 'init success must not emit a second apiSourceUpdated')

  // request + cancel: exactly one response carrying the caller's message
  dispatch({ action: 'request', data: { requestKey: 'rk', url: 'https://example.com', options: {} } })
  dispatch({ action: 'cancelRequest', data: 'rk' })
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
  const responses = messages.filter(m => m.action === 'response' && m.data.requestKey === 'rk')
  assert.equal(responses.length, 1)
  assert.equal(responses[0].data.error, 'request canceled')

  // stale init event from another source must not overwrite the active status
  dispatch({ action: 'init', data: { status: false, errorMessage: 'old source failed', info: { id: 'old_source', sources: {} } } })
  assert.deepEqual(statuses, [[true, undefined]])
})
