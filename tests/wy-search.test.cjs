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

const detail = load('musicSdk/wy/musicDetail.js', { '../../index': load('common.ts') })
function setup(body) {
  const requests = []
  const search = load('musicSdk/wy/musicSearch.js', {
    './musicDetail': detail,
    './utils/index': {
      eapiRequest(url, params) {
        requests.push({ url, ...params })
        return { promise: Promise.resolve({ body }) }
      },
    },
  }).default
  return { search, requests }
}

test('网易单曲搜索：读取新版 baseInfo，按服务端上限翻页，不跳过第 21 到 30 首', async () => {
  const song = {
    id: 123, name: '晴天', ar: [{ name: '甲' }, { name: '乙' }], dt: 270000,
    al: { id: 42, name: '专辑', picUrl: 'https://example.org/cover' },
    privilege: { maxbr: 999000, maxBrLevel: 'hires' }, hr: { size: 1048576 },
  }
  const { search, requests } = setup({ code: 200, data: { totalCount: 335, resources: [{ baseInfo: song }] } })
  const page = await search.search('晴天', 1, 30)
  const [result] = page.list
  assert.equal(page.limit, 20)
  assert.equal(page.allPage, 17)
  assert.equal(result.source, 'wy')
  assert.equal(result.songmid, song.id)
  assert.equal(result.name, song.name)
  assert.equal(result.singer, '甲、乙')
  assert.equal(result.img, song.al.picUrl)
  assert.equal(result.interval, '04:30')
  assert.equal(result._types.flac24bit.size, '1.00 MiB')
  await search.search('晴天', 2, 30)
  await search.search('晴天', 3, 10)
  assert.equal(requests[0].url, '/api/search/song/page')
  assert.equal(requests[0].keyword, '晴天')
  assert.deepEqual(requests.map(r => [r.offset, r.limit, r.total]), [[0, 20, true], [20, 20, false], [20, 10, false]])
})

test('网易单曲搜索：跳过非歌曲条目，兼容旧结构和缺少音质信息的歌曲', async () => {
  const song = { id: 45, name: '测试', dt: 61000 }
  const { search } = setup({ code: 200, data: {
    resources: [null, {}, { baseInfo: { simpleSongData: song } }], totalCount: 3,
  } })
  const { list } = await search.search('测试')
  assert.equal(list.length, 1)
  assert.equal(list[0].songmid, 45)
  assert.equal(list[0].types.length, 0)
})

test('网易单曲搜索：无匹配时接口不返回 resources，异常响应不能冒充空结果', async () => {
  const { search } = setup({ code: 200, data: { totalCount: 0, hasMore: false } })
  assert.equal((await search.search('无结果')).list.length, 0)
  for (const body of [{ code: 400 }, { code: 200, data: { totalCount: 12 } }]) {
    await assert.rejects(setup(body).search.search('测试'), /网易云单曲搜索/)
  }
})
