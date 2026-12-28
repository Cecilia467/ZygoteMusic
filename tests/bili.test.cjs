const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault } = require('./flows-a-helpers.cjs')

const m3u8 = () => loadTs('src/utils/musicSdk/bili/m3u8.js')
const subtitle = () => loadTs('src/utils/musicSdk/bili/subtitle.js')
const util = () => loadTs('src/utils/musicSdk/bili/util.js', { he: require('he') })

test('bilibili subtitle selection excludes every AI marker and prefers the UI language', () => {
  const { isAiSubtitle, selectSubtitle } = subtitle()
  const humanZh = { lan: 'zh-Hans', lan_doc: '中文（简体）', type: 0, ai_type: 0, ai_status: 0, subtitle_url: '//i0.hdslb.com/cc.json' }
  const humanEn = { lan: 'en-US', lan_doc: 'English', type: 0, ai_type: 0, ai_status: 0, subtitle_url: '//i0.hdslb.com/en.json' }
  const aiType = { lan: 'zh-CN', lan_doc: '中文', type: 1, ai_type: 0, ai_status: 0, subtitle_url: '//i0.hdslb.com/ai1.json' }
  const aiTypeField = { lan: 'zh-CN', lan_doc: '中文', type: 0, ai_type: 1, ai_status: 0, subtitle_url: '//i0.hdslb.com/ai2.json' }
  const aiStatus = { lan: 'zh-CN', lan_doc: '中文', type: 0, ai_type: 0, ai_status: 2, subtitle_url: '//i0.hdslb.com/ai3.json' }
  const aiLabel = { lan: 'ai-zh', lan_doc: 'AI字幕', type: 0, ai_type: 0, ai_status: 0, subtitle_url: '//i0.hdslb.com/ai4.json' }
  const aiOnly = { lan: 'zh-CN', lan_doc: 'AI 字幕', type: 1, ai_type: 1, ai_status: 2, subtitle_url: '//i0.hdslb.com/ai5.json' }

  for (const item of [aiType, aiTypeField, aiStatus, aiLabel, aiOnly]) {
    assert.equal(isAiSubtitle(item), true, `${item.lan}/${item.type}/${item.ai_type}/${item.ai_status} must be blocked`)
  }
  assert.equal(isAiSubtitle(humanZh), false)
  assert.equal(selectSubtitle([aiType, humanZh, humanEn], 'zh_cn'), humanZh)
  assert.equal(selectSubtitle([aiType, humanZh, humanEn], 'en_us'), humanEn)
  assert.equal(selectSubtitle([aiOnly, aiType, aiStatus], 'zh_cn'), null, 'AI-only lists must not fall back to AI')
  assert.equal(selectSubtitle([{ ...humanZh, subtitle_url: '' }], 'zh_cn'), null, 'empty subtitle URLs are not usable')
})

test('bilibili subtitle JSON is converted to LRC with millisecond timestamps', () => {
  const { subtitleToLrc, formatLrcTime } = subtitle()
  assert.equal(formatLrcTime(65.25), '01:05.25')
  assert.equal(formatLrcTime(3725.5), '62:05.50')
  const lrc = subtitleToLrc({
    body: [
      { from: 1.2, to: 3.4, content: '第一行\n第二行' },
      { from: 65.25, to: 68, content: '  hello   world  ' },
      { from: -1, to: 1, content: 'invalid' },
      { from: 70, to: 72, content: '   ' },
    ],
  })
  assert.equal(lrc, '[00:01.20]第一行 第二行\n[01:05.25]hello world')
})

test('m3u8 parser picks audio renditions and resolves relative URLs', () => {
  const { parseM3u8, selectM3u8Audio, resolveUrl } = m3u8()
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8?x=1', 'audio.m3u8'), 'https://cdn.example/a/b/audio.m3u8')
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8', '//other.example/x.m3u8'), 'https://other.example/x.m3u8')
  assert.equal(resolveUrl('https://cdn.example/a/b/master.m3u8', '/root/x.m3u8'), 'https://cdn.example/root/x.m3u8')

  const master = parseM3u8([
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Chinese",DEFAULT=YES,URI="audio/zh.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080,AUDIO="aud"',
    'video/1080.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360',
    'video/360.m3u8',
  ].join('\n'), 'https://cdn.example/v/master.m3u8')
  assert.equal(master.isMaster, true)
  assert.equal(master.variants.length, 2)
  const audio = selectM3u8Audio(master)
  assert.equal(audio.url, 'https://cdn.example/v/audio/zh.m3u8')
  assert.equal(audio.audioOnly, true)

  const audioOnly = parseM3u8([
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2"',
    'audio/low.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"',
    'audio/high.m3u8',
  ].join('\n'), 'https://cdn.example/v/master.m3u8')
  const best = selectM3u8Audio(audioOnly)
  assert.equal(best.url, 'https://cdn.example/v/audio/high.m3u8')
  assert.equal(best.audioOnly, true)

  const media = parseM3u8([
    '#EXTM3U',
    '#EXT-X-MAP:URI="init.mp4"',
    '#EXTINF:2.0,',
    'seg-0.m4s',
    '#EXTINF:2.0,',
    'seg-1.m4s',
  ].join('\n'), 'https://cdn.example/v/audio.m3u8')
  assert.equal(media.isMaster, false)
  assert.equal(media.map, 'https://cdn.example/v/init.mp4')
  assert.deepEqual(Array.from(media.segments), ['https://cdn.example/v/seg-0.m4s', 'https://cdn.example/v/seg-1.m4s'])
})

test('bilibili playurl chooses the highest-bandwidth audio-only DASH track', async() => {
  const playurl = loadTs('src/utils/musicSdk/bili/playurl.js', {
    './request': { fetchJson: async() => ({}), fetchText: async() => '' },
    './musicInfo': { getView: async() => ({}) },
    './util': { normalizeMediaUrl: value => String(value ?? '') },
    './m3u8': { parseM3u8: () => ({}), selectM3u8Audio: () => null, resolveUrl: (a, b) => b },
  })
  const picked = playurl.pickDashAudio({
    dash: {
      video: [{ baseUrl: 'https://cdn/video.m4s', bandwidth: 9999999 }],
      audio: [
        { baseUrl: 'https://cdn/audio-low.m4s', bandwidth: 64000 },
        { baseUrl: 'https://cdn/audio-high.m4s', bandwidth: 192000 },
      ],
      flac: { audio: { baseUrl: 'https://cdn/flac.m4s', bandwidth: 999999 } },
    },
  })
  assert.equal(picked.url, 'https://cdn/audio-high.m4s')
  assert.equal(playurl.pickDashAudio({ dash: { video: [{ baseUrl: 'https://cdn/video.m4s' }] } }), null)

  const resolved = loadTs('src/utils/musicSdk/bili/playurl.js', {
    './request': {
      fetchJson: async() => ({
        code: 0,
        data: {
          dash: {
            video: [{ baseUrl: 'https://cdn/video.m4s', bandwidth: 9999999 }],
            audio: [{ baseUrl: 'https://cdn/audio.m4s', bandwidth: 128000, id: 30280 }],
          },
        },
      }),
      fetchText: async() => '',
    },
    './musicInfo': { getView: async() => ({ cid: 11, aid: 22 }) },
    './util': { normalizeMediaUrl: value => String(value ?? '') },
    './m3u8': { parseM3u8: () => ({}), selectM3u8Audio: () => null, resolveUrl: (a, b) => b },
  })
  const result = await resolved.resolveBiliAudio({ bvid: 'BV1test' })
  assert.equal(result.url, 'https://cdn/audio.m4s')
  assert.equal(result.audioOnly, true)
  assert.equal(result.type, '128k')

  // A video with no DASH audio can still play from its MP4 fallback, but the
  // download path must refuse the muxed video stream.
  const fallback = loadTs('src/utils/musicSdk/bili/playurl.js', {
    './request': {
      fetchJson: async url => url.includes('fnval=16')
        ? { code: 0, data: { durl: [{ url: 'https://cdn/video.mp4' }] } }
        : { code: 0, data: {} },
      fetchText: async() => '',
    },
    './musicInfo': { getView: async() => ({ cid: 11, aid: 22 }) },
    './util': { normalizeMediaUrl: value => String(value ?? '') },
    './m3u8': { parseM3u8: () => ({}), selectM3u8Audio: () => null, resolveUrl: (a, b) => b },
  })
  const playback = await fallback.resolveBiliAudio({ bvid: 'BV1test' })
  assert.equal(playback.url, 'https://cdn/video.mp4')
  assert.equal(playback.audioOnly, false)
  await assert.rejects(fallback.resolveBiliAudio({ bvid: 'BV1test' }, '128k', { forDownload: true }), /audio-only/)
})

test('bilibili search maps title, author, description, cover and duration', async() => {
  const realUtil = util()
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async() => ({
        code: 0,
        data: {
          numResults: 1,
          numPages: 1,
          pagesize: 30,
          result: [{
            bvid: 'BV1test',
            title: '<em class="keyword">Jay</em> song',
            author: 'Uploader',
            description: '',
            pic: '//i0.hdslb.com/cover.jpg',
            duration: '1:02',
          }],
        },
      }),
    },
    './musicInfo': {
      getView: async() => ({
        bvid: 'BV1test',
        cid: 123,
        aid: 456,
        title: 'Jay &amp; song',
        desc: 'A description',
        pic: 'http://i0.hdslb.com/cover.jpg',
        duration: 62,
        owner: { name: 'Uploader' },
      }),
    },
    './wbi': { fetchUpUploads: async() => ({ items: [], total: 0 }) },
    './util': realUtil,
  }).default
  const result = await musicSearch.search('jay', 1, 30)
  assert.equal(result.source, 'bili')
  assert.equal(result.total, 1)
  assert.equal(result.allPage, 1)
  const item = result.list[0]
  assert.equal(item.name, 'Jay & song')
  assert.equal(item.singer, 'Uploader')
  assert.equal(item.desc, 'A description')
  assert.equal(item.albumName, 'A description')
  assert.equal(item.img, 'https://i0.hdslb.com/cover.jpg')
  assert.equal(item.interval, '01:02')
  assert.equal(item.songmid, 'BV1test')
  assert.equal(item.cid, '123')
  assert.equal(item.aid, '456')
  assert.equal(item.source, 'bili')
})

test('bilibili lyric loader uses the human CC track and never falls back to AI subtitles', async() => {
  const realSubtitle = subtitle()
  const loadLyric = fetchText => loadTs('src/utils/musicSdk/bili/lyric.js', {
    './request': { fetchText },
    './musicInfo': {
      getView: async() => ({ cid: 1, aid: 2 }),
      getPlayerInfo: async() => ({
        subtitle: {
          subtitles: [
            { lan: 'zh-Hans', type: 1, ai_type: 1, ai_status: 2, subtitle_url: 'https://cdn/ai.json' },
            { lan: 'zh-Hans', type: 0, ai_type: 0, ai_status: 0, subtitle_url: '//cdn/cc.json' },
          ],
        },
      }),
    },
    './subtitle': realSubtitle,
  })
  const requested = []
  const lyric = await loadLyric(async url => {
    requested.push(url)
    return JSON.stringify({ body: [{ from: 1.5, to: 3, content: 'CC line' }] })
  }).getLyric({ bvid: 'BV1test' })
  assert.deepEqual(requested, ['https://cdn/cc.json'], 'the AI subtitle URL must never be fetched')
  assert.equal(lyric.lyric, '[00:01.50]CC line')

  const loadAiOnly = loadTs('src/utils/musicSdk/bili/lyric.js', {
    './request': { fetchText: async() => { throw new Error('must not fetch') } },
    './musicInfo': {
      getView: async() => ({ cid: 1, aid: 2 }),
      getPlayerInfo: async() => ({
        subtitle: { subtitles: [{ lan: 'zh-Hans', type: 1, ai_type: 1, ai_status: 2, subtitle_url: 'https://cdn/ai.json' }] },
      }),
    },
    './subtitle': realSubtitle,
  })
  const aiOnly = await loadAiOnly.getLyric({ bvid: 'BV1test' })
  assert.equal(aiOnly.lyric, '')
})

test('bilibili search prioritizes exact and prefix UP-name matches over title-only matches', async() => {
  const realUtil = util()
  const views = {
    BV1title: { bvid: 'BV1title', title: 'M3R8L3RUN tutorial', owner: { name: 'Other Uploader' } },
    BV2exact: { bvid: 'BV2exact', title: 'random video', owner: { name: 'M3R8L3RUN' } },
    BV3prefix: { bvid: 'BV3prefix', title: 'another video', owner: { name: 'M3R8L3RUN Fan' } },
    BV4none: { bvid: 'BV4none', title: 'unrelated', owner: { name: 'Nobody' } },
  }
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async() => ({
        code: 0,
        data: {
          numResults: 4,
          numPages: 1,
          pagesize: 30,
          result: [
            { bvid: 'BV1title', title: 'M3R8L3RUN tutorial', author: 'Other Uploader', duration: '0:10' },
            { bvid: 'BV2exact', title: 'random video', author: 'M3R8L3RUN', duration: '0:10' },
            { bvid: 'BV3prefix', title: 'another video', author: 'M3R8L3RUN Fan', duration: '0:10' },
            { bvid: 'BV4none', title: 'unrelated', author: 'Nobody', duration: '0:10' },
          ],
        },
      }),
    },
    './musicInfo': {
      getView: async bvid => ({ ...views[bvid], cid: 1, aid: 2, desc: '', pic: '', duration: 10 }),
    },
    './wbi': { fetchUpUploads: async() => ({ items: [], total: 0 }) },
    './util': realUtil,
  }).default
  const result = await musicSearch.search('M3R8L3RUN', 1, 30)
  assert.deepEqual(Array.from(result.list, item => item.songmid), ['BV2exact', 'BV3prefix', 'BV1title', 'BV4none'])
  assert.equal(musicSearch.rankSearchResults(result.list, 'M3R8L3RUN')[0].songmid, 'BV2exact')
})

test('bilibili search shows all uploads of an exact UP first, then other results', async() => {
  const realUtil = util()
  const upCalls = []
  const searchBody = {
    code: 0,
    data: {
      numResults: 2,
      numPages: 1,
      pagesize: 2,
      result: [
        { bvid: 'BVother', title: 'Other video', author: 'Other UP', mid: 111, aid: 11, duration: '00:30' },
        { bvid: 'BVexact', title: 'Exact video', author: 'M3R8L3RUN', mid: 777, aid: 22, duration: '00:20' },
      ],
    },
  }
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': { fetchJson: async() => searchBody, refreshBuvidCookie: async() => '' },
    './musicInfo': {
      getView: async bvid => ({
        bvid,
        cid: 1,
        aid: 2,
        title: bvid === 'BVother' ? 'Other video' : 'Exact video',
        desc: '',
        pic: '',
        duration: 30,
        owner: { name: bvid === 'BVother' ? 'Other UP' : 'M3R8L3RUN' },
      }),
    },
    './wbi': {
      fetchUpUploads: async(mid, page, size) => {
        upCalls.push({ mid, page, size })
        assert.equal(mid, '777')
        assert.equal(size, 2)
        const pages = {
          1: [
            { bvid: 'BVup1', title: 'UP upload 1', author: 'M3R8L3RUN', mid: 777, aid: 31, length: '01:00', description: '' },
            { bvid: 'BVup2', title: 'UP upload 2', author: 'M3R8L3RUN', mid: 777, aid: 32, length: '02:00', description: '' },
          ],
          2: [
            { bvid: 'BVup3', title: 'UP upload 3', author: 'M3R8L3RUN', mid: 777, aid: 33, length: '03:00', description: '' },
          ],
        }
        return { items: pages[page] ?? [], total: 3 }
      },
    },
    './util': realUtil,
  }).default

  const first = await musicSearch.search('M3R8L3RUN', 1, 2)
  assert.deepEqual(Array.from(first.list, item => item.songmid), ['BVup1', 'BVup2'])
  assert.equal(first.list[0].interval, '01:00')
  assert.equal(first.list[0].aid, '31')
  assert.equal(first.allPage, 3, 'two UP upload pages plus one normal search page')
  assert.equal(first.total, 5)
  assert.deepEqual(upCalls[0], { mid: '777', page: 1, size: 2 })

  const second = await musicSearch.search('M3R8L3RUN', 2, 2)
  assert.deepEqual(Array.from(second.list, item => item.songmid), ['BVup3'])
  assert.deepEqual(upCalls[1], { mid: '777', page: 2, size: 2 })

  const third = await musicSearch.search('M3R8L3RUN', 3, 2)
  assert.deepEqual(Array.from(third.list, item => item.songmid), ['BVother'])
  assert.equal(third.allPage, 3)
  assert.equal(third.total, 5)
})

test('bilibili exact-UP search falls back to normal ranked results when the upload endpoint fails', async() => {
  const realUtil = util()
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async url => url.includes('order=pubdate')
        ? { code: 0, data: { numResults: 0, numPages: 0, pagesize: 30, result: [] } }
        : ({
          code: 0,
          data: {
            numResults: 2,
            numPages: 1,
            pagesize: 30,
            result: [
              { bvid: 'BVother', title: 'M3R8L3RUN tutorial', author: 'Other', mid: 111, duration: '00:30' },
              { bvid: 'BVexact', title: 'random video', author: 'M3R8L3RUN', mid: 777, duration: '00:20' },
            ],
          },
        }),
      refreshBuvidCookie: async() => '',
    },
    './musicInfo': {
      getView: async bvid => ({ bvid, cid: 1, aid: 2, title: bvid === 'BVother' ? 'M3R8L3RUN tutorial' : 'random video', desc: '', pic: '', duration: 20, owner: { name: bvid === 'BVother' ? 'Other' : 'M3R8L3RUN' } }),
    },
    './wbi': { fetchUpUploads: async() => { throw new Error('space rate limited') } },
    './util': realUtil,
  }).default
  const result = await musicSearch.search('M3R8L3RUN', 1, 30)
  assert.deepEqual(Array.from(result.list, item => item.songmid), ['BVexact', 'BVother'])
  assert.equal(result.allPage, 1)
  assert.equal(result.total, 2)
})

test('bilibili exact-UP search falls back to pubdate-ordered exact-author results when the upload endpoint is blocked', async() => {
  const realUtil = util()
  const pubdateCalls = []
  const musicSearch = loadTs('src/utils/musicSdk/bili/musicSearch.js', {
    './request': {
      fetchJson: async url => {
        if (url.includes('order=pubdate')) {
          pubdateCalls.push(url)
          const page = Number(new URL(url).searchParams.get('page'))
          return {
            code: 0,
            data: {
              numResults: 4,
              numPages: 2,
              pagesize: 2,
              result: page === 1
                ? [
                  { bvid: 'BVpub1', title: 'Newest upload', author: 'M3R8L3RUN', mid: 777, duration: '01:00' },
                  { bvid: 'BVpub2', title: 'Second upload', author: 'M3R8L3RUN', mid: 777, duration: '02:00' },
                ]
                : [
                  { bvid: 'BVpub3', title: 'Third upload', author: 'M3R8L3RUN', mid: 777, duration: '03:00' },
                  { bvid: 'BVother', title: 'Not this UP', author: 'Other', mid: 111, duration: '00:30' },
                ],
            },
          }
        }
        return {
          code: 0,
          data: {
            numResults: 2,
            numPages: 1,
            pagesize: 2,
            result: [
              { bvid: 'BVother', title: 'M3R8L3RUN tutorial', author: 'Other', mid: 111, duration: '00:30' },
              { bvid: 'BVexact', title: 'random video', author: 'M3R8L3RUN', mid: 777, duration: '00:20' },
            ],
          },
        }
      },
      refreshBuvidCookie: async() => '',
    },
    './musicInfo': {
      getView: async bvid => ({
        bvid,
        cid: 1,
        aid: 2,
        title: bvid,
        desc: '',
        pic: '',
        duration: 60,
        owner: { name: bvid === 'BVother' ? 'Other' : 'M3R8L3RUN' },
      }),
    },
    './wbi': { fetchUpUploads: async() => { throw new Error('space rate limited') } },
    './util': realUtil,
  }).default

  const first = await musicSearch.search('M3R8L3RUN', 1, 2)
  assert.deepEqual(Array.from(first.list, item => item.songmid), ['BVpub1', 'BVpub2'])
  assert.equal(first.allPage, 2)
  assert.equal(first.total, 4)

  const second = await musicSearch.search('M3R8L3RUN', 2, 2)
  assert.deepEqual(Array.from(second.list, item => item.songmid), ['BVpub3'], 'non-UP entries are filtered out of the pubdate fallback')
  assert.equal(second.allPage, 2)
  assert.equal(pubdateCalls.length, 2)
})
