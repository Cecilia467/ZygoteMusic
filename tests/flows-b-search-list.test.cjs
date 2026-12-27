/**
 * F-20 旧版设置迁移歌词字号键名
 * F-26 extname 小写化
 * F-22/F-23/F-25 搜索历史：清空后不复活、不依赖“显示历史”开关记录、越界 index 保护
 * F-29 “全部”搜索合并全部页后全局排序
 * F-21 我的列表导入单列表备份 playListPart_v2 归一化
 * F-30 saveListMusics([])/removeListMusics([]) 空数组保护
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const realCommon = (() => {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(ROOT, 'src/utils/common.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(compiled, { module, exports: module.exports, require() { throw new Error('unexpected import') }, console, setTimeout, clearTimeout }, { filename: 'src/utils/common.ts' })
  return module.exports
})()

function loadTs(file, mocks = {}, globals = {}) {
  const filename = path.join(ROOT, file)
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    require(name) {
      if (name in mocks) return mocks[name]
      throw new Error(`unexpected import: ${name} (from ${file})`)
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Buffer,
    ...globals,
  }, { filename })
  return module.exports
}

const tick = async() => {
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
}

// ---------- F-20 ----------
test('F-20: legacy setting migration writes lyric font size to vertical/horizontal keys', () => {
  const migrateSetting = loadTs('src/config/migrateSetting.ts', {
    '@/utils': { compareVer: (a, b) => a < b ? -1 : a == b ? 0 : 1 },
  }).default
  const migrated = migrateSetting({
    version: '1.5.0',
    player: {
      portrait: { style: { lrcFontSize: 180 } },
      landscape: { style: { lrcFontSize: 200 } },
    },
  })
  assert.equal(migrated['playDetail.vertical.style.lrcFontSize'], 180, '竖屏旧字号应迁移到 vertical')
  assert.equal(migrated['playDetail.horizontal.style.lrcFontSize'], 200, '横屏旧字号应迁移到 horizontal')
  assert.equal(migrated['playDetail.portrait.style.lrcFontSize'], undefined, '不应再写入不存在的 portrait 键')
  assert.equal(migrated['playDetail.landscape.style.lrcFontSize'], undefined, '不应再写入不存在的 landscape 键')

  const current = migrateSetting({ version: '2.1.0', player: { portrait: { style: { lrcFontSize: 180 } } } })
  assert.equal(current['playDetail.vertical.style.lrcFontSize'], undefined, '新版本设置不应被旧迁移覆盖')
})

// ---------- F-26 ----------
test('F-26: extname lowercases uppercase extensions', () => {
  const fsUtils = loadTs('src/utils/fs.ts', {
    'react-native-fs': { __esModule: true, default: {} },
    'react-native-file-system': { Dirs: { CacheDir: '', DocumentDir: '' }, FileSystem: {}, AndroidScoped: {} },
  })
  assert.equal(fsUtils.extname('SONG.MP3'), 'mp3')
  assert.equal(fsUtils.extname('SCRIPT.JS'), 'js')
  assert.equal(fsUtils.extname('LIST.LXMC'), 'lxmc')
  assert.equal(fsUtils.extname('DATA.JSON'), 'json')
  assert.equal(fsUtils.extname('normal.flac'), 'flac')
  assert.equal(fsUtils.extname('noext'), '')
  assert.equal(fsUtils.extname('.hidden'), '')
  assert.equal(fsUtils.extname('a.b.Mp3'), 'mp3')
})

// ---------- F-22/F-23/F-25 core ----------
function createSearchCore(initialDisk = []) {
  const state = { searchType: 'music', searchText: '', tipListInfo: { text: '', source: 'kw', list: [] }, historyList: [] }
  let diskHistory = [...initialDisk]
  const saved = []
  let storeCalls = 0
  const action = loadTs('src/store/search/action.ts', {
    './state': { __esModule: true, default: state },
  }).default
  const core = loadTs('src/core/search/search.ts', {
    '@/store/search/state': { __esModule: true, default: state },
    '@/store/search/action': { __esModule: true, default: action },
    '@/store/setting/state': { __esModule: true, default: { setting: { 'search.isShowHistorySearch': false } } },
    '@/utils/data': {
      getSearchHistory: async() => { storeCalls++; return [...diskHistory] },
      // 模拟 data.ts 的 1s 节流：调用时尚未写入磁盘
      saveSearchHistory: async(list) => { saved.push([...list]) },
    },
  })
  return {
    core,
    state,
    action,
    saved,
    get storeCalls() { return storeCalls },
    flushDisk() { diskHistory = [...state.historyList] },
  }
}

test('F-23: history is recorded even when "show history search" is off (default)', async() => {
  const h = createSearchCore()
  await h.core.addHistoryWord('alpha')
  assert.deepEqual([...h.state.historyList], ['alpha'], '默认关闭“显示历史搜索”时也应记录搜索历史')
  assert.deepEqual(h.saved.at(-1), ['alpha'])
  await h.core.addHistoryWord('beta')
  assert.deepEqual([...h.state.historyList], ['beta', 'alpha'])
  await h.core.addHistoryWord('beta')
  assert.deepEqual([...h.state.historyList], ['beta', 'alpha'], '重复关键词应去重并置顶')
  await h.core.addHistoryWord('')
  assert.deepEqual([...h.state.historyList], ['beta', 'alpha'], '空关键词不记录')
})

test('F-22: clearing history within the throttle window does not resurrect old history', async() => {
  const h = createSearchCore(['old1', 'old2'])
  assert.deepEqual([...await h.core.getSearchHistory()], ['old1', 'old2'])
  assert.equal(h.storeCalls, 1)

  h.core.clearHistoryList()
  assert.deepEqual([...h.state.historyList], [])
  assert.deepEqual(h.saved.at(-1), [], '清空应立刻排队保存空列表')

  // 1 秒内重新进入搜索页：不得再次读取尚未被节流写入覆盖的磁盘旧值
  const again = await h.core.getSearchHistory()
  assert.deepEqual([...again], [], '清空后立即重新进入搜索页，旧历史不得复活')
  assert.equal(h.storeCalls, 1, '清空后内存已是有效状态，不应重新从存储加载')

  await h.core.addHistoryWord('fresh')
  assert.deepEqual([...h.state.historyList], ['fresh'])
  assert.equal(h.storeCalls, 1, '新增关键词不应基于旧磁盘列表')
})

test('F-22: deleting the last history item also keeps the empty state', async() => {
  const h = createSearchCore(['only'])
  await h.core.getSearchHistory()
  h.core.removeHistoryWord(0)
  assert.deepEqual([...h.state.historyList], [])
  assert.deepEqual([...await h.core.getSearchHistory()], [])
  assert.equal(h.storeCalls, 1)
})

test('F-25: removeHistoryWord ignores out-of-range indexes instead of deleting the last item', async() => {
  const h = createSearchCore(['a', 'b', 'c'])
  await h.core.getSearchHistory()
  h.core.removeHistoryWord(-1)
  assert.deepEqual(Array.from(h.state.historyList), ['a', 'b', 'c'], 'index=-1 不得误删最后一条')
  h.core.removeHistoryWord(99)
  assert.deepEqual(Array.from(h.state.historyList), ['a', 'b', 'c'])
  h.core.removeHistoryWord(1)
  assert.deepEqual(Array.from(h.state.historyList), ['a', 'c'])
  assert.deepEqual(h.saved.at(-1), ['a', 'c'])

  // store action 本身也要防 -1
  const before = Array.from(h.state.historyList)
  assert.deepEqual(Array.from(h.action.removeHistoryWord(-1)), before)
  assert.deepEqual(Array.from(h.state.historyList), before, 'store.removeHistoryWord(-1) 不得 splice(-1, 1)')
  assert.deepEqual(Array.from(h.action.removeHistoryWord(0)), ['c'])
})

// ---------- F-29 ----------
function createSearchMusicStore() {
  const state = {
    source: 'kw',
    searchText: '',
    sources: [],
    listInfos: { all: { page: 1, maxPage: 0, limit: 30, total: 0, list: [], key: null } },
    maxPages: {},
  }
  const dedup = list => {
    const ids = new Set()
    return list.filter(item => {
      if (ids.has(item.id)) return false
      ids.add(item.id)
      return true
    })
  }
  const action = loadTs('src/store/search/music/action.ts', {
    './state': { __esModule: true, default: state },
    '@/utils/common': realCommon,
    '@/utils': { deduplicationList: dedup, toNewMusicInfo: item => ({ ...item }) },
  }).default
  return { action, state }
}

test('F-29: all-source music search sorts the merged result set across pages', () => {
  const { action, state } = createSearchMusicStore()
  const song = (id, name) => ({ id, name, singer: '', source: 'kw', meta: {} })
  const page1 = {
    source: 'kw',
    allPage: 2,
    limit: 30,
    total: 60,
    list: [song('kw_1', 'zzzzzzzz'), song('kw_2', 'love story')],
  }
  const page2 = {
    source: 'kw',
    allPage: 2,
    limit: 30,
    total: 60,
    list: [song('kw_3', 'love'), song('kw_1', 'zzzzzzzz')],
  }
  action.setListInfo([page1], 1, 'love')
  const page1Ids = Array.from(state.listInfos.all.list, item => item.id)
  assert.deepEqual(page1Ids, ['kw_2', 'kw_1'], '第 1 页按相关度排序')

  action.setListInfo([page2], 2, 'love')
  const ids = Array.from(state.listInfos.all.list, item => item.id)
  assert.deepEqual(ids, ['kw_3', 'kw_2', 'kw_1'], '第 2 页加入后必须对完整结果重新排序：love 应排在最前，且不能重复')
  assert.equal(state.listInfos.all.page, 2)
})

test('F-29: all-source songlist search sorts the merged result set across pages', () => {
  const state = {
    source: 'kw',
    searchText: '',
    listInfos: { all: { page: 1, limit: 20, total: 0, list: [] } },
    maxPages: {},
  }
  const action = loadTs('src/store/search/songlist/action.ts', {
    './state': { __esModule: true, default: state },
    '@/utils/common': realCommon,
  }).default
  const item = (id, name) => ({ id, name, source: 'kw' })
  action.setListInfo([{ source: 'kw', limit: 20, total: 40, list: [item('sl_1', 'zzzzzzzz'), item('sl_2', 'love story')] }], 1, 'love')
  assert.deepEqual(Array.from(state.listInfos.all.list, i => i.id), ['sl_2', 'sl_1'])
  action.setListInfo([{ source: 'kw', limit: 20, total: 40, list: [item('sl_3', 'love')] }], 2, 'love')
  assert.deepEqual(Array.from(state.listInfos.all.list, i => i.id), ['sl_3', 'sl_2', 'sl_1'], '歌单“全部”搜索第 2 页起也必须全局重排')
  assert.equal(state.maxPages.kw, 2, 'maxPages 仍由 action 维护')
})

// ---------- F-21 ----------
test('F-21: importing a single-list backup from MyList normalizes like the Backup entry', async() => {
  const utils = loadTs('src/utils/index.ts', {
    './common': realCommon,
    he: require('he'),
    '@/utils/simplify-chinese-main': { tranditionalize: s => s },
  })
  const imported = []
  const configData = {
    type: 'playListPart_v2',
    data: {
      id: 'userlist_1',
      name: 'Imported',
      list: [
        { id: 'kw_1', name: 'Good Song', singer: null, source: 'kw', interval: '03:00', meta: { qualitys: [{ type: 'flac32bit' }], _qualitys: { flac32bit: { size: 100 } } } },
        { id: 'kw_2', name: '', singer: 'x', source: 'kw', interval: '03:00', meta: { qualitys: [], _qualitys: {} } },
        { id: 'kw_1', name: 'Good Song duplicate', singer: '', source: 'kw', interval: '03:00', meta: { qualitys: [], _qualitys: {} } },
        { id: 'kw_3', name: 'Second', singer: 's', source: 'kw', interval: '03:00', meta: { qualitys: [], _qualitys: {} } },
      ],
    },
  }
  const listAction = loadTs('src/screens/Home/Views/Mylist/MyList/listAction.ts', {
    '@/core/list': {
      addListMusics: async() => {}, clearListMusics: async() => {}, getListMusics: async() => [], removeListMusics: async() => {},
      removeUserList: async() => {}, setFetchingListStatus: () => {}, setTrialListIsPlaylistClone: () => {}, updateListMusics: async() => {},
    },
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default' } },
    '@/utils/tools': {
      confirmDialog: async() => true,
      handleReadFile: async() => configData,
      handleSaveFile: async() => {},
      showImportTip: () => {},
      toast: () => {},
    },
    '@/core/syncSourceList': { __esModule: true, default: async() => {} },
    '@/utils/log': { log: { error() {}, warn() {} } },
    '@/utils': utils,
    '@/screens/Home/Views/Setting/settings/Backup/actions': {
      handleImportListPart: async(listData, position) => { imported.push({ listData, position }) },
    },
    '@/utils/localMediaMetadata': { readMetadata: async() => ({}), scanAudioFiles: async() => [] },
    '@/store/setting/state': { __esModule: true, default: { setting: {} } },
    'react-native-background-timer': { __esModule: true, default: { setTimeout: () => 0 } },
  }, { global: { i18n: { t: key => key } } })
  listAction.handleImport('/tmp/lx_list_part.lxmc', 0)
  await tick()
  assert.equal(imported.length, 1, '应调用 handleImportListPart')
  const list = imported[0].listData.list
  assert.deepEqual(Array.from(list, item => item.id), ['kw_1', 'kw_3'], '空名与重复 id 应被过滤')
  assert.equal(list[0].meta._qualitys.flac24bit.size, 100, 'flac32bit 应迁移为 flac24bit')
  assert.equal(list[0].meta._qualitys.flac32bit, undefined)
  assert.equal(list[0].meta.qualitys[0].type, 'flac24bit')
  assert.equal(list[0].singer, '', '缺失的 singer 应补为空串')
  assert.equal(imported[0].position, 0)
})

// ---------- F-30 ----------
test('F-30: saveListMusics([]) / removeListMusics([]) are safe no-ops', async() => {
  const writes = []
  const removed = []
  const constant = loadTs('src/config/constant.ts')
  const data = loadTs('src/utils/data.ts', {
    '@/plugins/storage': {
      getData: async() => null,
      saveData: async(key, value) => { writes.push([key, value]) },
      getAllKeys: async() => [],
      removeDataMultiple: async(keys) => { removed.push(...keys) },
      saveDataMultiple: async(entries) => { writes.push(...entries) },
      removeData: async(key) => { removed.push(key) },
      getDataMultiple: async(keys) => keys.map(key => [key, null]),
    },
    '@/config/constant': constant,
    './common': realCommon,
  })
  await data.saveListMusics([])
  assert.deepEqual(writes, [], '空数组不应写入 list_undefined')
  await data.removeListMusics([])
  assert.deepEqual(removed, [], '空数组不应删除 list_undefined')

  await data.saveListMusics([{ id: 'abc', musics: [] }])
  assert.deepEqual(writes, [['@list__abc', []]])
  await data.removeListMusics(['abc'])
  assert.deepEqual(removed, ['@list__abc'])
})
