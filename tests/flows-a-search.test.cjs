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
    sources: ['kw', 'kg', 'all'],
    listInfos: {
      all: { page: 1, maxPage: 0, limit: 30, total: 0, list: [], key: null },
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
    sources: ['kw', 'kg', 'all'],
    listInfos: {
      all: { page: 1, limit: 15, total: 0, list: [], key: null, tagId: '', sortId: '' },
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
  const refreshed = await core.search('周杰伦', 1, 'kw', undefined, true)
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

test('F-03: “全部”源搜索旧请求的 partial 与最终回包不会覆盖新搜索', async() => {
  const { state, core, impl } = createMusicEnv()
  const pending = new Map()
  impl.kw = (text, page) => {
    const d = deferred()
    pending.set(`kw:${text}:${page}`, d)
    return d.promise
  }
  impl.kg = (text, page) => {
    const d = deferred()
    pending.set(`kg:${text}:${page}`, d)
    return d.promise
  }
  const partialA = []
  const partialB = []
  const pA = core.search('A', 1, 'all', list => partialA.push(ids(list).sort()))
  const pB = core.search('B', 1, 'all', list => partialB.push(ids(list).sort()))

  // 旧请求 A 的 kw 先回来：不得触发 partial
  pending.get('kw:A:1').resolve(musicResult('kw', [mkMusic('kw', 'A')], { allPage: 1, total: 1 }))
  await flush()
  assert.deepEqual(partialA, [])

  // 新请求 B 的 kw、kg 陆续回来
  pending.get('kw:B:1').resolve(musicResult('kw', [mkMusic('kw', 'B')], { allPage: 2, total: 60 }))
  await flush()
  assert.deepEqual(partialB, [['kw-B']])
  pending.get('kg:B:1').resolve(musicResult('kg', [mkMusic('kg', 'B')], { allPage: 1, total: 1 }))
  const listB = await pB
  assert.deepEqual(ids(listB).sort(), ['kg-B', 'kw-B'])
  assert.deepEqual(partialB.at(-1), ['kg-B', 'kw-B'])

  // 旧请求 A 的 kg 最后回来：A 的最终回包为 []，不得覆盖 B 的列表
  pending.get('kg:A:1').resolve(musicResult('kg', [mkMusic('kg', 'A')], { allPage: 1, total: 1 }))
  assert.deepEqual(ids(await pA), [])
  assert.deepEqual(partialA, [])
  assert.deepEqual(ids(state.listInfos.all.list).sort(), ['kg-B', 'kw-B'])
  assert.equal(state.searchText, 'B')
  assert.equal(state.source, 'all')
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

test('F-03: “全部”源歌单搜索旧请求回包不覆盖新搜索，并正确计算各源/全部最大页数', async() => {
  const { state, core, calls, impl } = createSonglistEnv()
  const pending = new Map()
  impl.kw = (text, page) => {
    const d = deferred()
    pending.set(`kw:${text}:${page}`, d)
    return d.promise
  }
  impl.kg = (text, page) => {
    const d = deferred()
    pending.set(`kg:${text}:${page}`, d)
    return d.promise
  }
  const pA = core.search('A', 1, 'all')
  const pB = core.search('B', 1, 'all')
  // 旧请求 A 的两个源都回来：最终回包为 [] 且不得写状态
  pending.get('kw:A:1').resolve(songlistResult('kw', [mkList('kw', 'A')], { total: 50 }))
  pending.get('kg:A:1').resolve(songlistResult('kg', [mkList('kg', 'A')], { total: 10 }))
  assert.deepEqual(ids(await pA), [])
  assert.deepEqual(ids(state.listInfos.all.list), [])

  // 新请求 B：kw 3 页，kg 1 页
  pending.get('kw:B:1').resolve(songlistResult('kw', [mkList('kw', 'B1')], { total: 50 }))
  pending.get('kg:B:1').resolve(songlistResult('kg', [mkList('kg', 'B1')], { total: 10 }))
  const listB = await pB
  assert.deepEqual(ids(listB).sort(), ['kg-B1', 'kw-B1'])
  assert.equal(state.maxPages.kw, 3)
  assert.equal(state.maxPages.kg, 1)
  assert.equal(state.maxPages.all, 3)
  assert.equal(state.listInfos.all.page, 1)

  // 第 2 页只请求仍有后续页的 kw（kg 已到末页被跳过）
  calls.length = 0
  const p2 = core.search('B', 2, 'all')
  assert.deepEqual(calls.map(call => call.source), ['kw'])
  pending.get('kw:B:2').resolve(songlistResult('kw', [mkList('kw', 'B2')], { total: 50 }))
  const list2 = await p2
  // F-29（另一组修复）会对合并后的全部结果重新按相似度排序，这里只校验成员与分页状态
  assert.deepEqual(ids(list2).sort(), ['kg-B1', 'kw-B1', 'kw-B2'])
  assert.equal(state.maxPages.all, 3)
  assert.equal(state.listInfos.all.page, 2)

  // 第 3 页仍是 kw，且此时 page >= maxPages.all 可判为 end
  calls.length = 0
  const p3 = core.search('B', 3, 'all')
  assert.deepEqual(calls.map(call => call.source), ['kw'])
  pending.get('kw:B:3').resolve(songlistResult('kw', [mkList('kw', 'B3')], { total: 50 }))
  await p3
  assert.equal(state.maxPages.all, 3)
  assert.equal(state.listInfos.all.page, 3)
  assert.ok(state.listInfos.all.page >= state.maxPages.all)
})
