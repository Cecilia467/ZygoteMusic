const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, deferred, flush } = require('./flows-a-helpers.cjs')

const ids = list => Array.from(list, item => item.id)
const mkMusic = (source, id) => ({
  id: `${source}-${id}`,
  songmid: id,
  name: `song-${id}`,
  singer: 'singer',
  source,
  meta: { songId: id, albumName: '', picUrl: '', _qualitys: {}, qualitys: [] },
})
const mkList = (source, id) => ({ id: `${source}-${id}`, name: `list-${id}`, source, author: 'a' })

const musicResult = (source, list, { allPage = 1, limit = 30, total = list.length } = {}) => ({ list, allPage, limit, total, source })
const songlistResult = (source, list, { limit = 18, total = list.length } = {}) => ({ list, limit, total, source })

function createMusicEnv() {
  const state = {
    searchText: '',
    source: 'kw',
    sources: ['kw', 'kg'],
    listInfos: {
      kw: { page: 1, maxPage: 0, limit: 30, total: 0, list: [], key: '' },
      kg: { page: 1, maxPage: 0, limit: 30, total: 0, list: [], key: '' },
    },
    maxPages: { kw: 0, kg: 0 },
  }
  const actions = loadTs('src/store/search/music/action.ts', {
    './state': esmDefault(state),
    '@/utils/common': {
      sortInsert: (arr, item) => { arr.push(item) },
      similar: () => 0,
      arrPush: (arr, items) => { for (const item of items) arr.push(item) },
    },
    '@/utils': {
      deduplicationList: list => {
        const seen = new Set()
        return list.filter(item => {
          if (seen.has(item.id)) return false
          seen.add(item.id)
          return true
        })
      },
      toNewMusicInfo: item => ({ ...item }),
    },
  }).default
  const calls = []
  const impl = { kw: null, kg: null }
  const sdk = {
    sources: [{ id: 'kw' }, { id: 'kg' }],
    kw: { musicSearch: { search: (text, page, limit) => { calls.push({ source: 'kw', text, page, limit }); return impl.kw(text, page, limit) } } },
    kg: { musicSearch: { search: (text, page, limit) => { calls.push({ source: 'kg', text, page, limit }); return impl.kg(text, page, limit) } } },
  }
  const core = loadTs('src/core/search/music.ts', {
    '@/store/search/music/state': esmDefault(state),
    '@/store/search/music/action': esmDefault(actions),
    '@/utils/musicSdk': esmDefault(sdk),
  })
  return { state, core, calls, impl }
}

function createSonglistEnv() {
  const state = {
    searchText: '',
    source: 'kw',
    sources: ['kw', 'kg'],
    listInfos: {
      kw: { page: 1, limit: 18, total: 0, list: [], key: null, tagId: '', sortId: '' },
      kg: { page: 1, limit: 18, total: 0, list: [], key: null, tagId: '', sortId: '' },
    },
    maxPages: { kw: 0, kg: 0 },
  }
  const actions = loadTs('src/store/search/songlist/action.ts', {
    './state': esmDefault(state),
    '@/utils/common': {
      sortInsert: (arr, item) => { arr.push(item) },
      similar: () => 0,
    },
  }).default
  const calls = []
  const impl = { kw: null, kg: null }
  const sdk = {
    sources: [{ id: 'kw' }, { id: 'kg' }],
    kw: { songList: { search: (text, page, limit) => { calls.push({ source: 'kw', text, page, limit }); return impl.kw(text, page, limit) } } },
    kg: { songList: { search: (text, page, limit) => { calls.push({ source: 'kg', text, page, limit }); return impl.kg(text, page, limit) } } },
  }
  const core = loadTs('src/core/search/songlist.ts', {
    '@/store/search/songlist/state': esmDefault(state),
    '@/store/search/songlist/action': esmDefault(actions),
    '@/utils/musicSdk': esmDefault(sdk),
  })
  return { state, core, calls, impl }
}

// ---------------------------------------------------------------- music core

test('F-04: 单源歌曲搜索加载更多失败后重试会真正重新请求（不命中失败请求留下的 key）', async() => {
  const { state, core, calls, impl } = createMusicEnv()
  let page2Attempts = 0
  impl.kw = (text, page) => {
    if (page === 1) return Promise.resolve(musicResult('kw', [mkMusic('kw', 1), mkMusic('kw', 2)], { allPage: 3, total: 90 }))
    page2Attempts++
    if (page2Attempts === 1) return Promise.reject(new Error('network down'))
    return Promise.resolve(musicResult('kw', [mkMusic('kw', 3)], { allPage: 3, total: 90 }))
  }
  const first = await core.search('晴天', 1, 'kw')
  assert.deepEqual(ids(first), ['kw-1', 'kw-2'])
  assert.equal(state.listInfos.kw.key, '1__晴天')
  assert.equal(state.listInfos.kw.page, 1)

  await assert.rejects(core.search('晴天', 2, 'kw'), /network down/)
  // 失败后 key/page 保持上一页状态，不留下 '2__晴天'
  assert.equal(state.listInfos.kw.key, '1__晴天')
  assert.equal(state.listInfos.kw.page, 1)
  assert.deepEqual(ids(state.listInfos.kw.list), ['kw-1', 'kw-2'])

  const retried = await core.search('晴天', 2, 'kw')
  assert.equal(page2Attempts, 2)
  assert.equal(calls.filter(call => call.page === 2).length, 2)
  assert.equal(state.listInfos.kw.key, '2__晴天')
  assert.equal(state.listInfos.kw.page, 2)
  assert.deepEqual(ids(retried), ['kw-1', 'kw-2', 'kw-3'])

  // 成功之后同一页才命中缓存
  const callsBefore = calls.length
  const cached = await core.search('晴天', 2, 'kw')
  assert.equal(calls.length, callsBefore)
  assert.deepEqual(ids(cached), ['kw-1', 'kw-2', 'kw-3'])
})

test('F-05: 单源歌曲搜索刷新（isRefresh）绕过第 1 页缓存并替换列表', async() => {
  const { state, core, calls, impl } = createMusicEnv()
  let version = 1
  impl.kw = (text, page) => Promise.resolve(musicResult('kw', [mkMusic('kw', `v${version}-p${page}`)], { allPage: 2, total: 60 }))
  await core.search('周杰伦', 1, 'kw')
  assert.equal(calls.length, 1)
  // 普通重复调用命中缓存
  await core.search('周杰伦', 1, 'kw')
  assert.equal(calls.length, 1)

  version = 2
  const refreshed = await core.search('周杰伦', 1, 'kw', true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].page, 1)
  assert.deepEqual(ids(refreshed), ['kw-v2-p1'])
  assert.equal(state.listInfos.kw.page, 1)
  assert.equal(state.listInfos.kw.key, '1__周杰伦')

  // 刷新后仍可加载更多
  const more = await core.search('周杰伦', 2, 'kw')
  assert.equal(calls.length, 3)
  assert.deepEqual(ids(more), ['kw-v2-p1', 'kw-v2-p2'])
})

test('F-03: 单源歌曲搜索旧请求迟到回包不会清空/覆盖新关键词结果', async() => {
  const { state, core, impl } = createMusicEnv()
  const pending = new Map()
  impl.kw = (text, page) => {
    const d = deferred()
    pending.set(`${text}:${page}`, d)
    return d.promise
  }
  const pA = core.search('A', 1, 'kw')
  const pB = core.search('B', 1, 'kw')
  // 新关键词 B 先返回
  pending.get('B:1').resolve(musicResult('kw', [mkMusic('kw', 'B')], { allPage: 2, total: 60 }))
  const listB = await pB
  assert.deepEqual(ids(listB), ['kw-B'])
  assert.equal(state.searchText, 'B')
  // 旧关键词 A 的回包迟到：返回 [] 且不得改动 store
  pending.get('A:1').resolve(musicResult('kw', [mkMusic('kw', 'A')], { allPage: 2, total: 60 }))
  assert.deepEqual(ids(await pA), [])
  assert.deepEqual(ids(state.listInfos.kw.list), ['kw-B'])
  assert.equal(state.listInfos.kw.key, '1__B')
  assert.equal(state.listInfos.kw.page, 1)
  assert.equal(state.searchText, 'B')

  // 旧请求先返回、新请求后返回：旧请求已过期，同样不得写入
  const pC = core.search('C', 1, 'kw')
  const pD = core.search('D', 1, 'kw')
  pending.get('C:1').resolve(musicResult('kw', [mkMusic('kw', 'C')]))
  assert.deepEqual(ids(await pC), [])
  assert.deepEqual(ids(state.listInfos.kw.list), ['kw-B'])
  pending.get('D:1').resolve(musicResult('kw', [mkMusic('kw', 'D')]))
  assert.deepEqual(ids(await pD), ['kw-D'])
  assert.deepEqual(ids(state.listInfos.kw.list), ['kw-D'])
  assert.equal(state.searchText, 'D')
  assert.equal(state.listInfos.kw.key, '1__D')
})

// ------------------------------------------------------------- songlist core

test('F-04: 单源歌单搜索加载更多失败后重试会真正重新请求', async() => {
  const { state, core, calls, impl } = createSonglistEnv()
  let page2Attempts = 0
  impl.kw = (text, page) => {
    if (page === 1) return Promise.resolve(songlistResult('kw', [mkList('kw', 1), mkList('kw', 2)], { total: 50 }))
    page2Attempts++
    if (page2Attempts === 1) return Promise.reject(new Error('timeout'))
    return Promise.resolve(songlistResult('kw', [mkList('kw', 3)], { total: 50 }))
  }
  const first = await core.search('晴天', 1, 'kw')
  assert.deepEqual(ids(first), ['kw-1', 'kw-2'])
  assert.equal(state.listInfos.kw.key, '1__kw__晴天')
  assert.equal(state.maxPages.kw, 3)

  await assert.rejects(core.search('晴天', 2, 'kw'), /timeout/)
  assert.equal(state.listInfos.kw.key, '1__kw__晴天')
  assert.equal(state.listInfos.kw.page, 1)
  assert.deepEqual(ids(state.listInfos.kw.list), ['kw-1', 'kw-2'])

  const retried = await core.search('晴天', 2, 'kw')
  assert.equal(page2Attempts, 2)
  assert.equal(calls.filter(call => call.page === 2).length, 2)
  assert.equal(state.listInfos.kw.key, '2__kw__晴天')
  assert.equal(state.listInfos.kw.page, 2)
  assert.deepEqual(ids(retried), ['kw-1', 'kw-2', 'kw-3'])

  const callsBefore = calls.length
  const cached = await core.search('晴天', 2, 'kw')
  assert.equal(calls.length, callsBefore)
  assert.deepEqual(ids(cached), ['kw-1', 'kw-2', 'kw-3'])
})

test('F-05: 单源歌单搜索刷新绕过缓存并替换列表', async() => {
  const { state, core, calls, impl } = createSonglistEnv()
  let version = 1
  impl.kw = (text, page) => Promise.resolve(songlistResult('kw', [mkList('kw', `v${version}-p${page}`)], { total: 50 }))
  await core.search('周杰伦', 1, 'kw')
  assert.equal(calls.length, 1)
  await core.search('周杰伦', 1, 'kw')
  assert.equal(calls.length, 1)

  version = 2
  const refreshed = await core.search('周杰伦', 1, 'kw', true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].page, 1)
  assert.deepEqual(ids(refreshed), ['kw-v2-p1'])
  assert.equal(state.listInfos.kw.page, 1)
  assert.equal(state.listInfos.kw.key, '1__kw__周杰伦')

  const more = await core.search('周杰伦', 2, 'kw')
  assert.equal(calls.length, 3)
  assert.deepEqual(ids(more), ['kw-v2-p1', 'kw-v2-p2'])
})

test('F-03: 单源歌单搜索旧请求迟到回包不会覆盖新关键词结果', async() => {
  const { state, core, impl } = createSonglistEnv()
  const pending = new Map()
  impl.kw = (text, page) => {
    const d = deferred()
    pending.set(`${text}:${page}`, d)
    return d.promise
  }
  const pA = core.search('A', 1, 'kw')
  const pB = core.search('B', 1, 'kw')
  pending.get('B:1').resolve(songlistResult('kw', [mkList('kw', 'B')], { total: 50 }))
  assert.deepEqual(ids(await pB), ['kw-B'])
  pending.get('A:1').resolve(songlistResult('kw', [mkList('kw', 'A')], { total: 50 }))
  assert.deepEqual(ids(await pA), [])
  assert.deepEqual(ids(state.listInfos.kw.list), ['kw-B'])
  assert.equal(state.listInfos.kw.key, '1__kw__B')
  assert.equal(state.listInfos.kw.page, 1)
  assert.equal(state.searchText, 'B')
  assert.equal(state.maxPages.kw, 3)
})
