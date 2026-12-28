/**
 * Regression tests for the second core audit (CU2-01..CU2-41).
 * Modules are transpiled in isolated VM contexts with only the imports each
 * test needs mocked; no native / React Native runtime is required.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, deferred } = require('./flows-a-helpers.cjs')

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const plain = value => JSON.parse(JSON.stringify(value))
const constant = loadTs('src/config/constant.ts')

const tick = async(rounds = 6) => {
  for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve))
}

// ---------------------------------------------------------------------------
// plugins/storage.ts
// ---------------------------------------------------------------------------

function createStorageHarness({ gates = {} } = {}) {
  const map = new Map()
  let setCount = 0
  let removeCount = 0
  const waiting = { set: false, remove: false }
  const AsyncStorage = {
    getItem: async key => map.has(key) ? map.get(key) : null,
    setMany: async(entries) => {
      setCount++
      if (gates.set && setCount === gates.set.count) {
        waiting.set = true
        await gates.set.promise
      }
      for (const [key, value] of Object.entries(entries)) map.set(key, value)
    },
    getMany: async keys => Object.fromEntries(keys.map(key => [key, map.has(key) ? map.get(key) : null])),
    removeMany: async(keys) => {
      removeCount++
      if (gates.remove && removeCount === gates.remove.count) {
        waiting.remove = true
        await gates.remove.promise
      }
      for (const key of keys) map.delete(key)
    },
    removeItem: async key => { map.delete(key) },
    getAllKeys: async() => [...map.keys()],
    clear: async() => { map.clear() },
  }
  const storage = loadTs('src/plugins/storage.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage },
    '@/utils/log': { log: { error() {}, warn() {}, info() {} } },
  })
  return { storage, map, waiting }
}

test('CU2-01: concurrent large/small writes to the same key never delete the newer split parts', async() => {
  const gateSet = deferred()
  const gateRemove = deferred()
  const gates = {}
  const { storage, map } = createStorageHarness({ gates })
  const large = { text: 'x'.repeat(600000) }
  await storage.saveData('@k', large)
  // Arm the gates after the initial seed write: setMany #2 is A's large write,
  // removeMany #1 is B's stale-part cleanup.
  gates.set = { count: 2, promise: gateSet.promise }
  gates.remove = { count: 1, promise: gateRemove.promise }
  // First new write (large) is held before setMany; second (small) must wait.
  const pA = storage.saveData('@k', { text: 'y'.repeat(600000) })
  await tick()
  const pB = storage.saveData('@k', { text: 'small' })
  await tick()
  gateSet.resolve()
  await tick()
  gateRemove.resolve()
  await Promise.all([pA, pB])
  // With the per-key write queue, B starts only after A fully finished; the
  // final value is B's small value and the pointer is consistent.
  assert.deepEqual(plain(await storage.getData('@k')), { text: 'small' })
  assert.equal([...map.keys()].filter(key => key.includes('PART')).length, 0)
})

test('CU2-41: split data whose length is an exact multiple of the limit has no empty tail part', async() => {
  const { storage, map } = createStorageHarness()
  const value = { s: 'x'.repeat(999992) }
  assert.equal(JSON.stringify(value).length, 1000000)
  await storage.saveData('@k', value)
  const parts = [...map.keys()].filter(key => key.includes('PART'))
  assert.equal(parts.length, 2)
  assert.ok(parts.every(key => map.get(key).length === 500000))
  assert.equal((await storage.getData('@k')).s.length, 999992)
})

// ---------------------------------------------------------------------------
// event/Event.ts
// ---------------------------------------------------------------------------

const Event = loadTs('src/event/Event.ts', {}, { console: { error() {} } }).default

test('INIT2-30: off removes every registration of the same listener', async() => {
  const event = new Event()
  const calls = []
  const listener = () => calls.push(1)
  event.on('x', listener)
  event.on('x', listener)
  event.off('x', listener)
  event.emit('x')
  await tick()
  assert.deepEqual(calls, [])
})

test('INIT2-30: emit snapshots at emit time (late listeners and removed listeners are excluded)', async() => {
  const event = new Event()
  const calls = []
  const removed = () => calls.push('removed')
  event.on('x', () => calls.push('first'))
  event.on('x', removed)
  event.emit('x')
  event.on('x', () => calls.push('late'))
  event.off('x', removed)
  await tick()
  assert.deepEqual(calls, ['first'])
})

// ---------------------------------------------------------------------------
// utils/scroll.ts
// ---------------------------------------------------------------------------

function createScrollHarness() {
  let now = 0
  let frameSeed = 0
  const frames = new Map()
  const api = loadTs('src/utils/scroll.ts', {}, {
    Date: { now: () => now },
    requestAnimationFrame: (cb) => { const id = ++frameSeed; frames.set(id, cb); return id },
    cancelAnimationFrame: id => { frames.delete(id) },
    setTimeout: () => 0,
    clearTimeout: () => {},
    console: { warn() {} },
  })
  const advance = (ms = 16) => {
    now += ms
    for (const [id, cb] of [...frames]) { frames.delete(id); cb(now) }
  }
  return { api, advance, frames }
}

test('CU2-04: a throwing scrollToOffset releases the lock so later scrolls still run', () => {
  const { api, advance, frames } = createScrollHarness()
  const info = { contentSize: { height: 1000 }, layoutMeasurement: { height: 100 }, contentOffset: { y: 0 } }
  let throwOn = true
  const element = { scrollToOffset() { if (throwOn) throw new Error('detached') } }
  let finished = 0
  api.scrollTo(element, info, 100, 100, () => { finished++ })
  advance(16)
  assert.equal(finished, 1)
  assert.equal(element.lx_scrollLockKey, undefined)
  throwOn = false
  let finished2 = 0
  api.scrollTo(element, info, 200, 100, () => { finished2++ })
  for (let i = 0; i < 20 && frames.size; i++) advance(16)
  assert.equal(finished2, 1)
  assert.equal(element.lx_scrollLockKey, undefined)
})

// ---------------------------------------------------------------------------
// utils/common.ts / utils/index.ts
// ---------------------------------------------------------------------------

const common = loadTs('src/utils/common.ts')
const utils = loadTs('src/utils/index.ts', {
  './common': common,
  he: { decode: value => value },
  '@/utils/simplify-chinese-main': {},
}, { i18n: { t: (key, values) => `${key}:${values && values.num}` } })

test('CU2-18: dateFormat rejects invalid dates and parses numeric timestamp strings', () => {
  assert.equal(common.dateFormat('abc', 'Y-M-D'), '')
  assert.equal(common.toDateObj('abc'), '')
  // 13-digit string = milliseconds; 10-digit string = Unix seconds.
  assert.equal(common.dateFormat('1700000000000', 'Y-M-D'), common.dateFormat(new Date(1700000000000), 'Y-M-D'))
  assert.equal(common.dateFormat('1700000000', 'Y-M-D'), common.dateFormat(new Date(1700000000 * 1000), 'Y-M-D'))
})

test('CU2-19: formatPlayCount handles NaN, negative and non-finite input', () => {
  assert.equal(utils.formatPlayCount(NaN), '0')
  assert.equal(utils.formatPlayCount(-5), '0')
  assert.equal(utils.formatPlayCount(undefined), '0')
  assert.equal(utils.formatPlayCount(Infinity), '0')
  assert.equal(utils.formatPlayCount(12345), '1.2万')
})

test('CU2-20: formatPlayTime accepts numeric strings (API duration fields)', () => {
  assert.equal(common.formatPlayTime('125'), '02:05')
  assert.equal(common.formatPlayTime2('125'), '02:05')
  assert.equal(common.formatPlayTime('--/--'), '--/--')
})

test('CU2-23: toNewMusicInfo falls back to songmid when local filePath is an empty string', () => {
  const info = utils.toNewMusicInfo({ source: 'local', songmid: '/music/a.mp3', filePath: '', name: 'A', singer: '', interval: '01:00' })
  assert.equal(info.id, '/music/a.mp3')
  assert.equal(info.meta.filePath, '/music/a.mp3')
})

test('CU2-24: fixNewMusicInfoQuality normalizes legacy local ids and missing quality metadata', () => {
  const local = { id: 'local:/music/a.mp3', name: 'A', singer: '', source: 'local', meta: { filePath: '/music/a.mp3' } }
  assert.equal(utils.fixNewMusicInfoQuality(local).id, '/music/a.mp3')
  const online = { id: 'kw_123', name: 'B', singer: '', source: 'kw', meta: { _qualitys: { '128k': { size: '1M' } } } }
  utils.fixNewMusicInfoQuality(online)
  assert.deepEqual(plain(online.meta.qualitys), [])
  assert.equal(online.meta.songId, '123')
  const kg = { id: 'kg_abc_def', name: 'C', singer: '', source: 'kg', meta: { _qualitys: {}, hash: 'def' } }
  utils.fixNewMusicInfoQuality(kg)
  assert.equal(kg.meta.songId, 'abc')
})

// ---------------------------------------------------------------------------
// config/migrateSetting.ts
// ---------------------------------------------------------------------------

const migrateSetting = loadTs('src/config/migrateSetting.ts', { '@/utils': utils }).default

test('CU2-08: a 2.0.0 pre-release is not treated as the old v1 setting structure', () => {
  const input = {
    version: '2.0.0-dev.8',
    'player.togglePlayMethod': 'random',
    'common.langId': 'en_us',
    'list.isShowSource': true,
    'theme.id': 'black',
    'player.volume': 0.3,
  }
  const out = migrateSetting(input)
  assert.equal(out['player.togglePlayMethod'], 'random')
  assert.equal(out['common.langId'], 'en_us')
  assert.equal(out['list.isShowSource'], true)
  assert.equal(out['theme.id'], 'black')
  assert.equal(out['player.volume'], 0.3)
})

test('CU2-08: real v1 nested settings still migrate', () => {
  const out = migrateSetting({
    version: '1.9.9',
    startupAutoPlay: true,
    player: { togglePlayMethod: 'random', cacheSize: '2048' },
    list: { isShowSource: false },
    themeId: 'green',
  })
  assert.equal(out['player.startupAutoPlay'], true)
  assert.equal(out['player.togglePlayMethod'], 'random')
  assert.equal(out['player.cacheSize'], '2048')
  assert.equal(out['list.isShowSource'], false)
  assert.equal(out['theme.id'], 'green')
})

test('CU2-22: audio-offload migration applies to 2.0.x, not only the literal "2.0"', () => {
  for (const version of ['2.0', '2.0.0', '2.0.1']) {
    const out = migrateSetting({ version, 'player.isEnableAudioOffload': true })
    assert.equal(out['player.isEnableAudioOffload'], false, version)
  }
})

// ---------------------------------------------------------------------------
// config/migrate.ts
// ---------------------------------------------------------------------------

function createMigrateHarness(storeEntries = []) {
  const store = new Map(storeEntries)
  const storage = {
    getAllKeys: async() => [...store.keys()],
    getData: async key => store.has(key) ? JSON.parse(store.get(key)) : null,
    getDataMultiple: async keys => keys.map(key => [key, store.has(key) ? JSON.parse(store.get(key)) : null]),
    removeData: async(key) => { store.delete(key) },
    saveData: async(key, value) => { store.set(key, JSON.stringify(value)) },
  }
  const migrate = loadTs('src/config/migrate.ts', {
    '@/utils': utils,
    '@/config/constant': constant,
    '@/plugins/storage': storage,
    '@/utils/listManage': { allMusicList: new Map(), listDataOverwrite() {}, userLists: [] },
    '@/utils/data': { saveListMusics: async() => {}, saveUserList: async() => {} },
  })
  return { migrate, store }
}

test('CU2-12: migrating user lists without @listsort__ keeps their order instead of reversing it', async() => {
  const { migrate } = createMigrateHarness([
    ['@list__userlist_a', JSON.stringify({ id: 'userlist_a', name: 'A', list: [] })],
    ['@list__userlist_b', JSON.stringify({ id: 'userlist_b', name: 'B', list: [] })],
    ['@list__userlist_c', JSON.stringify({ id: 'userlist_c', name: 'C', list: [] })],
  ])
  const data = await migrate.getAllListData()
  assert.deepEqual(plain(data.userList.map(list => list.id)), ['userlist_a', 'userlist_b', 'userlist_c'])
})

test('CU2-21: legacy maxTime placeholder "--/--" migrates to 0 instead of null', async() => {
  const { migrate, store } = createMigrateHarness([
    ['@play_info', JSON.stringify({ time: 10, maxTime: '--/--', listId: 'default', index: 0 })],
  ])
  await migrate.migrateMetaData()
  assert.deepEqual(JSON.parse(store.get('@play_info')), { time: 10, maxTime: 0, listId: 'default', index: 0 })
})

// ---------------------------------------------------------------------------
// utils/data.ts
// ---------------------------------------------------------------------------

function createDataHarness({ failGetKeys = [] } = {}) {
  const store = new Map()
  const calls = []
  const storage = {
    getData: async(key) => {
      if (failGetKeys.includes(key)) throw new Error('disk read failed')
      return store.has(key) ? JSON.parse(store.get(key)) : null
    },
    saveData: async(key, value) => { calls.push(['saveData', key]); store.set(key, JSON.stringify(value)) },
    getAllKeys: async() => [...store.keys()],
    removeDataMultiple: async(keys) => { calls.push(['removeDataMultiple', keys]); for (const key of keys) store.delete(key) },
    saveDataMultiple: async(entries) => {
      calls.push(['saveDataMultiple', entries.map(([key]) => key)])
      if (storage.failSaveMultiple) throw new Error('disk full')
      for (const [key, value] of entries) store.set(key, JSON.stringify(value))
    },
    removeData: async(key) => { calls.push(['removeData', key]); store.delete(key) },
    getDataMultiple: async keys => keys.map(key => [key, store.has(key) ? JSON.parse(store.get(key)) : null]),
  }
  const data = loadTs('src/utils/data.ts', {
    '@/plugins/storage': storage,
    '@/config/constant': constant,
    './common': { throttle: fn => (...args) => { fn(...args) } },
  }, { i18n: { t: key => key } })
  return { data, store, storage, calls }
}

test('CU2-25: a local song id ending in _edited is still treated as a raw lyric, not an edited lyric', async() => {
  const { data, store } = createDataHarness()
  const local = { id: '/music/foo_edited', name: 'Foo', singer: '', source: 'local', meta: { filePath: '/music/foo_edited' } }
  const online = { id: 'kw_1', name: 'Song', singer: 'A', source: 'kw', meta: {} }
  await data.saveLyric(local, { lyric: 'raw-local' })
  await data.saveEditedLyric(local, { lyric: 'edited-local' })
  await data.saveLyric(online, { lyric: 'raw-online' })
  await data.saveEditedLyric(online, { lyric: 'edited-online' })

  const cache = await data.getMetaCache()
  assert.deepEqual(plain(cache.lyricKeys).sort(), ['@lyric__/music/foo_edited', '@lyric__kw_1'].sort())
  await data.clearLyric()
  assert.equal(store.has('@lyric__/music/foo_edited'), false)
  assert.equal(store.has('@lyric__/music/foo_edited_edited'), true)
  assert.equal(store.has('@lyric__kw_1_edited'), true)

  // Re-create the raw key, then clear edited lyrics: the raw local key must survive.
  await data.saveLyric(local, { lyric: 'raw-local-again' })
  await data.clearEditedLyric()
  assert.equal(store.has('@lyric__/music/foo_edited'), true)
  assert.equal(store.has('@lyric__/music/foo_edited_edited'), false)
  assert.equal(store.has('@lyric__kw_1_edited'), false)
})

test('CU2-33: an invalid stored search type falls back to music instead of crashing the Search page', async() => {
  const { data, store } = createDataHarness()
  store.set(constant.storageDataPrefix.searchSetting, JSON.stringify({ type: 'album', source: 'wy' }))
  const setting = await data.getSearchSetting()
  assert.equal(setting.type, 'music')
  assert.equal(setting.source, 'wy')
})

test('CU2-09: getUserLists normalizes numeric legacy ids/sourceListIds to strings', async() => {
  const { data, store } = createDataHarness()
  store.set(constant.storageDataPrefix.userList, JSON.stringify([{ id: 123, name: 'Legacy', source: 'kw', sourceListId: 456, locationUpdateTime: null }]))
  const list = await data.getUserLists()
  assert.equal(list[0].id, '123')
  assert.equal(list[0].sourceListId, '456')
})

test('INIT2-32: getFontSize falls back to 1 when storage read fails', async() => {
  const { data } = createDataHarness({ failGetKeys: [constant.storageDataPrefix.fontSize] })
  assert.equal(await data.getFontSize(), 1)
})

test('CU2-35: importUserApiList rejects duplicate ids in one batch before writing', async() => {
  const { data, store } = createDataHarness()
  const script = name => `/*\n * @name ${name}\n */\n${name}()`
  await assert.rejects(
    () => data.importUserApiList([
      { id: 'user_api_dup', name: 'First', script: script('first') },
      { id: 'user_api_dup', name: 'Second', script: script('second') },
    ]),
    /Duplicate custom source id/,
  )
  assert.equal(store.has('@user_api__user_api_dup'), false)
})

test('CU2-14: importUserApiList falls back to script metadata when backup fields are empty strings', async() => {
  const { data, store } = createDataHarness()
  store.set(constant.storageDataPrefix.userApi, JSON.stringify([
    { id: 'user_api_x', name: 'Old', description: 'old desc', author: 'old author', homepage: 'https://old', version: '1.0.0', allowShowUpdateAlert: true },
  ]))
  const script = '/*\n * @name New\n * @description FromScript\n * @author ScriptAuthor\n * @version 9.9\n */\ncode()'
  await data.importUserApiList([{ id: 'user_api_x', name: '', description: '', author: '', homepage: '', version: '', script }])
  const stored = JSON.parse(store.get(constant.storageDataPrefix.userApi))
  assert.equal(stored[0].name, 'New')
  assert.equal(stored[0].description, 'FromScript')
  assert.equal(stored[0].author, 'ScriptAuthor')
  assert.equal(stored[0].version, '9.9')
})

test('CU2-36: a failed addUserApi does not leak a phantom index entry into the next save', async() => {
  const { data, store, storage } = createDataHarness()
  storage.failSaveMultiple = true
  await assert.rejects(() => data.addUserApi('/*\n * @name Failed\n */\nfailed()'), /disk full/)
  storage.failSaveMultiple = false
  await data.addUserApi('/*\n * @name Good\n */\ngood()')
  const stored = JSON.parse(store.get(constant.storageDataPrefix.userApi))
  assert.deepEqual(stored.map(api => api.name), ['Good'])
  const scriptKeys = [...store.keys()].filter(key => key.startsWith(constant.storageDataPrefix.userApi) && key !== constant.storageDataPrefix.userApi)
  assert.equal(scriptKeys.length, 1)
})

// ---------------------------------------------------------------------------
// utils/tools.ts (handleReadFile / confirmDialog)
// ---------------------------------------------------------------------------

function createToolsHarness({ readFile, unGzipFile, alertResult } = {}) {
  const state = { readFileCalls: [], unGzipCalls: [], toasts: [], alerts: [] }
  const fs = {
    temporaryDirectoryPath: '/cache',
    readFile: async(path) => {
      state.readFileCalls.push(path)
      if (readFile) return readFile(path)
      return '{"type":"playList_v2","data":[]}'
    },
    unGzipFile: async(from, to) => {
      state.unGzipCalls.push([from, to])
      if (unGzipFile) return unGzipFile(from, to)
      throw new Error('not in gzip format')
    },
    unlink: async() => {},
    writeFile: async() => {},
    gzipFile: async() => {},
  }
  const tools = loadTs('src/utils/tools.ts', {
    'react-native': { Platform: { OS: 'android', constants: { Release: '13' } }, ToastAndroid: { SHORT: 0, LONG: 1, TOP: 0, CENTER: 1, BOTTOM: 2, showWithGravityAndOffset: (message) => { state.toasts.push(message) } }, BackHandler: {}, Linking: {}, Dimensions: {}, Appearance: {}, AppState: { currentState: 'active' }, StyleSheet: {} },
    '@react-native-clipboard/clipboard': { __esModule: true, default: { setString() {} } },
    '@/config/constant': { storageDataPrefix: {} },
    '@/utils/fs': fs,
    '@/utils/nativeModules/utils': { getSystemLocales: async() => 'zh_CN', isIgnoringBatteryOptimization: async() => true, isNotificationsEnabled: async() => true, requestNotificationPermission: async() => true, requestIgnoreBatteryOptimization: async() => true, shareText: async() => {} },
    '@/utils/musicSdk': { __esModule: true, default: { sources: [], xm: {} } },
    '@/plugins/storage': { getData: async() => null, saveData: async() => {} },
    'react-native-background-timer': { __esModule: true, default: {} },
    './pixelRatio': { scaleSizeH: value => value, scaleSizeW: value => value, setSpText: value => value },
    './index': { toOldMusicInfo: info => info },
    './alert': { showAlert: async(options) => { state.alerts.push(options); return alertResult ?? options.cancelValue } },
    'react-native-quick-md5': { stringMd5: value => value },
    '@/utils/windowSizeTools': { windowSizeTools: { getSize: () => ({ width: 360, height: 800 }) } },
    './layoutMode': { isHorizontalMode: () => false },
  }, { i18n: { t: key => `t:${key}` } })
  return { tools, state }
}

test('CU2-11: handleReadFile strips a UTF-8 BOM from plain JSON backups', async() => {
  const { tools } = createToolsHarness({ readFile: async() => '\uFEFF{"type":"playList_v2","data":[]}' })
  assert.deepEqual(plain(await tools.handleReadFile('/cache/backup.json')), { type: 'playList_v2', data: [] })
})

test('INIT2-09/24: content:// JSON without a .json suffix is read as JSON, not sent to unGzipFile', async() => {
  const { tools, state } = createToolsHarness({ readFile: async() => '{"type":"playList_v2","data":[]}' })
  const data = await tools.handleReadFile('content://media/external/documents/123')
  assert.deepEqual(plain(data), { type: 'playList_v2', data: [] })
  assert.equal(state.unGzipCalls.length, 0)
})

test('INIT2-09/24: unknown extension falls back from plain read to gzip, and isJSON=false forces gzip', async() => {
  const { tools, state } = createToolsHarness({
    readFile: async(path) => path.startsWith('/cache/tempFile-') ? '{"type":"playList_v2","data":[]}' : 'GZIP-BYTES',
    unGzipFile: async() => {},
  })
  assert.deepEqual(plain(await tools.handleReadFile('content://downloads/42')), { type: 'playList_v2', data: [] })
  assert.equal(state.unGzipCalls.length, 1)
  const { tools: tools2, state: state2 } = createToolsHarness({
    readFile: async(path) => path.startsWith('/cache/tempFile-') ? '{"type":"playList_v2","data":[]}' : 'GZIP-BYTES',
    unGzipFile: async() => {},
  })
  assert.deepEqual(plain(await tools2.handleReadFile('content://downloads/42', false)), { type: 'playList_v2', data: [] })
  assert.equal(state2.unGzipCalls.length, 1)
})

test('CU2-07: confirmDialog reports busy via onBusy and does not treat auto-cancel as a choice', async() => {
  const { tools, state } = createToolsHarness({ alertResult: 'busy' })
  let busy = false
  const result = await tools.confirmDialog({ title: 't', message: 'm', onBusy: () => { busy = true } })
  assert.equal(result, false)
  assert.equal(busy, true)
  assert.equal(state.alerts[0].busyValue, 'busy')
  const tipResult = await tools.tipDialog({ title: 't', message: 'm' })
  assert.equal(tipResult, 'busy')
  assert.equal(state.alerts[1].busyValue, 'busy')
})

test('CU2-07: showAlert auto-cancel returns the caller busyValue, and tipDialog does not resolve as confirm', async() => {
  const alert = loadTs('src/utils/alert.ts', {
    'react-native': { Alert: { alert() {} } },
    'react-native-navigation': { Navigation: { showOverlay: async() => {} } },
    '@/navigation/screenNames': { ALERT_DIALOG: 'alert' },
    '@/theme': { getThemePageColor: () => '#000' },
    '@/store/setting/state': { __esModule: true, default: { setting: { 'theme.style': 'translucent', 'theme.dynamicColor': false, 'theme.dynamicColorSource': 'cover' } } },
    '@/store/common/state': { __esModule: true, default: { themeSeed: null } },
    '@/utils/modalLayer': { getTopModalLayer: () => null, isModalLayerActive: () => false, subscribeModalLayer: () => {} },
    '@/utils/pressPoint': { getLastPressPoint: () => null },
  })
  alert.subscribeAlertHost(() => {})
  const first = alert.showAlert({ title: 'a', message: 'a', actions: [{ text: 'ok', value: 'ok' }], cancelValue: 'cancel' })
  const second = alert.showAlert({ title: 'b', message: 'b', actions: [{ text: 'ok', value: 'ok' }], cancelValue: 'confirm', busyValue: 'busy' })
  assert.equal(await second, 'busy')
  alert.resolveModalAlert(alert.getPendingAlert().token, 'ok')
  assert.equal(await first, 'ok')
})

// ---------------------------------------------------------------------------
// windowSizeTools.ts
// ---------------------------------------------------------------------------

test('INIT2-32: windowSizeTools.init falls back to Dimensions when native size fails', async() => {
  const tools = loadTs('src/utils/windowSizeTools.ts', {
    'react-native': { Dimensions: { get: () => ({ width: 360, height: 800, scale: 2 }) } },
    './nativeModules/utils': { getWindowSize: async() => { throw new Error('native missing') } },
  }, { console: { warn() {}, error() {} } })
  const size = await tools.windowSizeTools.init()
  assert.deepEqual(plain(size), { width: 360, height: 800 })
  assert.deepEqual(plain(tools.windowSizeTools.getSize()), { width: 360, height: 800 })
})

test('CU2-32: unsubscribing a listener during dispatch does not skip the next listener', () => {
  const tools = loadTs('src/utils/windowSizeTools.ts', {
    'react-native': { Dimensions: { get: () => ({ width: 360, height: 800, scale: 2 }) } },
    './nativeModules/utils': { getWindowSize: async() => ({ width: 360, height: 800 }) },
  }, { console: { warn() {}, error() {} } })
  const calls = []
  let removeSecond = null
  tools.windowSizeTools.onSizeChanged(() => { calls.push('first'); removeSecond?.() })
  removeSecond = tools.windowSizeTools.onSizeChanged(() => { calls.push('second') })
  tools.windowSizeTools.onSizeChanged(() => { calls.push('third') })
  tools.windowSizeTools.setWindowSize(400, 700)
  assert.deepEqual(calls, ['first', 'third'])
})

// ---------------------------------------------------------------------------
// utils/request.js
// ---------------------------------------------------------------------------

test('CU2-34: cancelHttp reports cancellation, not a timeout', async() => {
  const requestMsg = { timeout: '请求超时', cancelRequest: '取消http请求', unachievable: '接口暂时无法访问', notConnectNetwork: '无法连接到服务器' }
  class FakeAbortController {
    constructor() {
      this.signal = { aborted: false, _reject: null }
    }
    abort() {
      this.signal.aborted = true
      this.signal._reject?.(new Error('Aborted'))
    }
  }
  const fetchMock = (url, options) => new Promise((resolve, reject) => {
    options.signal._reject = reject
    if (options.signal.aborted) reject(new Error('Aborted'))
  })
  const request = loadTs('src/utils/request.js', {
    'react-native-background-timer': { __esModule: true, default: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) } },
    './message': { requestMsg },
    './musicSdk/options': { bHh: '' },
    pako: { deflateRaw: () => Buffer.from('') },
  }, {
    fetch: fetchMock,
    AbortController: FakeAbortController,
    console: { log() {}, warn() {}, error() {} },
  })
  const req = request.httpFetch('https://example.com/test')
  req.cancelHttp()
  await assert.rejects(() => req.promise, err => err.message === requestMsg.cancelRequest)
})

// ---------------------------------------------------------------------------
// utils/lrcTools.ts
// ---------------------------------------------------------------------------

test('CU2-37: a 4-digit millisecond fraction no longer creates a bogus extra timestamp', () => {
  const lrc = loadTs('src/utils/lrcTools.ts')
  const result = lrc.buildLyrics({
    lyric: '[00:01.1234]Hello\n[00:05.000]World',
    tlyric: '[00:01.1234]你好\n[00:04.000]额外\n[00:05.000]世界',
  }, true, false)
  assert.match(result, /\[00:01\.1234\]你好/)
  assert.match(result, /\[00:05\.000\]世界/)
  // There is no 4.000s line in the main lyric; the bogus "4" label used to keep it.
  assert.doesNotMatch(result, /\[00:04\.000\]额外/)
})

// ---------------------------------------------------------------------------
// syncSourceList.ts
// ---------------------------------------------------------------------------

test('CU2-13: syncSourceList rejects a list without sourceListId instead of silently succeeding', async() => {
  const sync = loadTs('src/core/syncSourceList.ts', {
    '@/utils/data': { setListUpdateTime: async() => {} },
    './list': { overwriteListMusics: async() => {}, setFetchingListStatus: async() => {} },
    '@/core/songlist': { getListDetailAll: async() => [] },
    '@/core/leaderboard': { getListDetailAll: async() => [] },
    '@/store/list/state': { __esModule: true, default: { userList: [{ id: 'l1', name: 'L', source: 'kw' }] } },
  })
  await assert.rejects(() => sync.default({ id: 'l1', name: 'L', source: 'kw' }), /sync source info missing/)
})

// ---------------------------------------------------------------------------
// Backup allData pure validation
// ---------------------------------------------------------------------------

const defaultSetting = loadTs('src/config/defaultSetting.ts').default
const allData = loadTs('src/screens/Home/Views/Setting/settings/Backup/allData.ts', { '@/config/defaultSetting': defaultSetting })
const makeBackup = (overrides = {}) => ({
  type: 'allData_v2',
  setting: {},
  playList: [{ id: 'default', name: 'D', list: [{ id: 'kw_1', name: 'A', singer: '', source: 'kw', meta: { _qualitys: {} } }] }],
  ...overrides,
})

test('CU2-09: list ids must be non-empty strings/numbers; object ids are rejected', () => {
  assert.throws(() => allData.parseAllDataBackup(makeBackup({ playList: [{ id: { a: 1 }, name: 'D', list: [] }] })), /valid "id"/)
  assert.throws(() => allData.parseAllDataBackup(makeBackup({ playList: [{ id: true, name: 'D', list: [] }] })), /valid "id"/)
  assert.equal(allData.parseAllDataBackup(makeBackup({ playList: [{ id: 123, name: 'D', list: [] }] })).playList[0].id, 123)
})

test('CU2-15: online meta.qualitys must be an array when present', () => {
  const bad = makeBackup({ playList: [{ id: 'default', name: 'D', list: [{ id: 'kw_1', name: 'A', singer: '', source: 'kw', meta: { _qualitys: {}, qualitys: {} } }] }] })
  assert.throws(() => allData.parseAllDataBackup(bad), /qualitys/)
  // Missing meta.songId is repaired later from the id rather than rejected.
  assert.doesNotThrow(() => allData.parseAllDataBackup(makeBackup()))
})

test('CU2-35: duplicate userApi ids are rejected at parse time', () => {
  const backup = makeBackup({ userApi: [
    { id: 'user_api_x', name: 'A', script: '/* x */' },
    { id: 'user_api_x', name: 'B', script: '/* y */' },
  ] })
  assert.throws(() => allData.parseAllDataBackup(backup), /duplicate userApi id/)
})

test('CU2-17: xm is not accepted as a built-in active source; an unknown value keeps the current source', () => {
  assert.equal(allData.resolveImportedApiSource('xm', 'user_api_local', []), 'user_api_local')
  assert.equal(allData.resolveImportedApiSource('kw', 'user_api_local', []), 'kw')
})

// ---------------------------------------------------------------------------
// Backup actions (list import validation / part import / deeplink isJSON)
// ---------------------------------------------------------------------------

function createActionsHarness(overrides = {}) {
  const calls = []
  const state = {
    userList: [],
    readFileData: null,
    readFileCalls: [],
    overwritten: null,
  }
  const listState = {
    defaultList: { id: 'default', name: 'D' },
    loveList: { id: 'love', name: 'L' },
    userList: state.userList,
    allList: [],
    tempListMeta: { id: '' },
  }
  const syncAllList = () => {
    listState.userList = state.userList
    listState.allList = [listState.defaultList, listState.loveList, ...state.userList]
  }
  syncAllList()
  const mocks = {
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' } },
    '@/config/migrateSetting': { __esModule: true, default: setting => ({ ...setting }) },
    '@/core/apiSource': { setApiSource() {} },
    '@/core/common': { setLanguage() {}, updateSetting() {} },
    '@/core/list': {
      getListMusics: async() => [],
      overwriteListFull: async(data) => { calls.push(['overwriteListFull', plain(data)]) },
      overwriteList: async(data) => { calls.push(['overwriteList', plain(data)]); state.overwritten = plain(data) },
      overwriteListMusics: async() => {},
      createList: async(info) => { calls.push(['createList', plain(info)]); state.userList = [...state.userList, { id: info.id, name: info.name }]; syncAllList() },
    },
    '@/core/userApi': { setUserApiList() {} },
    '@/utils': utils,
    '@/utils/data': { getUserApiList: async() => [], getUserApiScript: async() => '', importUserApiList: async() => ({ list: [], added: 0, updated: 0 }) },
    '@/utils/log': { log: { error() {}, warn() {}, info() {} } },
    '@/utils/tools': {
      confirmDialog: async(options) => {
        calls.push(['confirmDialog', plain(options)])
        if (overrides.busy) {
          options.onBusy?.()
          return false
        }
        return overrides.confirm ?? true
      },
      handleReadFile: async(path, isJSON) => { state.readFileCalls.push([path, isJSON]); if (overrides.readFileError) throw overrides.readFileError; return overrides.readFileData ?? state.readFileData },
      handleSaveFile: async() => {},
      showImportTip: type => calls.push(['showImportTip', type]),
      toast: message => calls.push(['toast', message]),
    },
    '@/store/list/state': listState,
    '@/store/setting/state': { setting: {} },
    './allData': allData,
  }
  const actions = loadTs('src/screens/Home/Views/Setting/settings/Backup/actions.ts', mocks, { i18n: { t: key => `t:${key}` } })
  return { actions, state, calls, listState }
}

test('CU2-05: playList_v2 with a missing list name fails honestly and writes nothing', async() => {
  const h = createActionsHarness({ readFileData: { type: 'playList_v2', data: [{ id: 'userlist_x', list: [] }] } })
  await h.actions.handleImportList('/tmp/missing-name.lxmc')
  const toasts = h.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.includes('t:setting_backup_part_import_list_tip_error'))
  assert.equal(toasts.includes('t:setting_backup_part_import_list_tip_success'), false)
  assert.equal(h.calls.some(call => call[0] === 'overwriteListFull'), false)
})

test('CU2-05: playList_v2 with a missing list id fails instead of writing @list__undefined', async() => {
  const h = createActionsHarness({ readFileData: { type: 'playList_v2', data: [{ name: 'NoId', list: [] }] } })
  await h.actions.handleImportList('/tmp/missing-id.lxmc')
  assert.equal(h.calls.some(call => call[0] === 'overwriteListFull'), false)
  assert.ok(h.calls.some(call => call[0] === 'toast' && call[1] === 't:setting_backup_part_import_list_tip_error'))
})

test('CU2-03: single-list import rejects a local song without meta/filePath', async() => {
  const h = createActionsHarness({ readFileData: { type: 'playList_v2', data: [{ id: 'userlist_x', name: 'Bad', list: [{ id: 'local:/music/a.mp3', name: 'No Meta', source: 'local' }] }] } })
  await h.actions.handleImportList('/tmp/local-no-meta.lxmc')
  assert.equal(h.calls.some(call => call[0] === 'overwriteListFull'), false)
  assert.ok(h.calls.some(call => call[0] === 'toast' && call[1] === 't:setting_backup_part_import_list_tip_error'))
})

test('CU2-16: legacy playList import rejects a list without id', async() => {
  const h = createActionsHarness({ readFileData: { type: 'playList', data: [{ name: 'NoId', list: [{ songmid: '1', name: 'A', singer: '', source: 'kw', types: [], _types: {} }] }] } })
  await h.actions.handleImportList('/tmp/old-no-id.lxmc')
  assert.equal(h.calls.some(call => call[0] === 'overwriteListFull'), false)
  assert.ok(h.calls.some(call => call[0] === 'toast' && call[1] === 't:setting_backup_part_import_list_tip_error'))
})

test('CU2-06/10: part import with a numeric id confirms overwrite and preserves sync metadata', async() => {
  const h = createActionsHarness({ confirm: true })
  h.state.userList = [{ id: '123', name: 'Existing', source: 'kw', sourceListId: '456', locationUpdateTime: 111 }]
  h.listState.allList = [h.listState.defaultList, h.listState.loveList, ...h.state.userList]
  await h.actions.handleImportListPart({ id: 123, name: 'Part', list: [{ id: 'kw_1', name: 'A', singer: '', source: 'kw', meta: { _qualitys: {} } }] })
  assert.ok(h.calls.some(call => call[0] === 'confirmDialog'))
  assert.equal(h.calls.some(call => call[0] === 'createList'), false)
  assert.equal(h.state.overwritten.id, '123')
  assert.equal(h.state.overwritten.name, 'Existing')
  assert.equal(h.state.overwritten.source, 'kw')
  assert.equal(h.state.overwritten.sourceListId, '456')
  assert.equal(h.state.overwritten.locationUpdateTime, 111)
})

test('CU2-06: part import with a missing name is rejected', async() => {
  const h = createActionsHarness({ confirm: true })
  await h.actions.handleImportListPart({ id: 'userlist_x', list: [] })
  assert.equal(h.calls.some(call => call[0] === 'createList'), false)
  assert.ok(h.calls.some(call => call[0] === 'toast' && call[1] === 't:setting_backup_part_import_list_tip_error'))
})

test('CU2-07: part import aborts when the overwrite confirmation was skipped as busy', async() => {
  const h = createActionsHarness({ busy: true })
  h.state.userList = [{ id: 'userlist_1', name: 'Mine', locationUpdateTime: null }]
  h.listState.allList = [h.listState.defaultList, h.listState.loveList, ...h.state.userList]
  await h.actions.handleImportListPart({ id: 'userlist_1', name: 'Part', list: [] })
  assert.equal(h.calls.some(call => call[0] === 'createList'), false)
  assert.equal(h.calls.some(call => call[0] === 'overwriteList'), false)
})

test('CU2-39/INIT2-09: deeplink import passes the .json hint and rethrows list import failures', async() => {
  const validList = { type: 'playList_v2', data: [{ id: 'userlist_x', name: 'Mine', list: [] }] }
  const h = createActionsHarness({ readFileData: validList })
  await h.actions.handleImportLxmcFile('content://media/external/documents/123', 'backup.json')
  assert.equal(h.state.readFileCalls[0][0], 'content://media/external/documents/123')
  assert.equal(h.state.readFileCalls[0][1], true)
  assert.ok(h.calls.some(call => call[0] === 'overwriteListFull'))

  const bad = createActionsHarness({ readFileData: { type: 'playList_v2', data: [{ id: 'userlist_x', name: 'Bad', list: [{ id: 'local:/a.mp3', name: 'No Meta', source: 'local' }] }] } })
  await assert.rejects(() => bad.actions.handleImportLxmcFile('content://media/external/documents/456', 'bad.json'), /./)
  assert.ok(bad.calls.some(call => call[0] === 'toast' && call[1] === 't:setting_backup_part_import_list_tip_error'))
})
