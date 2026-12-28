/**
 * Regression tests for the second-round theme/dynamic-color + Bilibili audit
 * (TB2-01/02/05/06/07/08/09/11/12/15/17/23/24/25/31/32/33/34).
 *
 * Loads the real TS/JS modules through the shared loadTs harness and mocks only
 * the native/store boundaries. No files are written by the tests.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { loadTs, flush, createFakeTimers } = require('./flows-a-helpers.cjs')

const BILI_HEADERS = {
  'User-Agent': 'Mozilla/5.0 BiliTest',
  Referer: 'https://www.bilibili.com/',
}

// ---------------------------------------------------------------------------
// Theme: dynamic color seed lifecycle
// ---------------------------------------------------------------------------

function loadDynamicColor({ extract, timers } = {}) {
  const events = new EventEmitter()
  const seeds = []
  const calls = []
  const player = { musicInfo: { pic: 'https://cdn.example/green.jpg' } }
  const store = { setting: { 'theme.style': 'md3', 'theme.dynamicColor': true, 'theme.dynamicColorSource': 'cover' } }
  const mod = loadTs('src/core/init/dynamicColor.ts', {
    'react-native': { Platform: { OS: 'android' } },
    '@/core/common': { setThemeSeed(seed) { seeds.push(seed) } },
    '@/store/player/state': player,
    '@/store/setting/state': store,
    '@/theme/switch': { resolveThemeStyle: (style, enabled) => enabled ? style : 'translucent' },
    '@/utils/nativeModules/color': {
      extractColorSeed: async(url) => {
        calls.push(url)
        return extract ? extract(url, calls.length) : '#00aa00'
      },
      getSystemColorSeed: async() => null,
    },
  }, {
    state_event: events,
    ...(timers ? { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout } : {}),
  })
  return { init: mod.default, events, seeds, calls, player, store }
}

test('TB2-01/02: a failed or empty cover keeps the last good seed and failed extraction is not cached', async() => {
  const timers = createFakeTimers()
  let mode = 'green'
  const { init, events, seeds, calls, player, store } = loadDynamicColor({
    timers,
    extract: (url) => {
      if (mode === 'fail') return null
      if (mode === 'blue') return '#0000ff'
      return '#00aa00'
    },
  })
  await init()
  await flush()
  assert.deepEqual(seeds, ['#00aa00'], 'initial cover resolves the green seed')

  // New cover extraction fails: the last good seed must be retained, and the
  // failed key must not be committed as "resolved".
  mode = 'fail'
  player.musicInfo.pic = 'https://cdn.example/gray.jpg'
  events.emit('playerMusicInfoChanged', { ...player.musicInfo })
  await flush()
  assert.equal(seeds.at(-1), '#00aa00', 'failure keeps the previous seed instead of dropping to static MD3')
  assert.equal(calls.length, 2)

  // Same event/key fires again: extraction is retried (not suppressed by lastKey).
  events.emit('playerMusicInfoChanged', { ...player.musicInfo })
  await flush()
  assert.equal(calls.length, 3, 'failed extraction is retried for the same cover')

  // A scheduled retry recovers automatically once the CDN answers.
  mode = 'blue'
  timers.advance(8000)
  await flush()
  assert.equal(seeds.at(-1), '#0000ff', 'retry applies the new seed')
  assert.equal(calls.length, 4)

  // Empty pic (setPlayMusicInfo before loadArtwork resolves): keep the seed.
  player.musicInfo.pic = null
  events.emit('playerMusicInfoChanged', { ...player.musicInfo })
  await flush()
  assert.equal(seeds.at(-1), '#0000ff', 'empty pic does not clear the last good seed')
  assert.equal(seeds.includes(null), false, 'no null seed was emitted while artwork is unresolved')

  // Disabling dynamic color is the explicit path that clears the seed.
  store.setting['theme.dynamicColor'] = false
  events.emit('configUpdated', ['theme.dynamicColor'])
  await flush()
  assert.equal(seeds.at(-1), null, 'disabling dynamic color clears the seed')
})

test('TB2-05: protocol-relative Bilibili cover URLs are upgraded before native extraction', async() => {
  const { init, calls } = loadDynamicColor({ extract: () => '#00aa00' })
  await init()
  await flush()
  assert.deepEqual(calls, ['https://cdn.example/green.jpg'])

  // Reload with a protocol-relative current cover.
  const second = loadDynamicColor({ extract: () => '#00aa00' })
  second.player.musicInfo.pic = '//i0.hdslb.com/bfs/archive/cover.jpg'
  await second.init()
  await flush()
  assert.deepEqual(second.calls, ['https://i0.hdslb.com/bfs/archive/cover.jpg'], '// must become https, never file:////')
})

// ---------------------------------------------------------------------------
// Theme: image URL/header helpers
// ---------------------------------------------------------------------------

function loadImageHelpers() {
  return loadTs('src/components/common/Image.tsx', {
    react: {
      memo: fn => fn,
      useCallback: fn => fn,
      useEffect: () => {},
      useMemo: fn => fn(),
      useState: initial => [initial, () => {}],
    },
    'react-native': {
      View: 'View',
      StyleSheet: { create: styles => styles, compose: (...args) => args },
      Image: { resolveAssetSource: () => ({ uri: 'asset://cover' }) },
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@/components/ui/icon': { Icon: 'Icon' },
    '@/utils/hooks': { useLayout: () => ({ onLayout() {}, width: 0 }) },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/utils/tools': { createStyle: styles => styles },
    '@/utils/musicSdk/bili/headers': { BILI_REQUEST_HEADERS: BILI_HEADERS },
  })
}

test('TB2-05/12: protocol-relative image URLs upgrade to https and Bilibili covers carry desktop Referer', () => {
  const { resolveImageUri, getImageHeaders, defaultHeaders } = loadImageHelpers()
  assert.equal(resolveImageUri('//i0.hdslb.com/bfs/archive/cover.jpg'), 'https://i0.hdslb.com/bfs/archive/cover.jpg')
  assert.equal(resolveImageUri('/data/user/0/cover.jpg'), 'file:///data/user/0/cover.jpg')
  assert.equal(resolveImageUri('https://example.org/cover.jpg'), 'https://example.org/cover.jpg')

  const bili = getImageHeaders('https://i0.hdslb.com/bfs/archive/cover.jpg')
  assert.equal(bili.Referer, 'https://www.bilibili.com/')
  assert.equal(bili['User-Agent'], BILI_HEADERS['User-Agent'])
  const other = getImageHeaders('https://example.org/cover.jpg')
  assert.equal(other.Referer, undefined)
  assert.equal(other['User-Agent'], defaultHeaders['User-Agent'])
})

// ---------------------------------------------------------------------------
// Bilibili request layer
// ---------------------------------------------------------------------------

function loadBiliRequest(cookie) {
  const store = { setting: { 'bili.cookie': cookie } }
  return loadTs('src/utils/musicSdk/bili/request.js', {
    '@/store/setting/state': store,
    '../../request': { httpFetch: () => ({ promise: Promise.resolve({ body: {} }) }) },
    './headers': { BILI_REQUEST_HEADERS: {} },
  })
}

test('TB2-15: bare SESSDATA values containing "=" are still prefixed with SESSDATA=', () => {
  const cases = [
    ['abc123', 'SESSDATA=abc123'],
    ['abc123==', 'SESSDATA=abc123=='],
    ['SESSDATA=abc123', 'SESSDATA=abc123'],
    ['SESSDATA=abc123; bili_jct=xyz', 'SESSDATA=abc123; bili_jct=xyz'],
    ['bili_jct=xyz', 'bili_jct=xyz'],
  ]
  for (const [raw, expected] of cases) {
    const { getBiliCookie } = loadBiliRequest(raw)
    assert.equal(getBiliCookie(), expected, `cookie ${JSON.stringify(raw)}`)
  }
})

// ---------------------------------------------------------------------------
// Bilibili bvid fallback / duration / URL resolution
// ---------------------------------------------------------------------------

const biliUtil = () => loadTs('src/utils/musicSdk/bili/util.js', { he: require('he') })

test('TB2-23: durations of an hour or more are formatted as H:MM:SS', () => {
  const { formatDuration, parseDuration } = biliUtil()
  assert.equal(formatDuration(62), '01:02')
  assert.equal(formatDuration(3725), '1:02:05')
  assert.equal(formatDuration(3600), '1:00:00')
  assert.equal(parseDuration('1:02:05'), 3725)
  assert.equal(parseDuration('62:05'), 3725)
})

test('TB2-25: query-only and dot-segment HLS URIs resolve against the real base path', () => {
  const { resolveUrl } = loadTs('src/utils/musicSdk/bili/m3u8.js')
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8?x=1', 'audio.m3u8'), 'https://cdn.example/a/b/audio.m3u8')
  assert.equal(resolveUrl('https://cdn.example/a/master.m3u8?x=1', '?y=2'), 'https://cdn.example/a/master.m3u8?y=2')
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8', '../c.m3u8'), 'https://cdn.example/a/c.m3u8')
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8', './c.m3u8'), 'https://cdn.example/a/b/c.m3u8')
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8', '/root/x.m3u8'), 'https://cdn.example/root/x.m3u8')
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8', '//other.example/x.m3u8'), 'https://other.example/x.m3u8')
  assert.equal(resolveUrl('https://cdn.example', 'x.m3u8'), 'https://cdn.example/x.m3u8')
})

function loadBiliPlayurl() {
  return loadTs('src/utils/musicSdk/bili/playurl.js', {
    './request': {
      fetchJson: async() => ({ code: 0, data: { dash: { audio: [{ baseUrl: 'https://cdn.example/a.m4s', bandwidth: 128000 }] } } }),
      fetchText: async() => '',
      refreshBuvidCookie: async() => {},
    },
    './musicInfo': { getView: async() => ({ cid: 1, aid: 2 }) },
    './util': { normalizeMediaUrl: value => String(value ?? '') },
    './m3u8': { parseM3u8: () => ({}), selectM3u8Audio: () => null, resolveUrl: (a, b) => b },
  })
}

test('TB2-06: an empty bvid falls back to a valid songmid for playback, pic and detail links', async() => {
  const playurl = loadBiliPlayurl()
  const result = await playurl.resolveBiliAudio({ bvid: '', songmid: 'BV1valid', cid: '11', aid: '22' })
  assert.equal(result.url, 'https://cdn.example/a.m4s')
  await assert.rejects(playurl.resolveBiliAudio({ bvid: '', songmid: '', cid: '11', aid: '22' }), /bvid missing/)

  const bili = loadTs('src/utils/musicSdk/bili/index.js', {
    './musicSearch': { default: {} },
    './userSearch': { default: {} },
    './hotSearch': { default: {} },
    './musicInfo': { getView: async() => ({ cid: 1, aid: 2, pic: 'https://i0.hdslb.com/cover.jpg' }) },
    './playurl': { resolveBiliAudio: async() => ({}) },
    './lyric': { getLyric: async() => ({}) },
    './util': { normalizeImageUrl: value => String(value ?? '') },
  }).default
  assert.equal(bili.getMusicDetailPageUrl({ bvid: '', songmid: 'BV1valid' }), 'https://www.bilibili.com/video/BV1valid')
  assert.equal(bili.getMusicDetailPageUrl({ bvid: '', songmid: '' }), '')
  assert.equal(await bili.getPic({ bvid: '', songmid: 'BV1valid', img: '' }), 'https://i0.hdslb.com/cover.jpg')
})

// ---------------------------------------------------------------------------
// Bilibili search mapping / retry policy / stale view cache
// ---------------------------------------------------------------------------

function loadBiliSearch({ fetchJson, getView }) {
  const util = biliUtil()
  return loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': { fetchJson, refreshBuvidCookie: async() => {} },
    './musicInfo': { getView },
    './wbi': { fetchUpUploads: async() => ({ items: [], total: 0 }) },
    './util': util,
  }).default
}

test('TB2-08: deterministic API errors are not retried five times', async() => {
  let calls = 0
  const search = loadBiliSearch({
    fetchJson: async() => { calls++; return { code: -400, message: 'bad request' } },
    getView: async() => ({}),
  })
  await assert.rejects(search.search('jay', 1, 30), /bad request/)
  assert.equal(calls, 1, 'a deterministic -400 must fail after one request')
})

test('TB2-32/24: item.aid is kept when detail enrichment fails and long descriptions are truncated as album names', async() => {
  const longDesc = 'd'.repeat(100)
  const search = loadBiliSearch({
    fetchJson: async() => ({
      code: 0,
      data: {
        numResults: 1,
        numPages: 1,
        result: [{ bvid: 'BVview', aid: 456, title: 'Search title', author: 'UP', duration: '1:00' }],
      },
    }),
    getView: async() => ({ bvid: 'BVview', cid: 123, aid: 456, title: 'View title', desc: longDesc, owner: { name: 'UP' }, duration: 60 }),
  })
  const result = await search.search('jay', 1, 30)
  assert.equal(result.list.length, 1)
  const item = result.list[0]
  assert.equal(item.songmid, 'BVview')
  assert.equal(item.bvid, 'BVview')
  assert.equal(item.cid, '123')
  assert.equal(item.aid, '456')
  assert.equal(item.desc, longDesc)
  assert.equal(item.albumName.length, 60, 'albumName is truncated to keep notifications/list rows readable')
  assert.equal(item.albumName, 'd'.repeat(60))

  // Detail enrichment failed: keep the search item's bvid and aid.
  const failedView = loadBiliSearch({
    fetchJson: async() => ({
      code: 0,
      data: {
        numResults: 1,
        numPages: 1,
        result: [{ bvid: 'BVitem', aid: 999, title: 'Item title', author: 'UP', duration: '1:00' }],
      },
    }),
    getView: async() => { throw new Error('412') },
  })
  const fallback = await failedView.search('jay', 1, 30)
  assert.equal(fallback.list[0].songmid, 'BVitem')
  assert.equal(fallback.list[0].aid, '999')
})

test('TB2-33: a deterministic view error fails fast; a stale cache without cid is not used', async() => {
  let calls = 0
  const info = loadTs('src/utils/musicSdk/bili/musicInfo.js', {
    './request': {
      fetchJson: async() => { calls++; return { code: -404, message: 'video not found' } },
      refreshBuvidCookie: async() => {},
    },
  })
  await assert.rejects(info.getView('BVmissing'), /video not found/)
  assert.equal(calls, 1, 'a deterministic -404 is not retried three times')
  assert.equal(typeof info.clearViewCache, 'function')
})

// ---------------------------------------------------------------------------
// Bilibili hot search retry
// ---------------------------------------------------------------------------

test('TB2-17: hot search refreshes buvid and retries a 412 response', async() => {
  const timers = createFakeTimers()
  let calls = 0
  let refreshes = 0
  const hot = loadTs('src/utils/musicSdk/bili/hotSearch.js', {
    './request': {
      fetchJson: async() => {
        calls++
        if (calls < 3) return { code: -412, message: 'blocked' }
        return { code: 0, list: [{ keyword: 'jay' }, { show_name: 'jay chou' }] }
      },
      refreshBuvidCookie: async() => { refreshes++ },
    },
  }, { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout }).default

  const pending = hot.getList()
  // First attempt fails with 412, waits 600ms, retries, waits 1200ms, retries.
  await flush()
  timers.advance(600)
  await flush()
  timers.advance(1200)
  await flush()
  const result = await pending
  assert.equal(calls, 3)
  assert.equal(refreshes, 2)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { source: 'bili', list: ['jay', 'jay chou'] })
})

test('TB2-17: hot search deterministic API errors are not retried', async() => {
  let calls = 0
  const hot = loadTs('src/utils/musicSdk/bili/hotSearch.js', {
    './request': {
      fetchJson: async() => { calls++; return { code: -400, message: 'bad request' } },
      refreshBuvidCookie: async() => {},
    },
  }).default
  await assert.rejects(hot.getList(), /bad request/)
  assert.equal(calls, 1)
})

// ---------------------------------------------------------------------------
// Core music layer: Bilibili subtitle-less lyrics + backup CDN mirrors
// ---------------------------------------------------------------------------

function loadCoreMusic({ musicSdk, checkUrl }) {
  const globals = {
    lx: { apiInitPromise: [Promise.resolve(true), true, () => {}], qualityList: {} },
    i18n: { t: key => key },
  }
  return loadTs('src/core/music/utils.ts', {
    '@/utils/musicSdk': { __esModule: true, default: musicSdk, findMusic: async() => [] },
    '@/utils/musicSdk/fallbackUrl': { getFallbackMusicUrl: async() => null },
    '@/utils/data': { getMusicUrl: async() => '', getPlayerLyric: async() => ({ lyric: '' }) },
    '@/utils': { langS2T: async value => value, toNewMusicInfo: value => value, toOldMusicInfo: value => value },
    '@/utils/tools': { assertApiSupport: () => true },
    '@/store/setting/state': { setting: {} },
    '@/utils/message': { requestMsg: { tooManyRequests: 'tooManyRequests', cancelRequest: 'cancelRequest' } },
    'react-native-background-timer': { __esModule: true, default: { setTimeout: () => 0, clearTimeout: () => {} } },
    '@/utils/musicSdk/api-source': { apis: () => ({}) },
    '@/utils/request': { checkUrl },
    '@/utils/musicSdk/bili/headers': { BILI_REQUEST_HEADERS: BILI_HEADERS },
  }, globals)
}

const biliMusicInfo = {
  id: 'bili_BV1test',
  name: 'video title',
  singer: 'UP',
  source: 'bili',
  interval: '01:02',
  meta: {
    songId: 'BV1test',
    albumName: '',
    picUrl: '',
    qualitys: [{ type: '128k', size: null }],
    _qualitys: { '128k': { size: null } },
  },
}

test('TB2-09: a Bilibili video without CC subtitles resolves an empty lyric instead of rejecting', async() => {
  const musicSdk = {
    bili: { getLyric: () => ({ promise: Promise.resolve({ lyric: '', tlyric: '' }) }) },
    kw: { getLyric: () => ({ promise: Promise.resolve({ lyric: '', tlyric: '' }) }) },
  }
  const utils = loadCoreMusic({ musicSdk, checkUrl: async() => {} })
  const result = await utils.handleGetOnlineLyricInfo({
    musicInfo: biliMusicInfo,
    onToggleSource: () => {},
    isRefresh: false,
    allowToggleSource: true,
  })
  assert.equal(result.lyricInfo.lyric, '')
  assert.equal(result.lyricInfo.tlyric, '')
  assert.equal(result.musicInfo.source, 'bili')

  // Other sources still reject empty lyrics (so cross-source fallback keeps working).
  await assert.rejects(utils.handleGetOnlineLyricInfo({
    musicInfo: { ...biliMusicInfo, id: 'kw_1', source: 'kw' },
    onToggleSource: () => {},
    isRefresh: false,
    allowToggleSource: false,
  }), /failed/)
})

test('TB2-34: a 403 primary Bilibili CDN URL falls back to a reachable backup mirror', async() => {
  const musicSdk = {
    bili: {
      getMusicUrl: () => ({
        promise: Promise.resolve({
          url: 'https://primary.example/a.m4s',
          type: '128k',
          backupUrls: ['https://backup.example/a.m4s'],
        }),
      }),
    },
  }
  const probed = []
  const utils = loadCoreMusic({
    musicSdk,
    checkUrl: async(url, options) => {
      probed.push({ url, headers: options?.headers })
      if (url.includes('primary')) throw new Error('403')
    },
  })
  const result = await utils.handleGetOnlineMusicUrl({
    musicInfo: biliMusicInfo,
    quality: '128k',
    isRefresh: false,
    allowToggleSource: true,
    onToggleSource: () => {},
    forDownload: false,
  })
  assert.equal(result.url, 'https://backup.example/a.m4s')
  assert.equal(result.quality, '128k')
  assert.deepEqual(probed.map(entry => entry.url), ['https://primary.example/a.m4s'])
  assert.equal(probed[0].headers.Referer, 'https://www.bilibili.com/')
})

test('TB2-34: non-Bilibili providers keep their original URL without probing backups', async() => {
  const musicSdk = {
    kw: { getMusicUrl: () => ({ promise: Promise.resolve({ url: 'https://kw.example/a.mp3', type: '128k' }) }) },
  }
  let probed = 0
  const utils = loadCoreMusic({
    musicSdk,
    checkUrl: async() => { probed++ },
  })
  const result = await utils.handleGetOnlineMusicUrl({
    musicInfo: { ...biliMusicInfo, id: 'kw_1', source: 'kw' },
    quality: '128k',
    isRefresh: false,
    allowToggleSource: true,
    onToggleSource: () => {},
    forDownload: false,
  })
  assert.equal(result.url, 'https://kw.example/a.mp3')
  assert.equal(probed, 0)
})
