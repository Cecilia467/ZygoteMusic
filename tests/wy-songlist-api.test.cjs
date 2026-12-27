const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils', file), 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require: id => imports[id] })
  return exports
}

const common = {
  formatPlayTime: value => String(value),
  sizeFormate: value => String(value),
  dateFormat: value => String(value),
  formatPlayCount: value => String(value),
  formatSingerName: list => (list || []).map(s => s.name).join('、'),
}

function loadSongList(responses) {
  const requests = []
  const detailCalls = []
  const httpFetch = (url, options) => {
    requests.push({ url, options })
    const key = Object.keys(responses).find(k => url.includes(k))
    if (!key) return { promise: Promise.reject(new Error('unexpected URL ' + url)) }
    const body = typeof responses[key] === 'function' ? responses[key](url, options) : responses[key]
    return { promise: Promise.resolve({ statusCode: 200, body }) }
  }
  const songList = load('musicSdk/wy/songList.js', {
    '../../request': { httpFetch },
    '../../index': common,
    './musicDetail': {
      getList: async(ids) => {
        detailCalls.push(ids)
        return { source: 'wy', list: ids.map(id => ({ songmid: id, source: 'wy' })) }
      },
    },
    './utils/index': { eapiRequest: () => ({ promise: Promise.reject(new Error('eapi not used')) }) },
    '../utils': { formatSingerName: common.formatSingerName },
  }).default
  return { songList, requests, detailCalls }
}

test('NetEase playlist list uses the public /api/playlist/list endpoint', async() => {
  const { songList, requests } = loadSongList({
    '/api/playlist/list': {
      code: 200,
      total: '1234',
      playlists: [{ id: 7, name: '热歌', creator: { nickname: '官方' }, coverImgUrl: 'cover', trackCount: 20, playCount: 10000, description: 'desc', createTime: 0 }],
    },
  })
  const result = await songList.getList('hot', '全部', 2)
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /^https:\/\/music\.163\.com\/api\/playlist\/list\?/)
  assert.match(requests[0].url, /cat=%E5%85%A8%E9%83%A8/)
  assert.match(requests[0].url, /order=hot/)
  assert.match(requests[0].url, /limit=30/)
  assert.match(requests[0].url, /offset=30/)
  assert.match(requests[0].url, /total=true/)
  assert.notEqual(requests[0].options?.method, 'post')
  assert.equal(result.list.length, 1)
  assert.equal(result.list[0].id, '7')
  assert.equal(result.list[0].source, 'wy')
  assert.equal(result.total, 1234)
})

test('NetEase playlist tags use the public catalogue and hottags endpoints', async() => {
  const { songList, requests } = loadSongList({
    '/api/playlist/catalogue': { code: 200, sub: [{ category: 0, name: '华语' }], categories: { 0: '语种' } },
    '/api/playlist/hottags': { code: 200, tags: [{ playlistTag: { name: '华语' } }] },
  })
  const result = await songList.getTags()
  assert.deepEqual(requests.map(r => r.url).sort(), [
    'https://music.163.com/api/playlist/catalogue',
    'https://music.163.com/api/playlist/hottags',
  ])
  assert.equal(result.source, 'wy')
  assert.equal(result.tags[0].list[0].id, '华语')
  assert.equal(result.hotTag[0].name, '华语')
})

test('NetEase playlist detail uses /api/v6/playlist/detail and fetches missing track details', async() => {
  const { songList, requests, detailCalls } = loadSongList({
    '/api/v6/playlist/detail': {
      code: 200,
      playlist: {
        name: '热歌榜',
        coverImgUrl: 'cover',
        description: 'desc',
        playCount: 10000,
        creator: { nickname: '官方' },
        trackIds: [{ id: 1 }, { id: 2 }],
        tracks: [{ id: 1 }],
      },
      privileges: [{ id: 1, maxbr: 128000 }],
    },
  })
  const result = await songList.getListDetail('3778678', 1)
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /^https:\/\/music\.163\.com\/api\/v6\/playlist\/detail\?id=3778678&n=100000&s=8$/)
  assert.deepEqual(detailCalls, [[1, 2]])
  assert.equal(result.source, 'wy')
  assert.equal(result.total, 2)
  assert.equal(result.list.length, 2)
  assert.equal(result.info.name, '热歌榜')
  assert.equal(result.info.author, '官方')
})

test('NetEase song detail uses /api/v3/song/detail form fields instead of weapi', async() => {
  const requests = []
  const musicDetail = load('musicSdk/wy/musicDetail.js', {
    '../../request': {
      httpFetch: (url, options) => {
        requests.push({ url, options })
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 200,
              songs: [{ id: 1, name: '晴天', ar: [{ name: '周杰伦' }], al: { id: 2, name: '叶惠美', picUrl: 'p' }, dt: 269000, h: { size: 100 }, l: { size: 50 } }],
              privileges: [{ id: 1, maxbr: 320000 }],
            },
          }),
        }
      },
    },
    '../../index': common,
  }).default
  const result = await musicDetail.getList([1, 2])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://music.163.com/api/v3/song/detail')
  assert.equal(requests[0].options.method, 'post')
  assert.equal(requests[0].options.form.c, '[{"id":1},{"id":2}]')
  assert.equal(requests[0].options.form.ids, '[1,2]')
  assert.equal(result.list.length, 1)
  assert.equal(result.list[0].name, '晴天')
})

test('NetEase music info uses /api/v3/song/detail', async() => {
  const requests = []
  const musicInfo = load('musicSdk/wy/musicInfo.js', {
    '../../request': {
      httpFetch: (url, options) => {
        requests.push({ url, options })
        return { promise: Promise.resolve({ body: { code: 200, songs: [{ id: 42, name: '夜曲' }] } }) }
      },
    },
  }).default
  const info = await musicInfo(42).promise
  assert.equal(requests[0].url, 'https://music.163.com/api/v3/song/detail')
  assert.equal(requests[0].options.form.c, '[{"id":42}]')
  assert.equal(info.name, '夜曲')
})
