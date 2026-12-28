/**
 * Regression tests for the core-utils audit fixes (CU-01..CU-31 / SD-11).
 * Modules are transpiled in an isolated VM, with only the imports each test
 * needs mocked.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, deferred, flush } = require('./flows-a-helpers.cjs')

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const plain = value => JSON.parse(JSON.stringify(value))
const constant = loadTs('src/config/constant.ts')

// ---------------------------------------------------------------------------
// src/utils/common.ts
// ---------------------------------------------------------------------------

const common = loadTs('src/utils/common.ts')

test('CU-21: sizeFormate handles negative, fractional and very large sizes', () => {
  assert.equal(common.sizeFormate(-1), '0 B')
  assert.equal(common.sizeFormate(0.5), '0.50 B')
  assert.equal(common.sizeFormate(1024), '1.00 KiB')
  assert.equal(common.sizeFormate(Math.pow(1024, 5)), '1.00 PiB')
  assert.equal(common.sizeFormate(Math.pow(1024, 6)), '1.00 EiB')
})

test('CU-22: dateFormat expands every placeholder, not only the first one', () => {
  const date = new Date(2026, 0, 2, 3, 4, 5)
  assert.equal(common.dateFormat(date, 'YYYY-MM-DD'), '2026-01-02')
  assert.equal(common.dateFormat(date, 'Y-M-D h:m:s'), '2026-01-02 03:04:05')
  assert.equal(common.dateFormat(date, 'Y年 M月 D日 h时 m分 s秒'), '2026年 01月 02日 03时 04分 05秒')
})

test('CU-23: formatPlayTime/formatPlayTime2 reject NaN and negative durations', () => {
  assert.equal(common.formatPlayTime(NaN), '--/--')
  assert.equal(common.formatPlayTime(-5), '--/--')
  assert.equal(common.formatPlayTime2(NaN), '00:00')
  assert.equal(common.formatPlayTime2(-5), '00:00')
  assert.equal(common.formatPlayTime2(125), '02:05')
  assert.equal(common.formatPlayTime(125), '02:05')
})

// ---------------------------------------------------------------------------
// src/utils/index.ts
// ---------------------------------------------------------------------------

const utils = loadTs('src/utils/index.ts', {
  './common': common,
  he: { decode: value => value },
  '@/utils/simplify-chinese-main': {},
}, {
  i18n: { t: (key, values) => `${key}:${values && values.num}` },
})

test('CU-24: compareVer ignores build metadata and a leading v prefix', () => {
  assert.equal(utils.compareVer('1.0.0+build', '1.0.0'), 0)
  assert.equal(utils.compareVer('v2.0', '2.0'), 0)
  assert.equal(utils.compareVer('2.0.0', '2.0'), 0)
  assert.equal(utils.compareVer('1.0.0', '1.0.0-beta'), 1)
  assert.equal(utils.compareVer('1.0.0-alpha.2', '1.0.0-alpha.10'), -1)
})

test('CU-29: dateFormat2 never reports a negative number of seconds', () => {
  assert.equal(utils.dateFormat2(Date.now() + 5000), 'date_format_second:0')
})

test('CU-30: toNewMusicInfo keeps the file path as the id of local songs', () => {
  const info = utils.toNewMusicInfo({
    songmid: '/music/a.mp3',
    filePath: '/music/a.mp3',
    ext: 'mp3',
    name: 'Local Song',
    singer: 'A',
    source: 'local',
    interval: '03:00',
  })
  assert.equal(info.id, '/music/a.mp3')
  assert.equal(info.meta.filePath, '/music/a.mp3')
})

// ---------------------------------------------------------------------------
// src/utils/tools.ts
// ---------------------------------------------------------------------------

function createTools(systemLocale = 'zh_CN') {
  const state = { systemLocale, clipboard: null, toasts: [] }
  const fs = {
    temporaryDirectoryPath: '/cache',
    readFile: async() => '{"type":"playList_v2","data":[]}',
    unGzipFile: async() => { throw new Error('not in gzip format') },
    unlink: async() => {},
    writeFile: async() => {},
    gzipFile: async() => {},
  }
  const tools = loadTs('src/utils/tools.ts', {
    'react-native': {
      Platform: { OS: 'android', constants: { Release: '13' } },
      ToastAndroid: { SHORT: 0, LONG: 1, TOP: 0, CENTER: 1, BOTTOM: 2, showWithGravityAndOffset: message => state.toasts.push(message) },
      BackHandler: {},
      Linking: {},
      Dimensions: {},
      Appearance: {},
      AppState: { currentState: 'active' },
      StyleSheet: {},
    },
    '@react-native-clipboard/clipboard': { __esModule: true, default: { setString: value => { state.clipboard = value } } },
    '@/config/constant': { storageDataPrefix: {} },
    '@/utils/fs': fs,
    '@/utils/nativeModules/utils': {
      getSystemLocales: async() => state.systemLocale,
      isIgnoringBatteryOptimization: async() => true,
      isNotificationsEnabled: async() => true,
      requestNotificationPermission: async() => true,
      requestIgnoreBatteryOptimization: async() => true,
      shareText: async() => {},
    },
    '@/utils/musicSdk': { __esModule: true, default: { sources: [], xm: {} } },
    '@/plugins/storage': { getData: async() => null, saveData: async() => {} },
    'react-native-background-timer': { __esModule: true, default: {} },
    './pixelRatio': { scaleSizeH: value => value, scaleSizeW: value => value, setSpText: value => value },
    './index': { toOldMusicInfo: info => info },
    './alert': { showAlert: async() => undefined },
    'react-native-quick-md5': { stringMd5: value => value },
    '@/utils/windowSizeTools': { windowSizeTools: { getSize: () => ({ width: 360, height: 800 }) } },
    './layoutMode': { isHorizontalMode: () => false },
  }, {
    i18n: { t: (key, values) => `${key}:${values ? JSON.stringify(values) : ''}` },
  })
  return { tools, state }
}

test('CU-09: formatMusicName keeps $ patterns and placeholder-like values literal', () => {
  const { tools } = createTools()
  assert.equal(tools.formatMusicName('歌名 - 歌手', '晴天', '周杰伦'), '晴天 - 周杰伦')
  assert.equal(tools.formatMusicName('歌名 - 歌手', 'A$&B', 'C'), 'A$&B - C')
  assert.equal(tools.formatMusicName('歌名 - 歌手', "A$'B", 'C'), "A$'B - C")
  assert.equal(tools.formatMusicName('歌名 - 歌手', 'A$$B', 'C'), 'A$$B - C')
  assert.equal(tools.formatMusicName('歌手 - 歌名', 'A', '歌名B'), '歌名B - A')
})

test('CU-17: handleReadFile treats uppercase .JSON as plain JSON', async() => {
  const { tools } = createTools()
  assert.deepEqual(plain(await tools.handleReadFile('/cache/tempFile/backup.JSON')), { type: 'playList_v2', data: [] })
  assert.deepEqual(plain(await tools.handleReadFile('/cache/tempFile/backup.json')), { type: 'playList_v2', data: [] })
})

test('CU-25/CU-26: getDeviceLanguage handles null and maps Chinese variants', async() => {
  const { tools, state } = createTools('zh_HK')
  assert.equal(await tools.getDeviceLanguage(), 'zh_tw')
  state.systemLocale = 'zh'
  assert.equal(await tools.getDeviceLanguage(), 'zh_cn')
  state.systemLocale = 'en_GB'
  assert.equal(await tools.getDeviceLanguage(), 'en_gb')
  state.systemLocale = null
  assert.equal(await tools.getDeviceLanguage(), null)
})

test('CU-27: shareMusic tolerates SDK sources without getMusicDetailPageUrl', () => {
  const { tools, state } = createTools()
  assert.doesNotThrow(() => {
    tools.shareMusic('clipboard', '歌名 - 歌手', { source: 'xm', name: 'S', singer: 'A', id: 'xm_1', meta: {} })
  })
  assert.equal(state.clipboard, 'S - A')
})

// ---------------------------------------------------------------------------
// src/utils/lrcTools.ts
// ---------------------------------------------------------------------------

const lrc = loadTs('src/utils/lrcTools.ts')

test('CU-10: buildLyrics keeps translations for LRC timestamps without milliseconds', () => {
  const result = lrc.buildLyrics({
    lyric: '[00:01]Hello\n[00:02]World',
    tlyric: '[00:01]你好\n[00:02]世界',
  }, true, false)
  assert.match(result, /\[00:01\]你好/)
  assert.match(result, /\[00:02\]世界/)
})

test('CU-15: fraction precision differences do not drop translations', () => {
  const result = lrc.buildLyrics({
    lyric: '[00:01.00]Hello\n[00:02.50]World',
    tlyric: '[00:01.0]你好\n[00:02.5]世界',
  }, true, false)
  assert.match(result, /\[00:01\.0\]你好/)
  assert.match(result, /\[00:02\.5\]世界/)
})

// ---------------------------------------------------------------------------
// src/utils/data.ts
// ---------------------------------------------------------------------------

function createDataHarness() {
  const store = new Map()
  const pending = new Map()
  const storage = {
    getData: async key => {
      if (pending.has(key)) return pending.get(key).promise
      return store.has(key) ? JSON.parse(store.get(key)) : null
    },
    saveData: async(key, value) => { store.set(key, JSON.stringify(value)) },
    getAllKeys: async() => [...store.keys()],
    removeDataMultiple: async(keys) => { for (const key of keys) store.delete(key) },
    saveDataMultiple: async(entries) => { for (const [key, value] of entries) store.set(key, JSON.stringify(value)) },
    removeData: async(key) => { store.delete(key) },
    getDataMultiple: async keys => keys.map(key => [key, store.has(key) ? JSON.parse(store.get(key)) : null]),
  }
  const data = loadTs('src/utils/data.ts', {
    '@/plugins/storage': storage,
    '@/config/constant': constant,
    './common': { throttle: fn => (...args) => { fn(...args) } },
  }, {
    i18n: { t: key => key },
  })
  return { data, store, pending }
}

test('CU-12: a stale disk read cannot overwrite a newer selected list id', async() => {
  const h = createDataHarness()
  const d = deferred()
  h.pending.set(constant.storageDataPrefix.listPrevSelectId, d)
  const loading = h.data.getListPrevSelectId()
  h.data.saveListPrevSelectId('love')
  d.resolve('default')
  h.pending.delete(constant.storageDataPrefix.listPrevSelectId)
  assert.equal(await loading, 'love')
  assert.equal(await h.data.getListPrevSelectId(), 'love')
  assert.equal(JSON.parse(h.store.get(constant.storageDataPrefix.listPrevSelectId)), 'love')
})

test('CU-12: clearing/adding search history while loading is not undone by the stale read', async() => {
  const h = createDataHarness()
  const d = deferred()
  h.pending.set(constant.storageDataPrefix.searchHistoryList, d)
  const loading = h.data.getSearchHistory()
  await h.data.saveSearchHistory(['new-search'])
  d.resolve(['old1', 'old2'])
  h.pending.delete(constant.storageDataPrefix.searchHistoryList)
  assert.deepEqual(plain(await loading), ['new-search'])
  assert.deepEqual(plain(await h.data.getSearchHistory()), ['new-search'])
  assert.deepEqual(JSON.parse(h.store.get(constant.storageDataPrefix.searchHistoryList)), ['new-search'])
})

test('CU-31: getSearchSetting/getSongListSetting/getLeaderboardSetting fill missing defaults', async() => {
  const h = createDataHarness()
  h.store.set(constant.storageDataPrefix.searchSetting, JSON.stringify({ source: 'wy' }))
  h.store.set(constant.storageDataPrefix.songListSetting, JSON.stringify({ source: 'tx' }))
  h.store.set(constant.storageDataPrefix.leaderboardSetting, JSON.stringify({ source: 'kg' }))
  assert.deepEqual(plain(await h.data.getSearchSetting()), { ...constant.DEFAULT_SETTING.search, source: 'wy' })
  assert.deepEqual(plain(await h.data.getSongListSetting()), { ...constant.DEFAULT_SETTING.songList, source: 'tx' })
  assert.deepEqual(plain(await h.data.getLeaderboardSetting()), { ...constant.DEFAULT_SETTING.leaderboard, source: 'kg' })
})

test('CU-05: clearing lyric cache never deletes user-edited lyrics', async() => {
  const h = createDataHarness()
  const music = { id: 'kw_1', name: 'S', singer: 'A', source: 'kw', meta: {} }
  await h.data.saveLyric(music, { lyric: 'raw' })
  await h.data.saveEditedLyric(music, { lyric: 'edited' })
  const cache = await h.data.getMetaCache()
  assert.deepEqual(plain(cache.lyricKeys), ['@lyric__kw_1'])
  await h.data.clearLyric(cache.lyricKeys)
  assert.equal(h.store.has('@lyric__kw_1'), false)
  assert.equal(h.store.has('@lyric__kw_1_edited'), true)
  await h.data.clearLyric()
  assert.equal(h.store.has('@lyric__kw_1_edited'), true)
})

test('SD-11: URL cache helpers cover 192k/ape/wav and clear all qualities', async() => {
  const h = createDataHarness()
  const music = { id: 'kw_1', name: 'S', singer: 'A', source: 'kw', meta: {} }
  await h.data.saveMusicUrl(music, '192k', 'https://example.com/192k')
  assert.equal(await h.data.hasMusicUrlByMusic(music), true)
  await h.data.clearMusicUrlByMusic(music)
  assert.equal(await h.data.hasMusicUrlByMusic(music), false)
  await h.data.saveMusicUrl(music, 'ape', 'https://example.com/ape')
  await h.data.saveMusicUrl(music, 'wav', 'https://example.com/wav')
  assert.equal(await h.data.hasMusicUrlByMusic(music), true)
  await h.data.clearMusicUrlByMusic(music)
  assert.equal(await h.data.hasMusicUrlByMusic(music), false)
})

test('data.ts: addUserApi loads the persisted index before appending', async() => {
  const h = createDataHarness()
  h.store.set(constant.storageDataPrefix.userApi, JSON.stringify([
    { id: 'user_api_old', name: 'Old', description: '', author: '', homepage: '', version: '1', allowShowUpdateAlert: true },
  ]))
  h.store.set(`${constant.storageDataPrefix.userApi}user_api_old`, JSON.stringify('/*\n * @name Old\n */\nold()'))
  await h.data.addUserApi('/*\n * @name New\n */\nnew()')
  const list = await h.data.getUserApiList()
  assert.deepEqual(plain(list.map(api => api.id)), ['user_api_old', list[1].id])
})

// ---------------------------------------------------------------------------
// src/utils/listManage.ts
// ---------------------------------------------------------------------------

test('CU-13: concurrent listMusicAdd on an unloaded list shares one load and keeps both songs', async() => {
  const reads = []
  const listManage = loadTs('src/utils/listManage.ts', {
    '@/utils/data': {
      getUserLists: async() => [],
      getListMusics: async() => {
        const d = deferred()
        reads.push(d)
        return d.promise
      },
      overwriteListPosition: async() => {},
      overwriteListUpdateInfo: async() => {},
      removeListPosition: async() => {},
      removeListUpdateInfo: async() => {},
    },
    '@/utils/common': common,
    '@/config/constant': constant,
  })
  const song = id => ({ id, name: id, singer: 'A', source: 'kw', meta: {} })
  const p1 = listManage.listMusicAdd('l1', [song('kw_1')], 'bottom')
  const p2 = listManage.listMusicAdd('l1', [song('kw_2')], 'bottom')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(reads.length, 1)
  reads[0].resolve([])
  await Promise.all([p1, p2])
  assert.deepEqual(listManage.getListMusicSync('l1').map(item => item.id), ['kw_1', 'kw_2'])
})

// ---------------------------------------------------------------------------
// src/utils/dislikeManage.ts
// ---------------------------------------------------------------------------

test('CU-16: dislike rules escape @ in names/singers and match the lookup form', async() => {
  let rules = ''
  const manage = loadTs('src/utils/dislikeManage.ts', {
    '@/config/constant': { SPLIT_CHAR: { DISLIKE_NAME: '@', DISLIKE_NAME_ALIAS: '#' } },
    './data': { getDislikeListRules: async() => rules },
  })
  const info = await manage.addDislikeInfo([{ name: 'A@B', singer: 'C' }])
  assert.equal(info.rules, 'a#b@c')
  assert.equal(info.names.has('a#b@c'), true)
  const name = 'A@B'.replaceAll('@', '#').toLowerCase().trim()
  const singer = 'C'.replaceAll('@', '#').toLowerCase().trim()
  assert.equal(info.names.has(`${name}@${singer}`), true)
  rules = info.rules
  const loaded = await manage.getDislikeInfo()
  assert.equal(loaded.names.has('a#b@c'), true)
})

// ---------------------------------------------------------------------------
// src/utils/log.ts
// ---------------------------------------------------------------------------

function createLog() {
  const state = { content: '', initialized: false, appends: [] }
  const fs = {
    temporaryDirectoryPath: '/cache',
    existsFile: async() => state.initialized,
    writeFile: async(_path, data) => { state.content = data; state.initialized = true },
    appendFile: async(_path, chunk) => {
      await new Promise(resolve => {
        state.appends.push(() => { state.content += chunk; resolve() })
      })
    },
    readFile: async() => state.content,
    unlink: async() => { state.content = '' },
  }
  const log = loadTs('src/utils/log.ts', {
    '@/utils/fs': fs,
    'react-native': { Platform: { OS: 'android' } },
  }, {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    setTimeout,
    clearTimeout,
  })
  return { log, state }
}

test('CU-18: clearLogs waits for an in-flight append and keeps the file empty', async() => {
  const { log, state } = createLog()
  await log.init()
  log.log.info('OLD-LOG-LINE')
  await delay(260)
  assert.equal(state.appends.length, 1)
  const clearing = log.clearLogs()
  await delay(10)
  state.appends.shift()()
  await clearing
  assert.equal(state.content, '')
})

test('CU-28: getLogs waits for the in-flight append before reading', async() => {
  const { log, state } = createLog()
  await log.init()
  log.log.info('NEW-LOG-LINE')
  await delay(260)
  assert.equal(state.appends.length, 1)
  const reading = log.getLogs()
  await delay(10)
  state.appends.shift()()
  assert.match(await reading, /NEW-LOG-LINE/)
})

// ---------------------------------------------------------------------------
// src/event/Event.ts
// ---------------------------------------------------------------------------

test('CU-19: one throwing listener does not block the remaining listeners', async() => {
  const errors = []
  const Event = loadTs('src/event/Event.ts', {}, {
    console: { error: (...args) => errors.push(args) },
  }).default
  const event = new Event()
  const calls = []
  event.on('x', () => { calls.push('first'); throw new Error('boom') })
  event.on('x', () => { calls.push('second') })
  event.emit('x')
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['first', 'second'])
  assert.equal(errors.length, 1)
})

// ---------------------------------------------------------------------------
// src/utils/scroll.ts
// ---------------------------------------------------------------------------

test('CU-20: cancelling an older delayed scroll does not cancel the newer one', async() => {
  const scroll = loadTs('src/utils/scroll.ts', {}, {
    requestAnimationFrame: callback => setTimeout(() => callback(Date.now()), 16),
    cancelAnimationFrame: id => clearTimeout(id),
  })
  const element = { scrollToOffset() {} }
  const info = { contentSize: { height: 1000 }, layoutMeasurement: { height: 100 }, contentOffset: { y: 0 } }
  let finishedA = false
  let finishedB = false
  const cancelA = scroll.scrollTo(element, info, 100, 0, () => { finishedA = true }, 30)
  scroll.scrollTo(element, info, 200, 0, () => { finishedB = true }, 30)
  cancelA()
  await delay(80)
  assert.equal(finishedA, false)
  assert.equal(finishedB, true)
})

// ---------------------------------------------------------------------------
// src/plugins/storage.ts
// ---------------------------------------------------------------------------

function createStorage() {
  const map = new Map()
  let failSet = false
  const AsyncStorage = {
    getItem: async key => map.has(key) ? map.get(key) : null,
    setMany: async entries => {
      if (failSet) throw new Error('disk full')
      for (const [key, value] of Object.entries(entries)) map.set(key, value)
    },
    getMany: async keys => Object.fromEntries(keys.map(key => [key, map.has(key) ? map.get(key) : null])),
    removeMany: async keys => { for (const key of keys) map.delete(key) },
    removeItem: async key => { map.delete(key) },
    getAllKeys: async() => [...map.keys()],
    clear: async() => { map.clear() },
  }
  const storage = loadTs('src/plugins/storage.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage },
    '@/utils/log': { log: { error() {}, warn() {}, info() {} } },
  })
  return { storage, map, setFail: value => { failSet = value } }
}

test('CU-11: a failed saveData keeps the previous value intact', async() => {
  const { storage, map, setFail } = createStorage()
  await storage.saveData('@k', { a: 1, b: 2 })
  setFail(true)
  await assert.rejects(() => storage.saveData('@k', { a: 3 }), /disk full/)
  assert.deepEqual(plain(await storage.getData('@k')), { a: 1, b: 2 })
  assert.equal(map.has('@k'), true)
})

test('CU-11: overwriting a large split value removes its old parts', async() => {
  const { storage, map } = createStorage()
  await storage.saveData('@big', { text: 'x'.repeat(600000) })
  assert.ok([...map.keys()].some(key => key.startsWith('@___PART_A___')))
  await storage.saveData('@big', { text: 'small' })
  assert.equal([...map.keys()].filter(key => key.startsWith('@___PART_A___')).length, 0)
  assert.deepEqual(plain(await storage.getData('@big')), { text: 'small' })
})

// ---------------------------------------------------------------------------
// src/config/migrate.ts
// ---------------------------------------------------------------------------

function createMigrateHarness() {
  const store = new Map()
  const userLists = []
  const allMusicList = new Map()
  const listManage = {
    userLists,
    allMusicList,
    listDataOverwrite: (data) => {
      allMusicList.clear()
      allMusicList.set('default', data.defaultList)
      allMusicList.set('love', data.loveList)
      for (const list of data.userList) allMusicList.set(list.id, list.list)
      userLists.splice(0, userLists.length, ...data.userList.map(({ list, ...info }) => info))
      return ['default', 'love', ...data.userList.map(list => list.id)]
    },
  }
  const storage = {
    getAllKeys: async() => [...store.keys()],
    getData: async key => store.has(key) ? JSON.parse(store.get(key)) : null,
    getDataMultiple: async keys => keys.map(key => [key, store.has(key) ? JSON.parse(store.get(key)) : null]),
    removeData: async(key) => { store.delete(key) },
    saveData: async(key, value) => { store.set(key, JSON.stringify(value)) },
  }
  const data = {
    saveUserList: async(list) => { store.set('@user_list', JSON.stringify(list)) },
    saveListMusics: async(listData) => {
      for (const { id, musics } of listData) store.set('@list__' + id, JSON.stringify(musics))
    },
  }
  const migrate = loadTs('src/config/migrate.ts', {
    '@/utils': utils,
    '@/config/constant': constant,
    '@/plugins/storage': storage,
    '@/utils/listManage': listManage,
    '@/utils/data': data,
  })
  return { migrate, store }
}

test('CU-01: retrying migrateListData after lists were already migrated is idempotent', async() => {
  const h = createMigrateHarness()
  const oldSong = id => ({ songmid: id, name: 'Song ' + id, singer: 'A', source: 'kw', types: [{ type: '128k', size: '1M' }], _types: { '128k': { size: '1M' } } })
  h.store.set('@list__default', JSON.stringify({ list: [oldSong('1'), oldSong('2')] }))
  h.store.set('@list__love', JSON.stringify({ list: [oldSong('3')] }))
  h.store.set('@list__userlist_1', JSON.stringify({ id: 'userlist_1', name: 'Mine', list: [oldSong('4')] }))
  h.store.set('@list__temp', JSON.stringify([oldSong('5')]))
  await h.migrate.migrateListData()
  const first = JSON.parse(h.store.get('@list__default'))
  assert.deepEqual(first.map(item => [item.id, item.meta.songId, item.meta.qualitys.length]), [['kw_1', '1', 1], ['kw_2', '2', 1]])
  assert.deepEqual(JSON.parse(h.store.get('@user_list')).map(list => [list.id, list.name]), [['userlist_1', 'Mine']])
  // The temp list is internal, not a user list, and is already in the current
  // format; migration must leave it untouched.
  assert.deepEqual(JSON.parse(h.store.get('@list__temp')).map(item => item.songmid), ['5'])

  // Simulate a retry after the old setting key survived a crash/failure.
  await h.migrate.migrateListData()
  const second = JSON.parse(h.store.get('@list__default'))
  assert.deepEqual(second.map(item => [item.id, item.meta.songId, item.meta.qualitys.length]), [['kw_1', '1', 1], ['kw_2', '2', 1]])
  assert.deepEqual(JSON.parse(h.store.get('@user_list')).map(list => [list.id, list.name]), [['userlist_1', 'Mine']])
  assert.deepEqual(JSON.parse(h.store.get('@list__userlist_1')).map(item => item.id), ['kw_4'])
})

test('CU-01: migrateMetaData tolerates an already numeric maxTime', async() => {
  const h = createMigrateHarness()
  h.store.set('@play_info', JSON.stringify({ time: 10, maxTime: 225, listId: 'default', index: 0 }))
  await h.migrate.migrateMetaData()
  assert.deepEqual(JSON.parse(h.store.get('@play_info')), { time: 10, maxTime: 225, listId: 'default', index: 0 })
})

function createSettingHarness({ failSaveKey, migrateError } = {}) {
  const store = new Map([['@setting', JSON.stringify({ version: '1.0.0', 'player.volume': 0.5 })]])
  const calls = []
  const storage = {
    getData: async key => store.has(key) ? JSON.parse(store.get(key)) : null,
    saveData: async(key, value) => {
      calls.push(['save', key])
      if (key === failSaveKey) throw new Error('save failed')
      store.set(key, JSON.stringify(value))
    },
    removeData: async(key) => {
      calls.push(['remove', key])
      store.delete(key)
    },
  }
  const setting = loadTs('src/config/setting.ts', {
    '@/config/constant': constant,
    '@/config/defaultSetting': loadTs('src/config/defaultSetting.ts').default,
    '@/plugins/storage': storage,
    './migrateSetting': { __esModule: true, default: value => ({ ...value }) },
    '@/store/setting/state': { __esModule: true, default: { setting: {} } },
    './migrate': {
      migrateListData: async() => {
        calls.push(['migrateList'])
        if (migrateError) throw migrateError
      },
      migrateMetaData: async() => { calls.push(['migrateMeta']) },
    },
  })
  return { setting, store, calls }
}

test('CU-03: migration failure rejects without touching storage or opening a second dialog', async() => {
  const h = createSettingHarness({ migrateError: new Error('old playInfo corrupted') })
  await assert.rejects(() => h.setting.initSetting(), /数据迁移失败/)
  assert.equal(h.store.has('@setting'), true)
  assert.equal(h.store.has('@setting_v1'), false)
  assert.deepEqual(h.calls.map(call => call[0]), ['migrateList'])
})

test('CU-04: new setting is saved before the old key is removed; save failure keeps the old key', async() => {
  const failing = createSettingHarness({ failSaveKey: constant.storageDataPrefix.setting })
  await assert.rejects(() => failing.setting.initSetting(), /save failed/)
  assert.equal(failing.store.has('@setting'), true)
  assert.equal(failing.store.has('@setting_v1'), false)

  const ok = createSettingHarness()
  await ok.setting.initSetting()
  const saveIndex = ok.calls.findIndex(call => call[0] === 'save' && call[1] === constant.storageDataPrefix.setting)
  const removeIndex = ok.calls.findIndex(call => call[0] === 'remove' && call[1] === '@setting')
  assert.ok(saveIndex > -1)
  assert.ok(removeIndex > saveIndex)
  assert.equal(ok.store.has('@setting'), false)
  assert.equal(ok.store.has('@setting_v1'), true)
})

// ---------------------------------------------------------------------------
// Backup validation / import actions
// ---------------------------------------------------------------------------

test('CU-06: allData validation rejects local songs without meta/filePath', () => {
  const defaultSetting = loadTs('src/config/defaultSetting.ts').default
  const allData = loadTs('src/screens/Home/Views/Setting/settings/Backup/allData.ts', {
    '@/config/defaultSetting': defaultSetting,
  })
  const make = music => ({ type: 'allData_v2', setting: {}, playList: [{ id: 'userlist_1', name: 'Mine', list: [music] }] })
  assert.throws(() => allData.parseAllDataBackup(make({ id: 'local:/a.mp3', name: 'A', singer: '', source: 'local' })), /"meta"/)
  assert.throws(() => allData.parseAllDataBackup(make({ id: 'local:/a.mp3', name: 'A', singer: '', source: 'local', meta: {} })), /meta\.filePath/)
  assert.doesNotThrow(() => allData.parseAllDataBackup(make({ id: 'local:/a.mp3', name: 'A', singer: '', source: 'local', meta: { filePath: '/a.mp3' } })))
})

function createActionsHarness({ readFileData, createListImpl } = {}) {
  const calls = []
  const listState = {
    defaultList: { id: 'default', name: 'D' },
    loveList: { id: 'love', name: 'L' },
    userList: [],
    allList: [{ id: 'default', name: 'D' }, { id: 'love', name: 'L' }],
    tempListMeta: { id: '' },
  }
  const defaultSetting = loadTs('src/config/defaultSetting.ts').default
  const allData = loadTs('src/screens/Home/Views/Setting/settings/Backup/allData.ts', { '@/config/defaultSetting': defaultSetting })
  const mocks = {
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' } },
    '@/config/migrateSetting': { __esModule: true, default: setting => setting },
    '@/core/apiSource': { setApiSource() {} },
    '@/core/common': { setLanguage() {}, updateSetting() {} },
    '@/core/list': {
      getListMusics: async() => [],
      overwriteListFull: async(data) => { calls.push(['overwriteListFull', data.defaultList.length, data.userList.length]) },
      overwriteList: async() => { calls.push(['overwriteList']) },
      overwriteListMusics: async() => {},
      createList: createListImpl ?? (async info => { calls.push(['createList', info.id]) }),
    },
    '@/core/userApi': { setUserApiList() {} },
    '@/utils': {
      filterMusicList: list => list.filter(item => item && item.id && item.name),
      fixNewMusicInfoQuality: (music) => {
        if (music.source !== 'local' && (!music.meta || !music.meta._qualitys)) throw new Error('missing meta')
        return music
      },
      toNewMusicInfo: music => music,
    },
    '@/utils/data': { getUserApiList: async() => [], getUserApiScript: async() => '', importUserApiList: async() => ({ list: [], added: 0, updated: 0 }) },
    '@/utils/log': { log: { error() {}, warn() {}, info() {} } },
    '@/utils/tools': {
      confirmDialog: async() => true,
      handleReadFile: async() => readFileData,
      handleSaveFile: async() => {},
      showImportTip: type => calls.push(['showImportTip', type]),
      toast: (message, duration) => calls.push(['toast', message, duration]),
    },
    '@/store/list/state': listState,
    '@/store/setting/state': { setting: {} },
    './allData': allData,
  }
  const actions = loadTs('src/screens/Home/Views/Setting/settings/Backup/actions.ts', mocks, {
    i18n: { t: key => key },
  })
  return { actions, calls }
}

test('CU-07: malformed playList_v2 reports failure instead of a false success', async() => {
  const h = createActionsHarness({
    readFileData: {
      type: 'playList_v2',
      data: [{ id: 'default', name: 'D', list: [{ id: 'kw_bad', name: 'Bad', source: 'kw' }] }],
    },
  })
  await h.actions.handleImportList('/cache/tempFile/bad.lxmc')
  await flush(20)
  const toasts = h.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.includes('setting_backup_part_import_list_tip_error'))
  assert.equal(toasts.includes('setting_backup_part_import_list_tip_success'), false)
  assert.equal(h.calls.some(call => call[0] === 'overwriteListFull'), false)
})

test('CU-08: handleImportList waits for a single-list part import to finish', async() => {
  const gate = deferred()
  const h = createActionsHarness({
    readFileData: {
      type: 'playListPart_v2',
      data: { id: 'userlist_part', name: 'Part', list: [{ id: 'kw_part', name: 'Part Song', singer: 'A', source: 'kw', meta: { _qualitys: {} } }] },
    },
    createListImpl: async(info) => { h.calls.push(['createList-start', info.id]); await gate.promise; h.calls.push(['createList-done', info.id]) },
  })
  let resolved = false
  const promise = h.actions.handleImportList('/cache/tempFile/part.lxmc').then(() => { resolved = true })
  await flush(20)
  assert.equal(h.calls.some(call => call[0] === 'createList-start'), true)
  assert.equal(resolved, false)
  gate.resolve()
  await promise
  assert.equal(resolved, true)
  assert.equal(h.calls.some(call => call[0] === 'createList-done'), true)
})
