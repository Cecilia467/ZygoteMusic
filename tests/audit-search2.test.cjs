/**
 * audit-search2 regression tests (SD2-01..SD2-32 fixes).
 * Loads app TS/TSX modules with typescript.transpileModule + vm and lightweight mocks.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, deferred, flush, waitFor } = require('./flows-a-helpers.cjs')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// ---------------------------------------------------------------------------
// SD2-01 / SD2-06: search cache-hit invalidates in-flight request; failed refresh retry
// ---------------------------------------------------------------------------

function mountSearchMusicList() {
  const state = {
    searchText: '',
    source: 'kw',
    sources: ['kw'],
    maxPages: { kw: 0 },
    listInfos: { kw: { page: 1, maxPage: 0, limit: 30, total: 0, list: [], key: '' } },
  }
  const action = loadTs('src/store/search/music/action.ts', {
    './state': esmDefault(state),
    '@/utils': {
      deduplicationList: list => {
        const seen = new Set()
        return list.filter(item => {
          if (seen.has(item.id)) return false
          seen.add(item.id)
          return true
        })
      },
      toNewMusicInfo: item => item,
    },
  }).default
  const pending = []
  const sdk = {
    kw: {
      musicSearch: {
        search: (text, page) => {
          const d = deferred()
          pending.push({ text, page, d })
          return d.promise
        },
      },
    },
  }
  const core = loadTs('src/core/search/music.ts', {
    '@/store/search/music/state': esmDefault(state),
    '@/store/search/music/action': esmDefault(action),
    '@/utils/musicSdk': esmDefault(sdk),
  })
  const react = {
    forwardRef: fn => fn,
    useRef: initial => ({ current: initial }),
    useEffect: fn => { fn() },
    useImperativeHandle: (ref, create) => { ref.current = create() },
  }
  const jsx = (type, props) => ({ type, props })
  const mod = loadTs('src/screens/Home/Views/Search/MusicList.tsx', {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@/components/OnlineList': esmDefault('OnlineList'),
    '@/core/search/music': core,
    '@/store/search/music/state': esmDefault(state),
  }, { requestAnimationFrame: fn => fn() })
  const ref = { current: null }
  const element = mod.default({}, ref)
  const fakeList = {
    ids: [],
    status: 'idle',
    // OnlineList.setList 始终用传入列表替换（isAppend 只影响多选状态），这里保持一致。
    setList(list) {
      const next = list.map(item => item.id)
      this.ids = next
    },
    setStatus(status) { this.status = status },
  }
  element.props.ref.current = fakeList
  return { state, pending, ref, element, fakeList }
}

test('SD2-01: MusicList 命中缓存时作废在途请求，迟到回包不会覆盖 store / 混入加载更多', async() => {
  const { pending, ref, element, fakeList } = mountSearchMusicList()
  const mk = (prefix, count) => Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${i}`, name: `${prefix}-${i}` }))

  const pA = ref.current.loadList('A', 'kw')
  pending.shift().d.resolve({ list: mk('a1', 2), allPage: 2, limit: 30, total: 60, source: 'kw' })
  await pA
  assert.deepEqual(fakeList.ids, ['a1-0', 'a1-1'])

  // B 请求在途
  const pB = ref.current.loadList('B', 'kw')
  assert.equal(pending.length, 1)
  // 用户点回 A：命中缓存，必须作废在途 B
  const pA2 = ref.current.loadList('A', 'kw')
  await pA2
  assert.deepEqual(fakeList.ids, ['a1-0', 'a1-1'])

  pending.shift().d.resolve({ list: mk('b1', 2), allPage: 2, limit: 30, total: 60, source: 'kw' })
  await pB
  await flush(10)
  assert.deepEqual(fakeList.ids, ['a1-0', 'a1-1'], '迟到的 B 回包不得改变界面')

  // 加载更多 A 第 2 页：只应追加 A2，不应混入 B1
  pending.length = 0
  element.props.onLoadMore()
  await flush(10)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].page, 2)
  pending.shift().d.resolve({ list: mk('a2', 2), allPage: 2, limit: 30, total: 60, source: 'kw' })
  await flush(10)
  assert.deepEqual(Array.from(fakeList.ids), ['a1-0', 'a1-1', 'a2-0', 'a2-1'])
  assert.ok(!fakeList.ids.some(id => id.startsWith('b1')), 'A 的加载更多不得混入 B 的结果')
})

test('SD2-06: 刷新失败清空 store 后，重试第 1 页不会把旧列表重复追加', async() => {
  const { pending, ref, element, fakeList } = mountSearchMusicList()
  const mk = (prefix, count) => Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${i}`, name: `${prefix}-${i}` }))
  const p0 = ref.current.loadList('A', 'kw')
  pending.shift().d.resolve({ list: mk('a1', 2), allPage: 2, limit: 30, total: 60, source: 'kw' })
  await p0

  element.props.onRefresh()
  pending.shift().d.reject(new Error('network'))
  await flush(20)
  assert.equal(fakeList.status, 'error')

  // 错误重试：OnlineList 在最近一次操作为刷新时会改走 onRefresh；这里验证刷新重试
  element.props.onRefresh()
  const call = pending.shift()
  assert.equal(call.page, 1)
  call.d.resolve({ list: mk('a1', 2), allPage: 2, limit: 30, total: 60, source: 'kw' })
  await flush(20)
  assert.deepEqual(fakeList.ids, ['a1-0', 'a1-1'], '不得把第 1 页追加到旧列表后面')
})

// ---------------------------------------------------------------------------
// SD2-09 / SD2-10: search tip visibility & source race
// ---------------------------------------------------------------------------

function mountTipList() {
  const state = {
    temp_source: 'kw',
    searchType: 'music',
    searchText: '',
    tipListInfo: { text: '', source: 'kw', list: [] },
    historyList: [],
  }
  const setListCalls = []
  let tipProps = null
  const tipInstance = {
    setList(list) { setListCalls.push(list.slice()) },
    setHeight() {},
  }
  const jsx = (type, props) => {
    if (type === 'SearchTipList') {
      tipProps = props
      if (props.ref) props.ref.current = tipInstance
    }
    return { type, props }
  }
  const react = {
    forwardRef: fn => fn,
    useRef: initial => ({ current: initial }),
    useState: initial => [initial === false ? true : initial, () => {}],
    useEffect: fn => { fn() },
    useImperativeHandle: (ref, create) => { ref.current = create() },
  }
  const sdk = {
    kw: { tipSearch: { search: () => { const d = deferred(); sdk._kw = d; return d.promise } } },
    tx: { tipSearch: { search: () => { const d = deferred(); sdk._tx = d; return d.promise } } },
  }
  const mod = loadTs('src/screens/Home/Views/Search/TipList.tsx', {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/row': { Row: 'Row' },
    '@/components/SearchTipList': esmDefault('SearchTipList'),
    '@/components/ui/icon': { Icon: 'Icon' },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/components/ui/text': { Text: 'Text' },
    '@/utils/pixelRatio': { scaleSizeH: n => n },
    '@/utils/musicSdk': esmDefault(sdk),
    '@/store/search/state': esmDefault(state),
    '@/core/search/search': {
      setSearchText: text => { state.searchText = text },
      setTipListInfo: (text, source) => { state.tipListInfo.text = text; state.tipListInfo.source = source },
      setTipList: list => { state.tipListInfo.list = list },
    },
    '@/utils': { debounce: fn => (...args) => fn(...args) },
  }, { requestAnimationFrame: fn => fn(), setTimeout, clearTimeout })
  const ref = { current: null }
  mod.default({ onSearch() {} }, ref)
  return { state, ref, sdk, setListCalls, getTipProps: () => tipProps }
}

test('SD2-09: 点背景关闭/提交后继续输入，提示列表仍能重新展示', async() => {
  const { ref, sdk, setListCalls, getTipProps } = mountTipList()
  ref.current.search('a', 500)
  sdk._kw.resolve(['a-tip'])
  await flush(20)
  assert.deepEqual(Array.from(setListCalls.at(-1)), ['a-tip'])

  // 点背景关闭
  getTipProps().onPressBg()
  assert.deepEqual(Array.from(setListCalls.at(-1)), [])

  // 继续输入
  ref.current.search('ab', 500)
  sdk._kw.resolve(['ab-tip'])
  await flush(20)
  assert.deepEqual(Array.from(setListCalls.at(-1)), ['ab-tip'], '背景关闭后继续输入仍应展示提示')
})

test('SD2-10: 切源后旧来源的迟到提示结果被丢弃', async() => {
  const { state, ref, sdk, setListCalls } = mountTipList()
  ref.current.search('abc', 500)
  // 请求在途时切源
  state.temp_source = 'tx'
  sdk._kw.resolve(['kw-tip'])
  await flush(20)
  assert.ok(!setListCalls.some(list => list.includes('kw-tip')), '旧来源提示不得展示')
  // 新来源正常展示
  ref.current.search('abc', 500)
  sdk._tx.resolve(['tx-tip'])
  await flush(20)
  assert.deepEqual(Array.from(setListCalls.at(-1)), ['tx-tip'])
})

// ---------------------------------------------------------------------------
// SD2-19 / SD2-21: list-internal search visibility & keyword checks
// ---------------------------------------------------------------------------

function mountListMusicSearch() {
  const state = { activeListId: 'userlist_1' }
  const listeners = { state: {}, app: {} }
  const setListCalls = []
  let tipProps = null
  const tipInstance = {
    setList(list) { setListCalls.push(list.map(item => item.id)) },
    setHeight() {},
  }
  const jsx = (type, props) => {
    if (type === 'SearchTipList') {
      tipProps = props
      if (props.ref) props.ref.current = tipInstance
    }
    return { type, props }
  }
  const react = {
    forwardRef: fn => fn,
    useRef: initial => ({ current: initial }),
    useState: initial => [initial === false ? true : initial, () => {}],
    useEffect: fn => { fn() },
    useImperativeHandle: (ref, create) => { ref.current = create() },
  }
  const music = [
    { id: 'm1', name: 'Alpha Song', singer: 's', meta: { albumName: '' } },
    { id: 'm2', name: 'Beta Song', singer: 's', meta: { albumName: '' } },
  ]
  const mod = loadTs('src/screens/Home/Views/Mylist/MusicList/ListMusicSearch.tsx', {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@/components/SearchTipList': esmDefault('SearchTipList'),
    '@/utils': { debounce: fn => (...args) => fn(...args) },
    './listAction': { searchListMusic: (list, text) => list.filter(item => item.name.toLowerCase().includes(text.toLowerCase())) },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/row': { Row: 'Row' },
    '@/components/ui/text': { Text: 'Text' },
    'react-native': { View: 'View' },
    '@/utils/pixelRatio': { scaleSizeH: n => n },
    '@/core/list': { getListMusics: async() => music },
    '@/store/list/state': esmDefault(state),
  }, {
    state_event: { on: (name, fn) => { listeners.state[name] = fn }, off: () => {} },
    app_event: { on: (name, fn) => { listeners.app[name] = fn }, off: () => {} },
    requestAnimationFrame: fn => fn(),
    setTimeout,
    clearTimeout,
  })
  const ref = { current: null }
  mod.default({ onScrollToInfo() {} }, ref)
  listeners.state.mylistToggled('userlist_1')
  return { ref, listeners, setListCalls, getTipProps: () => tipProps }
}

test('SD2-19: 列表内搜索点背景关闭后，在途防抖结果不会重新弹出', async() => {
  const { ref, setListCalls, getTipProps } = mountListMusicSearch()
  ref.current.search('alpha', 500)
  await flush(20)
  assert.deepEqual(Array.from(setListCalls.at(-1)), ['m1'])

  getTipProps().onPressBg()
  assert.deepEqual(Array.from(setListCalls.at(-1)), [])

  ref.current.search('beta', 500)
  await flush(20)
  assert.deepEqual(Array.from(setListCalls.at(-1)), ['m2'], '继续输入应能重新展示结果')
})

test('SD2-21: 列表更新触发的重搜在关键词清空后不得复现旧结果', async() => {
  const { ref, listeners, setListCalls } = mountListMusicSearch()
  ref.current.search('alpha', 500)
  await flush(20)
  // 列表更新（在途）→ 立即清空关键词
  listeners.app.myListMusicUpdate(['userlist_1'])
  ref.current.search('', 500)
  const countAfterClear = setListCalls.length
  await flush(20)
  assert.equal(setListCalls.length, countAfterClear, '清空关键词后旧防抖结果不得复现')
  assert.deepEqual(Array.from(setListCalls.at(-1)), [])
})

// ---------------------------------------------------------------------------
// SD2-03: duplicate grouping includes singer
// ---------------------------------------------------------------------------

test('SD2-03: 重复歌曲分组包含歌手，同名不同歌手不再被当作重复项', async() => {
  const utils = loadTs('src/screens/Home/Views/Mylist/MyList/utils.ts', {
    '@/utils': { arrShuffle: list => list },
  })
  const list = [
    { id: 'kw_hello_adele', name: 'Hello', singer: 'Adele', source: 'kw', meta: {} },
    { id: 'kw_hello_lionel', name: 'Hello', singer: 'Lionel Richie', source: 'kw', meta: {} },
    { id: 'kw_hello_adele_2', name: 'Hello', singer: 'Adele', source: 'tx', meta: {} },
    { id: 'kw_other', name: 'Other', singer: 'X', source: 'kw', meta: {} },
  ]
  const result = await utils.filterDuplicateMusic(list, true)
  assert.deepEqual(Array.from(result, item => item.id), ['kw_hello_adele', 'kw_hello_adele_2'], '只有同名同歌手才成组')
})

// ---------------------------------------------------------------------------
// SD2-20 / SD2-25: mylist metadata edit & sync validation
// ---------------------------------------------------------------------------

test('SD2-20: 编辑本地歌曲元数据会更新所有包含该歌曲的列表', async() => {
  const updates = []
  const listState = {
    tempList: { id: 'temp' },
    allList: [{ id: 'default' }, { id: 'love' }, { id: 'userlist_1' }, { id: 'userlist_2' }],
    activeListId: 'default',
  }
  const mod = loadTs('src/screens/Home/Views/Mylist/MusicList/listAction.ts', {
    '@/core/list': {
      addListMusics: async() => {}, removeListMusics: async() => {}, updateListMusicPosition: async() => {},
      updateListMusics: async infos => { updates.push(infos) },
    },
    '@/core/player/player': { playList: async() => {}, playListById: async() => {}, playNext: async() => {} },
    '@/core/player/tempPlayList': { addTempPlayList() {} },
    '@/store/setting/state': esmDefault({ setting: { 'list.addMusicLocationType': 'top' } }),
    '@/utils': { similar: () => 0, sortInsert: () => {}, toOldMusicInfo: info => info },
    '@/utils/tools': { confirmDialog: async() => true, openUrl: () => {}, shareMusic: () => {}, toast() {} },
    '@/core/dislikeList': { addDislikeInfo: async() => {}, hasDislike: () => false },
    '@/store/player/state': esmDefault({ playMusicInfo: {} }),
    '@/store/list/state': esmDefault(listState),
    '@/components/MetadataEditModal': { __esModule: true },
    '@/utils/musicSdk': esmDefault({}),
    '@/utils/listManage': { getListMusicSync: () => [] },
    '@/utils/data': { clearMusicUrlByMusic: async() => {} },
  }, { i18n: { t: key => key }, console: { error() {}, warn() {}, log() {} } })
  const musicInfo = { id: 'local:/a.mp3', name: 'old', singer: 's', source: 'local', interval: null, meta: { albumName: '', filePath: 'local:/a.mp3' } }
  mod.handleUpdateMusicInfo('default', musicInfo, { name: 'new', singer: 's2', albumName: 'al' })
  await flush(5)
  assert.equal(updates.length, 1)
  const ids = updates[0].map(item => item.id)
  for (const id of ['default', 'temp', 'love', 'userlist_1', 'userlist_2']) assert.ok(ids.includes(id), `应更新列表 ${id}`)
  assert.equal(updates[0][0].musicInfo.name, 'new')
})

test('SD2-25: 缺少 sourceListId 的列表不提示同步成功', async() => {
  const toasts = []
  let syncCalls = 0
  const mod = loadTs('src/screens/Home/Views/Mylist/MyList/listAction.ts', {
    '@/core/list': {
      addListMusics: async() => {}, clearListMusics: async() => {}, getListMusics: async() => [], removeListMusics: async() => {},
      removeUserList: async() => {}, setFetchingListStatus() {}, setTrialListIsPlaylistClone() {}, updateListMusics: async() => {},
    },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default' } },
    '@/utils/tools': { confirmDialog: async() => true, handleReadFile: async() => ({}), handleSaveFile: async() => {}, showImportTip() {}, toast: (...args) => toasts.push(args) },
    '@/core/syncSourceList': esmDefault(async() => { syncCalls++ }),
    '@/utils/log': { log: { error() {}, warn() {} } },
    '@/utils': { filterFileName: name => name, filterMusicList: list => list, fixNewMusicInfoQuality: info => info, formatPlayTime2: () => '', toNewMusicInfo: info => info },
    '@/screens/Home/Views/Setting/settings/Backup/actions': { handleImportListPart: async() => {} },
    '@/utils/localMediaMetadata': { readMetadata: async() => null, scanAudioFiles: async() => [] },
    '@/store/setting/state': esmDefault({ setting: {} }),
    'react-native-background-timer': esmDefault({ setTimeout: () => 0 }),
    '@/utils/fs': {},
  }, { i18n: { t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key } })
  mod.handleSync({ id: 'userlist_1', name: '测试', source: 'kw' })
  await flush(5)
  assert.equal(syncCalls, 0)
  assert.equal(toasts.length, 1)
  assert.match(String(toasts[0][0]), /^list_update_error:/)
})

// ---------------------------------------------------------------------------
// SD2-04 / SD2-05 / SD2-17: songlist detail & leaderboard refresh failure
// ---------------------------------------------------------------------------

function mountSonglistDetail() {
  const state = {
    listDetailInfo: { id: '', source: 'kw', list: [], info: {}, maxPage: 1, page: 1, total: 0, limit: 30 },
  }
  const clearListDetail = () => {
    state.listDetailInfo.list = []
    state.listDetailInfo.id = ''
    state.listDetailInfo.source = 'kw'
    state.listDetailInfo.info = {}
    state.listDetailInfo.maxPage = 1
    state.listDetailInfo.page = 1
  }
  const setListDetailInfo = (source, id) => {
    clearListDetail()
    state.listDetailInfo.source = source
    state.listDetailInfo.id = id
  }
  const setListDetail = (result, id, page) => {
    const detail = state.listDetailInfo
    detail.list = page === 1 ? [...result.list] : [...detail.list, ...result.list]
    detail.id = id
    detail.source = result.source
    detail.page = page
    detail.maxPage = result.maxPage ?? 1
    detail.info = { ...result.info }
    return detail
  }
  const pending = []
  const getListDetail = (...args) => new Promise((resolve, reject) => { pending.push({ args, resolve, reject }) })
  const headerCalls = []
  const jsx = (type, props) => {
    if (type === 'Header') props.ref.current = { setInfo: info => headerCalls.push(info) }
    if (type === 'OnlineList') {
      if (props.ref) props.ref.current = {
        list: [], status: 'idle',
        setList(list, append = false) { this.list = append ? [...this.list, ...list] : [...list] },
        setStatus(status) { this.status = status },
      }
    }
    return { type, props }
  }
  const info = { id: 'list1', source: 'kw', name: 'List', author: '', desc: '', img: '', play_count: '' }
  let onlineProps = null
  const mod = loadTs('src/screens/SonglistDetail/MusicList.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      forwardRef: render => (props, ref) => render(props, ref),
      useImperativeHandle(ref, create) { ref.current = create() },
      useRef: value => ({ current: value }),
      useMemo: factory => factory(),
      useEffect() {},
    },
    '@/components/OnlineList': { __esModule: true, default: 'OnlineList' },
    '@/core/songlist': { clearListDetail, getListDetail, setListDetail, setListDetailInfo },
    '@/store/songlist/state': esmDefault(state),
    './Header': esmDefault('Header'),
    './state': { useListInfo: () => info },
  }, { requestAnimationFrame: fn => fn() })
  const ref = { current: null }
  // capture OnlineList props through the element tree (single render, same refs/closures)
  const tree = mod.default({ componentId: 'songlist' }, ref)
  onlineProps = tree.props
  return { state, pending, ref, onlineProps, headerCalls }
}

test('SD2-04/SD2-17: 歌单详情刷新失败保留 id/source 且重试走刷新；刷新成功更新头部', async() => {
  const env = mountSonglistDetail()
  const p = env.ref.current.loadList('kw', 'list1')
  env.pending[0].resolve({ list: [{ id: 's1' }], source: 'kw', maxPage: 2, total: 60, limit: 30, info: { name: 'Old', desc: '', play_count: '' } })
  await p
  await flush(10)
  assert.equal(env.state.listDetailInfo.id, 'list1')

  // 刷新失败
  env.onlineProps.onRefresh()
  env.pending[1].reject(new Error('network'))
  await flush(10)
  assert.equal(env.state.listDetailInfo.id, 'list1', '刷新失败不得清空 id')
  assert.equal(env.state.listDetailInfo.source, 'kw')

  // 再次刷新（错误重试路径）：必须仍带正确 id
  env.onlineProps.onRefresh()
  assert.equal(env.pending[2].args[0], 'list1')
  assert.equal(env.pending[2].args[1], 'kw')
  env.pending[2].resolve({ list: [{ id: 's2' }], source: 'kw', maxPage: 1, total: 1, limit: 30, info: { name: 'New', desc: 'd', play_count: '9' } })
  await flush(10)
  assert.equal(env.headerCalls.at(-1).name, 'New', '刷新成功应更新头部名称')
})

function mountLeaderboardMusicList() {
  const state = { listDetailInfo: { list: [], total: 0, maxPage: 1, page: 1, source: null, limit: 30, key: null, id: '' } }
  const clearListDetail = () => {
    state.listDetailInfo.list = []
    state.listDetailInfo.id = ''
    state.listDetailInfo.source = null
    state.listDetailInfo.total = 0
    state.listDetailInfo.limit = 30
    state.listDetailInfo.page = 1
    state.listDetailInfo.maxPage = 1
  }
  const setListDetailInfo = (source, id) => {
    state.listDetailInfo.source = source
    state.listDetailInfo.id = id
  }
  const setListDetail = (result, id, page) => {
    const info = state.listDetailInfo
    info.list = page === 1 ? [...result.list] : [...info.list, ...result.list]
    info.id = id
    info.source = result.source
    info.page = page
    info.limit = result.limit || info.limit
    info.total = result.total
    info.maxPage = result.maxPage || 1
    return info
  }
  const pending = []
  const getListDetail = (...args) => new Promise((resolve, reject) => { pending.push({ args, resolve, reject }) })
  const jsx = (type, props) => {
    if (type === 'OnlineList') {
      if (props.ref) props.ref.current = {
        list: [], status: 'idle',
        setList(list, append = false) { this.list = append ? [...this.list, ...list] : [...list] },
        setStatus(status) { this.status = status },
      }
    }
    return { type, props }
  }
  const mod = loadTs('src/screens/Home/Views/Leaderboard/MusicList.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      forwardRef: render => (props, ref) => render(props, ref),
      useImperativeHandle(ref, create) { ref.current = create() },
      useRef: value => ({ current: value }),
      useEffect() {},
    },
    '@/components/OnlineList': { __esModule: true, default: 'OnlineList' },
    '@/core/leaderboard': { clearListDetail, getListDetail, setListDetail, setListDetailInfo },
    '@/store/leaderboard/state': esmDefault(state),
    './listAction': { handlePlay: async() => {} },
  }, { requestAnimationFrame: fn => fn() })
  const ref = { current: null }
  const tree = mod.default({}, ref)
  return { state, pending, ref, onlineProps: tree.props }
}

test('SD2-05/SD2-08: 榜单刷新失败保留 id；缓存命中恢复分页状态', async() => {
  const env = mountLeaderboardMusicList()
  const p = env.ref.current.loadList('kw', 'kw__a')
  env.pending[0].resolve({ list: [{ id: 'a1' }], source: 'kw', maxPage: 2, total: 60, limit: 30 })
  await p
  await flush(10)

  env.onlineProps.onRefresh()
  env.pending[1].reject(new Error('network'))
  await flush(10)
  assert.equal(env.state.listDetailInfo.id, 'kw__a', '刷新失败不得清空 id')
  env.onlineProps.onRefresh()
  assert.equal(env.pending[2].args[0], 'kw__a')

  // 缓存命中（同一榜单重新 loadList）时恢复 idle，不能沿用 loading
  const fake = env.onlineProps.ref.current
  fake.setStatus('loading')
  const p2 = env.ref.current.loadList('kw', 'kw__a')
  await p2
  await flush(10)
  assert.equal(fake.status, 'idle')
  assert.deepEqual(fake.list.map(item => item.id), ['a1'])
})

// ---------------------------------------------------------------------------
// Download env
// ---------------------------------------------------------------------------

function createDownloadEnv(config = {}) {
  const savePath = config.savePath ?? 'local:/Music'
  const setting = {
    'download.enable': true,
    'download.savePath': savePath,
    'download.isUseOtherSource': false,
    'download.skipExistFile': config.skipExistFile ?? true,
    'download.isEmbedPic': false,
    'download.isEmbedLyric': config.isEmbedLyric ?? false,
    'download.isEmbedLyricT': false,
    'download.isEmbedLyricR': false,
    'download.isDownloadLrc': config.isDownloadLrc ?? false,
    'download.isDownloadTLrc': false,
    'download.isDownloadRLrc': false,
    'download.lrcFormat': config.lrcFormat ?? 'utf8',
    'download.fileName': '歌名 - 歌手',
    'download.isSavePathGroupByListName': false,
    'download.maxDownloadNum': config.maxDownloadNum ?? 3,
    'list.addMusicLocationType': 'top',
    'player.playQuality': '128k',
  }
  const downloadState = { downloadList: [], isInitedList: true }
  const files = new Map()
  const writes = []
  const downloads = []
  const copies = []
  let nextJobId = 1
  const dirOf = filePath => filePath.substring(0, filePath.lastIndexOf('/'))
  const baseName = filePath => filePath.substring(filePath.lastIndexOf('/') + 1)
  const dirEntries = dir => { if (!files.has(dir)) files.set(dir, []); return files.get(dir) }
  const downloadFile = (url, path, options) => {
    const d = deferred()
    const call = { jobId: nextJobId++, url, path, options, resolve: d.resolve, reject: d.reject }
    downloads.push(call)
    if (config.onDownload) config.onDownload(call)
    return { jobId: call.jobId, promise: d.promise }
  }
  const fs = {
    temporaryDirectoryPath: 'tmp:',
    privateStorageDirectoryPath: 'private:/',
    downloadFile,
    stopDownload() {},
    copyFile: async(from, to) => {
      const call = { from, to, index: copies.length }
      copies.push(call)
      if (config.onCopy) await config.onCopy(call)
      const entry = { name: baseName(to), path: to, isFile: true }
      const list = dirEntries(dirOf(to))
      const old = list.findIndex(file => file.name === entry.name)
      if (old >= 0) list.splice(old, 1)
      list.push(entry)
    },
    mkdir: async path => ({ path }),
    selectManagedFolder: async() => ({ isDirectory: true, path: savePath }),
    stat: async() => ({ isDirectory: true, canRead: true }),
    unlink: async path => {
      for (const list of files.values()) {
        const index = list.findIndex(file => file.path === path)
        if (index >= 0) list.splice(index, 1)
      }
    },
    writeFile: async(path, data, encoding) => { writes.push({ path, data, encoding }) },
  }
  const fsForUtils = {
    extname: name => name.lastIndexOf('.') > 0 ? name.substring(name.lastIndexOf('.') + 1).toLowerCase() : '',
    mkdir: fs.mkdir,
    readDir: async dir => [...(files.get(dir) ?? [])],
    unlink: fs.unlink,
    writeFile: fs.writeFile,
  }
  const lx = { qualityList: { kw: ['128k', '320k', 'flac', 'flac24bit'] } }
  const i18n = { t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key }
  const downloadUtils = loadTs('src/core/download/utils.ts', {
    'iconv-lite': { encode: (s, enc) => Buffer.from(`[${enc}]${s}`) },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' } },
    '@/store/list/state': esmDefault({ userList: [] }),
    '@/store/setting/state': esmDefault({ setting }),
    '@/utils/common': { filterFileName: name => name.replace(/[\\/:*?"<>|]/g, '') },
    '@/utils/fs': fsForUtils,
    '@/utils/lrcTools': { buildLyrics: data => data?.lyric ?? '' },
    '@/utils/tools': { formatMusicName: (format, name, singer) => format.replace('歌手', singer).replace('歌名', name) },
  }, { lx, i18n })
  const downloadActions = {
    emitUpdate() {},
    addTasks(tasks) { downloadState.downloadList.push(...tasks) },
    removeTasks(ids) {
      const idSet = new Set(ids)
      downloadState.downloadList = downloadState.downloadList.filter(task => !idSet.has(task.id))
    },
    updateTask() {},
  }
  const online = {
    getMusicUrl: async opts => config.getMusicUrl ? config.getMusicUrl(opts) : 'http://cdn.example/song.mp3',
    getLyricInfo: async() => config.lyricInfo ?? null,
    getPicUrl: async() => null,
  }
  const mediaMock = {
    writeMediaTags: async() => config.writeMediaTagsImpl ? config.writeMediaTagsImpl() : true,
    writeMetadata: async() => {}, writePic: async() => {}, writeLyric: async() => {},
  }
  const index = loadTs('src/core/download/index.ts', {
    '@/core/music/online': online,
    'react-native': { Platform: { OS: config.platform ?? 'android' } },
    '@/core/music/utils': { getPlayQuality: () => '128k' },
    '@/core/common': { updateSetting() {} },
    '@/store/download/action': downloadActions,
    '@/store/download/state': esmDefault(downloadState),
    '@/store/setting/state': esmDefault({ setting }),
    '@/utils/data': { getDownloadList: async() => [], getSelectedManagedFolder: async() => null, setSelectedManagedFolder: async() => {} },
    '@/utils/fs': fs,
    '@/utils/common': { sizeFormate: bytes => `${bytes}B`, throttle: fn => fn },
    '@/utils/localMediaMetadata': mediaMock,
    '@/utils/musicSdk/bili/headers': { BILI_REQUEST_HEADERS: {} },
    '@/utils/lrcTools': { buildLyrics: () => '[00:00.00]hello' },
    '@/utils/tools': { toast() {} },
    '@/utils/log': { log: { warn() {}, error() {}, info() {} } },
    './utils': downloadUtils,
  }, { i18n, lx, console: { log() {}, warn() {}, error() {} } })
  return {
    index, setting, downloadState, downloads, writes, copies, files,
    dirFiles: dir => [...(files.get(dir) ?? [])],
    putFile(dir, name) { dirEntries(dir).push({ name, path: `${dir}/${name}`, isFile: true }) },
    makeTask(musicInfo, quality = '128k') {
      return index.createDownloadInfo({
        id: 'kw_m1', name: '歌名', singer: '歌手', source: 'kw', interval: '03:00',
        meta: { songId: 'm1', albumName: '', picUrl: '', _qualitys: { '128k': { size: '1MB' }, '320k': { size: '2MB' }, 'flac': { size: '3MB' }, 'flac24bit': { size: '4MB' } }, qualitys: [] },
        ...musicInfo,
      }, quality)
    },
  }
}

test('SD2-02: 复制阶段暂停后恢复：旧 job 收尾不删新成品，任务最终 completed 且文件存在', async() => {
  const gate = deferred()
  const env = createDownloadEnv({ onCopy: async call => { if (call.index === 0) await gate.promise } })
  const task = env.makeTask({})
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  await waitFor(() => env.downloads.length === 1, { label: 'first download' })
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => env.copies.length === 1, { label: 'old copy started' })

  env.index.pauseDownloadTasks([task])
  assert.equal(task.status, 'pause')
  // 立即恢复：旧 job 正在复制，恢复应先等待旧 job 收尾
  env.index.startDownloadTasks([task])
  await sleep(30)
  assert.equal(task.status, 'waiting', '复制阶段暂停后恢复应先排队等旧 job 结束')
  assert.equal(env.downloads.length, 1, '旧 job 结束前不得启动新下载')

  gate.resolve()
  await waitFor(() => env.downloads.length === 2, { label: 'resumed download started' })
  env.downloads[1].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => task.status === 'completed', { label: 'resumed task completed' })
  await sleep(20)
  assert.deepEqual(env.dirFiles('local:/Music').map(file => file.name), ['歌名 - 歌手.mp3'])
})

test('SD2-11: 覆盖模式下复制失败恢复原有成品', async() => {
  const env = createDownloadEnv({
    skipExistFile: false,
    onCopy: async call => { if (call.index === 1) throw new Error('copy failed') },
  })
  env.putFile('local:/Music', '歌名 - 歌手.mp3')
  const task = env.makeTask({})
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  await waitFor(() => env.downloads.length === 1, { label: 'download' })
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => task.status === 'error', { label: 'task error' })
  assert.deepEqual(env.dirFiles('local:/Music').map(file => file.name), ['歌名 - 歌手.mp3'], '旧成品必须恢复')
})

test('SD2-12: 重试刷新 URL 改变扩展名后重新去重，不再与已有任务撞名', async() => {
  const env = createDownloadEnv({
    getMusicUrl: opts => {
      if (opts.quality === 'flac' && !opts.isRefresh) return 'http://cdn.example/a.mp3'
      if (opts.quality === 'flac24bit' && !opts.isRefresh) return 'http://cdn.example/b.flac'
      if (opts.quality === 'flac24bit' && opts.isRefresh) return 'http://cdn.example/b.mp3'
      return 'http://cdn.example/x.mp3'
    },
    onDownload: call => { if (call.url.includes('b.flac')) call.reject(new Error('network down')) },
  })
  const a = env.makeTask({ id: 'kw_a' }, 'flac')
  const b = env.makeTask({ id: 'kw_b' }, 'flac24bit')
  env.downloadState.downloadList.push(a)
  env.index.startDownloadTasks([a])
  await waitFor(() => env.downloads.length === 1, { label: 'A download' })
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => a.status === 'completed', { label: 'A completed' })

  env.downloadState.downloadList.push(b)
  env.index.startDownloadTasks([b])
  await waitFor(() => env.downloads.length >= 3, { label: 'B retry download' })
  assert.notEqual(b.metadata.filePath, a.metadata.filePath, '重试改名后不得与 A 目标相同')
  env.downloads[env.downloads.length - 1].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => b.status === 'completed', { label: 'B completed' })
  assert.equal(env.dirFiles('local:/Music').length, 2)
})

test('SD2-14: 不支持嵌入歌词时 GBK 侧车不被 UTF-8 覆盖', async() => {
  const env = createDownloadEnv({
    platform: 'android', isEmbedLyric: true, isDownloadLrc: true, lrcFormat: 'gbk',
    lyricInfo: { lyric: 'hello' }, getMusicUrl: () => 'http://cdn.example/song.aac',
    writeMediaTagsImpl: () => undefined,
  })
  const task = env.makeTask({})
  env.downloadState.downloadList.push(task)
  env.index.startDownloadTasks([task])
  await waitFor(() => env.downloads.length === 1, { label: 'download' })
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await waitFor(() => task.status === 'completed', { label: 'completed' })
  const lrcWrites = env.writes.filter(write => write.path.endsWith('.lrc'))
  assert.equal(lrcWrites.length, 1, '只写一次侧车')
  assert.equal(lrcWrites[0].encoding, 'base64', 'GBK 侧车不得被 UTF-8 写入覆盖')
})

test('SD2-15: buildSavePath 不缓存 mkdir 失败的回退路径', async() => {
  let fail = true
  const mkdirCalls = []
  const utils = loadTs('src/core/download/utils.ts', {
    'iconv-lite': { encode: () => Buffer.from('') },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' } },
    '@/store/list/state': esmDefault({ userList: [{ id: 'userlist_1', name: '我的歌单' }] }),
    '@/store/setting/state': esmDefault({ setting: { 'download.isSavePathGroupByListName': true, 'download.fileName': '歌名 - 歌手' } }),
    '@/utils/common': { filterFileName: n => n },
    '@/utils/fs': {
      extname: () => '',
      mkdir: async path => { mkdirCalls.push(path); if (fail) throw new Error('mkdir failed'); return { path: 'content://real/' + path.split('/').pop() } },
      readDir: async() => [], unlink: async() => {}, writeFile: async() => {},
    },
    '@/utils/lrcTools': { buildLyrics: () => '' },
    '@/utils/tools': { formatMusicName: (f, n, s) => `${n} - ${s}` },
  }, { i18n: { t: k => k } })
  const task = { metadata: { listId: 'userlist_1' } }
  const p1 = await utils.buildSavePath(task, 'tree://root')
  fail = false
  const p2 = await utils.buildSavePath(task, 'tree://root')
  assert.equal(mkdirCalls.length, 2, '失败后应重新尝试 mkdir')
  assert.notEqual(p1, p2)
  assert.match(p2, /^content:\/\/real\//)
})

test('SD2-16: 暂停运行中的任务立即释放并发槽位，等待任务可启动', async() => {
  const lyricGate = deferred()
  const env = createDownloadEnv({ maxDownloadNum: 1, isEmbedLyric: true, lyricInfo: lyricGate.promise })
  const a = env.makeTask({ id: 'kw_a' })
  const b = env.makeTask({ id: 'kw_b', name: '另一首' })
  env.downloadState.downloadList.push(a, b)
  env.index.startDownloadTasks([a, b])
  await waitFor(() => env.downloads.length === 1, { label: 'A download' })
  env.downloads[0].resolve({ statusCode: 200, bytesWritten: 2048 })
  await sleep(20)
  assert.equal(b.status, 'waiting')

  env.index.pauseDownloadTasks([a])
  await sleep(30)
  assert.equal(b.status, 'run', '暂停 A 后 B 应立即获得槽位')
  assert.equal(env.downloads.length, 2)
  lyricGate.resolve({ lyric: 'hello' })
})

test('SD2-29: 全量读取期间缓存被刷新会失败而不是混用旧页', async() => {
  let page1Calls = 0
  let page2Gate = null
  const sdk = {
    mg: {
      songList: {
        getListDetail: async(id, page) => {
          if (page === 1) {
            page1Calls++
            return { id, source: 'mg', page: 1, total: 90, limit: 30, list: Array.from({ length: 30 }, (_, i) => ({ id: `p1-${page1Calls}-${i}` })), info: {} }
          }
          if (page === 2) {
            if (!page2Gate) page2Gate = deferred()
            await page2Gate.promise
            return { id, source: 'mg', page: 2, total: 90, limit: 30, list: [{ id: 'p2' }], info: {} }
          }
          return { id, source: 'mg', page, total: 90, limit: 30, list: [{ id: `p${page}` }], info: {} }
        },
      },
    },
  }
  const state = { sortList: {}, tags: {}, listInfo: {}, listDetailInfo: {} }
  const noop = () => {}
  const action = { setTags: noop, setListInfo: noop, setList: noop, clearList: noop, setListDetailInfo: noop, setListDetail: noop, clearListDetail: noop }
  const core = loadTs('src/core/songlist.ts', {
    '@/store/songlist/state': esmDefault(state),
    '@/store/songlist/action': esmDefault(action),
    '@/utils': { deduplicationList: list => list, toNewMusicInfo: item => item },
    '@/utils/musicSdk': esmDefault(sdk),
  })
  // 预缓存第 1 页
  await core.getListDetail('list1', 'mg', 1)
  const all = core.getListDetailAll('mg', 'list1')
  // 在 loadData(2) 之前触发刷新，替换整个 Map
  const refresh = core.getListDetail('list1', 'mg', 1, true)
  const timer = setTimeout(() => page2Gate?.resolve(), 30)
  await assert.rejects(all, /songlist cache refreshed/)
  clearTimeout(timer)
  await refresh.catch(() => {})
  page2Gate?.resolve()
})

// ---------------------------------------------------------------------------
// UI2-02 / UI2-36: FlatList numColumns key & MusicToggleModal 同曲禁用
// ---------------------------------------------------------------------------

test('UI2-02: 动态列数的 FlatList 带随列数变化的 key，避免 RN invariant 崩溃', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const root = path.resolve(__dirname, '..')
  for (const file of ['src/components/OnlineList/List.tsx', 'src/screens/Home/Views/Mylist/MusicList/List.tsx']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    assert.match(source, /key=\{`grid-\$\{rowInfo\.rowNum \?\? 1\}`\}/, `${file} 需要随列数变化的 key`)
  }
})

test('UI2-36: 换源弹窗在横竖屏都不允许确认同一首歌', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const source = fs.readFileSync(path.join(path.resolve(__dirname, '..'), 'src/screens/Home/Views/Mylist/MusicList/MusicToggleModal.tsx'), 'utf8')
  assert.match(source, /disabled=\{!toggleSource \|\| toggleSource\.id == info\.id\}/)
  assert.doesNotMatch(source, /!isHorizontalMode && toggleSource\.id == info\.id/)
})
