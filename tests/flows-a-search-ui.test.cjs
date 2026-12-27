const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, deferred, flush } = require('./flows-a-helpers.cjs')

function createFakeList() {
  const fake = {
    listCalls: [],
    statusCalls: [],
    ids: [],
    status: 'idle',
    setList(list, append = false, showSource = false) {
      const next = Array.from(list, item => item.id)
      fake.listCalls.push({ ids: next, append, showSource })
      fake.ids = append ? [...fake.ids, ...next] : next
    },
    setStatus(status) {
      fake.status = status
      fake.statusCalls.push(status)
    },
  }
  return fake
}

const reactMocks = () => {
  const effects = []
  return {
    effects,
    react: {
      forwardRef: fn => fn,
      useRef: initial => ({ current: initial }),
      useEffect: fn => { effects.push(fn) },
      useImperativeHandle: (ref, create) => { ref.current = create() },
    },
  }
}

const jsxRuntime = {
  jsx: (type, props) => ({ type, props }),
  jsxs: (type, props) => ({ type, props }),
  Fragment: 'Fragment',
}

// ------------------------------------------------------------- MusicList

function mountMusicList() {
  const state = {
    searchText: '',
    source: 'kw',
    sources: ['kw', 'kg', 'all'],
    maxPages: { kw: 0, kg: 0 },
    listInfos: {
      all: { page: 1, maxPage: 2, limit: 30, total: 60, list: [], key: null },
      kw: { page: 1, maxPage: 2, limit: 30, total: 60, list: [], key: '' },
      kg: { page: 1, maxPage: 2, limit: 30, total: 60, list: [], key: '' },
    },
  }
  const calls = []
  let activeCall = null
  // 模拟 core 层：只有最新一次发起的搜索（无论关键词/源）的回包才写入 store
  const resolveCall = (call, list, opts) => {
    if (activeCall !== call) return
    const { allPage = 2 } = opts ?? {}
    const { text, page, source } = call
    const info = state.listInfos[source]
    info.list = page === 1 ? [...list] : [...info.list, ...list]
    info.page = page
    info.maxPage = allPage
    info.key = `${page}__${text}`
    state.searchText = text
    state.source = source
  }
  const search = (text, page, source, onPartial, isRefresh) => {
    const d = deferred()
    const call = { text, page, source, onPartial, isRefresh: !!isRefresh, resolve: (list, opts) => { resolveCall(call, list, opts); d.resolve(list) }, reject: d.reject }
    calls.push(call)
    activeCall = call
    return d.promise
  }
  const { react, effects } = reactMocks()
  const mod = loadTs('src/screens/Home/Views/Search/MusicList.tsx', {
    react,
    'react/jsx-runtime': jsxRuntime,
    '@/components/OnlineList': esmDefault('OnlineList'),
    '@/core/search/music': { search },
    '@/store/search/music/state': esmDefault(state),
  }, { requestAnimationFrame: fn => fn() })
  const ref = { current: null }
  const element = mod.default({}, ref)
  for (const effect of effects) effect()
  const fakeList = createFakeList()
  element.props.ref.current = fakeList
  return { state, calls, ref, element, fakeList }
}

test('F-03 (MusicList): 旧关键词/旧源的迟到回包与 partial 不会清空或覆盖新搜索结果', async() => {
  const { calls, ref, fakeList } = mountMusicList()
  const pA = ref.current.loadList('A', 'kw')
  const pB = ref.current.loadList('B', 'kw')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].text, 'A')
  assert.equal(calls[1].text, 'B')
  assert.equal(typeof calls[0].onPartial, 'function')

  // 旧请求 A 的 partial 在新请求 B 发起后才到：必须丢弃
  calls[0].onPartial([{ id: 'a-partial' }])
  assert.deepEqual(fakeList.ids, [])

  // B 先返回并渲染
  calls[1].resolve([{ id: 'b-1' }])
  await pB
  assert.deepEqual(fakeList.ids, ['b-1'])
  assert.equal(fakeList.status, 'idle')

  // A 的旧回包（core 对过期请求返回 []）迟到：不得清空 B 的结果/状态
  calls[0].resolve([])
  await pA
  assert.deepEqual(fakeList.ids, ['b-1'])
  assert.equal(fakeList.status, 'idle')

  // 旧请求先返回、新请求后返回：旧回包也不得写入
  const pC = ref.current.loadList('C', 'kw')
  const pD = ref.current.loadList('D', 'kw')
  calls[2].resolve([{ id: 'c-1' }])
  await pC
  assert.deepEqual(fakeList.ids, [])
  calls[3].resolve([{ id: 'd-1' }])
  await pD
  assert.deepEqual(fakeList.ids, ['d-1'])
})

test('F-03 (MusicList): 加载更多/刷新在切源或改词后返回时不会追加/覆盖新列表', async() => {
  const { calls, ref, element, fakeList } = mountMusicList()
  // 初始搜索 B（3 页）
  const p0 = ref.current.loadList('B', 'kw')
  calls[0].resolve([{ id: 'b-1' }])
  await p0
  assert.equal(fakeList.status, 'idle')

  // 加载第 2 页（挂起）
  element.props.onLoadMore()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].page, 2)
  assert.equal(calls[1].text, 'B')
  assert.equal(fakeList.status, 'loading')

  // 未返回时改搜 C：旧的分页回包不得追加进 C 的列表，也不得改写状态
  const pC = ref.current.loadList('C', 'kw')
  calls[2].resolve([{ id: 'c-1' }], { allPage: 1 })
  await pC
  assert.deepEqual(fakeList.ids, ['c-1'])
  assert.equal(fakeList.status, 'end')
  calls[1].resolve([{ id: 'b-2' }])
  await flush()
  assert.deepEqual(fakeList.ids, ['c-1'])
  assert.equal(fakeList.status, 'end')

  // 刷新（挂起）期间切源：旧刷新回包不得覆盖新源结果
  element.props.onRefresh()
  assert.equal(calls.length, 4)
  assert.equal(calls[3].page, 1)
  assert.equal(calls[3].isRefresh, true)
  const pD = ref.current.loadList('D', 'kg')
  calls[4].resolve([{ id: 'd-1' }], { allPage: 1 })
  await pD
  assert.deepEqual(fakeList.ids, ['d-1'])
  calls[3].resolve([{ id: 'b-refreshed' }], { allPage: 1 })
  await flush()
  assert.deepEqual(fakeList.ids, ['d-1'])
  assert.equal(fakeList.status, 'end')
})

test('F-05 (MusicList): 下拉刷新以 isRefresh=true 请求第一页并替换列表，失败时状态可恢复', async() => {
  const { calls, ref, element, fakeList } = mountMusicList()
  const p0 = ref.current.loadList('B', 'kw')
  calls[0].resolve([{ id: 'b-1' }, { id: 'b-2' }])
  await p0
  assert.deepEqual(fakeList.ids, ['b-1', 'b-2'])

  element.props.onRefresh()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].page, 1)
  assert.equal(calls[1].text, 'B')
  assert.equal(calls[1].source, 'kw')
  assert.equal(calls[1].isRefresh, true)
  assert.equal(fakeList.status, 'refreshing')
  calls[1].resolve([{ id: 'b-new' }])
  await flush()
  assert.deepEqual(fakeList.ids, ['b-new'])
  assert.equal(fakeList.listCalls.at(-1).append, false)
  assert.equal(fakeList.status, 'idle')

  // 刷新失败：显示 error，不保留 refreshing；再次刷新仍可成功
  element.props.onRefresh()
  calls[2].reject(new Error('network'))
  await flush()
  assert.equal(fakeList.status, 'error')
  element.props.onRefresh()
  assert.equal(calls.length, 4)
  calls[3].resolve([{ id: 'b-newer' }])
  await flush()
  assert.deepEqual(fakeList.ids, ['b-newer'])
  assert.equal(fakeList.status, 'idle')
})

// ----------------------------------------------------------- SonglistList

function mountSonglistList() {
  const state = {
    searchText: '',
    source: 'kw',
    sources: ['kw', 'kg', 'all'],
    maxPages: { kw: 0, kg: 0 },
    listInfos: {
      all: { page: 1, limit: 15, total: 0, list: [], key: null, tagId: '', sortId: '' },
      kw: { page: 1, limit: 18, total: 0, list: [], key: null, tagId: '', sortId: '' },
      kg: { page: 1, limit: 18, total: 0, list: [], key: null, tagId: '', sortId: '' },
    },
  }
  const calls = []
  let activeCall = null
  // 模拟 core 层：只有最新一次发起的搜索（无论关键词/源）的回包才写入 store
  const resolveCall = (call, list, opts) => {
    if (activeCall !== call) return
    const { maxPage = 2, allMaxPage = maxPage } = opts ?? {}
    const { text, page, source } = call
    const info = state.listInfos[source]
    info.list = page === 1 ? [...list] : [...info.list, ...list]
    info.page = page
    info.key = `${page}__${source}__${text}`
    state.maxPages[source] = maxPage
    if (source === 'all') state.maxPages.all = allMaxPage
    state.searchText = text
    state.source = source
  }
  const search = (text, page, source, isRefresh) => {
    const d = deferred()
    const call = { text, page, source, isRefresh: !!isRefresh, resolve: (list, opts) => { resolveCall(call, list, opts); d.resolve(Array.from(state.listInfos[source].list)) }, reject: d.reject }
    calls.push(call)
    activeCall = call
    return d.promise
  }
  const { react, effects } = reactMocks()
  const mod = loadTs('src/screens/Home/Views/Search/SonglistList.tsx', {
    react,
    'react/jsx-runtime': jsxRuntime,
    '@/screens/Home/Views/SongList/components/Songlist': esmDefault('Songlist'),
    '@/core/search/songlist': { search },
    '@/store/search/songlist/state': esmDefault(state),
  }, { requestAnimationFrame: fn => fn() })
  const ref = { current: null }
  const element = mod.default({}, ref)
  for (const effect of effects) effect()
  const fakeList = createFakeList()
  // Songlist 组件的 setList(list, showSource)：第二个参数是 showSource，列表整体替换
  fakeList.setList = (list, showSource = false) => {
    const next = Array.from(list, item => item.id)
    fakeList.listCalls.push({ ids: next, showSource })
    fakeList.ids = next
  }
  element.props.ref.current = fakeList
  return { state, calls, ref, element, fakeList }
}

test('F-03 (SonglistList): 旧关键词的迟到回包不会覆盖新关键词的歌单结果', async() => {
  const { calls, ref, fakeList } = mountSonglistList()
  const pA = ref.current.loadList('A', 'kw')
  const pB = ref.current.loadList('B', 'kw')
  calls[1].resolve([{ id: 'kw-B' }], { maxPage: 3 })
  await pB
  assert.deepEqual(fakeList.ids, ['kw-B'])
  assert.equal(fakeList.status, 'idle')

  // A 的旧回包（core 返回 []）迟到：不得清空 B
  calls[0].resolve([])
  await pA
  assert.deepEqual(fakeList.ids, ['kw-B'])
  assert.equal(fakeList.status, 'idle')

  // 旧先回、新后回：旧回包不得写入
  const pC = ref.current.loadList('C', 'kw')
  const pD = ref.current.loadList('D', 'kw')
  calls[2].resolve([{ id: 'kw-C' }])
  await pC
  assert.deepEqual(fakeList.ids, [])
  calls[3].resolve([{ id: 'kw-D' }], { maxPage: 1 })
  await pD
  assert.deepEqual(fakeList.ids, ['kw-D'])
  assert.equal(fakeList.status, 'end')
})

test('F-03/F-04 (SonglistList): 加载更多失败后重试仍请求同一页，成功追加并按 maxPages 判定 end', async() => {
  const { state, calls, ref, element, fakeList } = mountSonglistList()
  const p0 = ref.current.loadList('B', 'kw')
  calls[0].resolve([{ id: 'kw-1' }], { maxPage: 2 })
  await p0
  assert.equal(fakeList.status, 'idle')

  element.props.onLoadMore()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].page, 2)
  assert.equal(calls[1].text, 'B')
  calls[1].reject(new Error('network'))
  await flush()
  assert.equal(fakeList.status, 'error')
  // 失败后 info.page 仍是 1，重试仍请求第 2 页
  assert.equal(state.listInfos.kw.page, 1)

  element.props.onLoadMore()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].page, 2)
  calls[2].resolve([{ id: 'kw-2' }], { maxPage: 2 })
  await flush()
  assert.deepEqual(fakeList.ids, ['kw-1', 'kw-2'])
  assert.equal(fakeList.status, 'end')
  assert.equal(state.listInfos.kw.page, 2)
})

test('F-03/F-05 (SonglistList): 刷新绕过缓存、切源后旧刷新/旧分页回包不覆盖新列表', async() => {
  const { state, calls, ref, element, fakeList } = mountSonglistList()
  const p0 = ref.current.loadList('B', 'kw')
  calls[0].resolve([{ id: 'kw-1' }], { maxPage: 3 })
  await p0
  assert.equal(fakeList.status, 'idle')

  // 下拉刷新：isRefresh=true，替换列表
  element.props.onRefresh()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].page, 1)
  assert.equal(calls[1].isRefresh, true)
  assert.equal(fakeList.status, 'refreshing')
  calls[1].resolve([{ id: 'kw-new' }], { maxPage: 3 })
  await flush()
  assert.deepEqual(fakeList.ids, ['kw-new'])
  assert.equal(fakeList.status, 'idle')

  // 加载更多挂起期间切到其他源：旧源回包不得追加进新列表
  element.props.onLoadMore()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].page, 2)
  const pC = ref.current.loadList('C', 'kg')
  calls[3].resolve([{ id: 'kg-C' }], { maxPage: 1 })
  await pC
  assert.deepEqual(fakeList.ids, ['kg-C'])
  assert.equal(fakeList.status, 'end')
  calls[2].resolve([{ id: 'kw-old-page2' }], { maxPage: 3 })
  await flush()
  assert.deepEqual(fakeList.ids, ['kg-C'])
  assert.equal(fakeList.status, 'end')

  // 刷新挂起期间切源：旧刷新回包不得覆盖新源
  element.props.onRefresh()
  assert.equal(calls.length, 5)
  assert.equal(calls[4].source, 'kg')
  assert.equal(calls[4].isRefresh, true)
  const pD = ref.current.loadList('D', 'kw')
  calls[5].resolve([{ id: 'kw-D' }], { maxPage: 1 })
  await pD
  assert.deepEqual(fakeList.ids, ['kw-D'])
  calls[4].resolve([{ id: 'kg-refreshed' }], { maxPage: 1 })
  await flush()
  assert.deepEqual(fakeList.ids, ['kw-D'])
  assert.equal(fakeList.status, 'end')
  assert.equal(state.searchText, 'D')
})

test('F-03 (SonglistList): “全部”源以 maxPages.all 判定结束，并优先展示缓存', async() => {
  // 全部源：第 1 页 maxPages.all=3 -> idle
  const first = mountSonglistList()
  const p0 = first.ref.current.loadList('B', 'all')
  first.calls[0].resolve([{ id: 'kw-B1' }, { id: 'kg-B1' }], { maxPage: 3, allMaxPage: 3 })
  await p0
  assert.equal(first.fakeList.status, 'idle')
  assert.equal(first.fakeList.listCalls.at(-1).showSource, true)

  // 独立实例：命中缓存（searchText/source/列表均匹配）时不发请求，并按 maxPages.all 判 end
  const env2 = mountSonglistList()
  env2.state.searchText = 'B'
  env2.state.source = 'all'
  env2.state.listInfos.all.list = [{ id: 'cached-kw' }, { id: 'cached-kg' }]
  env2.state.listInfos.all.page = 3
  env2.state.maxPages.all = 3
  env2.ref.current.loadList('B', 'all')
  assert.equal(env2.calls.length, 0, 'cache hit should not issue a request')
  assert.deepEqual(env2.fakeList.ids, ['cached-kw', 'cached-kg'])
  assert.equal(env2.fakeList.status, 'end')

  // 单源缓存：page 1 / maxPages 2 -> idle（旧实现因 maxPages 恒 0 误判 end）
  const env3 = mountSonglistList()
  env3.state.searchText = 'S'
  env3.state.source = 'kw'
  env3.state.listInfos.kw.list = [{ id: 'cached-kw-1' }]
  env3.state.listInfos.kw.page = 1
  env3.state.maxPages.kw = 2
  env3.ref.current.loadList('S', 'kw')
  assert.equal(env3.calls.length, 0)
  assert.deepEqual(env3.fakeList.ids, ['cached-kw-1'])
  assert.equal(env3.fakeList.status, 'idle')
})
