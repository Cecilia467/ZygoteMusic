/**
 * INIT2 audit fixes: startup/init, custom API source switching, deeplink and
 * navigation lifecycle regressions.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadTs, esmDefault, esm, deferred, flush } = require('./flows-a-helpers.cjs')

const ROOT = path.resolve(__dirname, '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const plain = value => JSON.parse(JSON.stringify(value))

test('INIT2-05: only real pages count as foreground screens, overlays are ignored', () => {
  const names = loadTs('src/navigation/screenNames.ts')
  for (const name of [names.HOME_SCREEN, names.PLAY_DETAIL_SCREEN, names.SONGLIST_DETAIL_SCREEN, names.COMMENT_SCREEN]) {
    assert.equal(names.isForegroundScreenName(name), true, name)
  }
  assert.equal(names.isForegroundScreenName(names.PACT_MODAL), false)
  assert.equal(names.isForegroundScreenName(names.ALERT_DIALOG), false)
  assert.equal(names.isForegroundScreenName(undefined), false)
  // Overlays pause the wallpaper via the motion overlay counter instead.
  assert.match(read('src/navigation/components/PactModal.tsx'), /addMotionOverlay/)
  assert.match(read('src/navigation/components/AlertDialog.tsx'), /addMotionOverlay/)
})

test('INIT2-06: repeated push of the same page is ignored while the first is in flight', async() => {
  const calls = []
  const rafs = []
  const mod = loadTs('src/navigation/navigation.ts', {
    'react-native-navigation': esm({
      Navigation: {
        setRoot: async() => {},
        push: (componentId, options) => {
          calls.push([componentId, options?.component?.name])
          return Promise.resolve('ok')
        },
      },
    }),
    '@/theme': { getThemePageColor: () => '#000000' },
    '@/config/constant': { NAV_SHEAR_NATIVE_IDS: { songlistDetail_title: 'songlistDetail_title' } },
    '@/utils/windowSizeTools': { windowSizeTools: { getSize: () => ({ width: 400, height: 800 }) } },
    '@/store/setting/state': esmDefault({ setting: { 'theme.style': 'translucent', 'theme.dynamicColor': false, 'theme.dynamicColorSource': 'cover' } }),
    '@/store/common/state': esmDefault({ themeSeed: null }),
    './screenNames': loadTs('src/navigation/screenNames.ts'),
  }, {
    console: { log() {}, warn() {}, error() {} },
    requestAnimationFrame: callback => { rafs.push(callback); return rafs.length },
    // Keep the minimum-hold timer pending for the duration of this test.
    setTimeout: () => 1,
  })
  mod.pushPlayDetailScreen('home-1')
  mod.pushPlayDetailScreen('home-1')
  assert.equal(rafs.length, 1, 'both clicks should share one scheduled frame')
  rafs.shift()()
  await flush()
  assert.equal(calls.length, 1, 'duplicate push must be suppressed')
  assert.equal(calls[0][1], 'lxm.PlayDetailScreen')
})

test('INIT2-26/27: pop/popTo/dismissOverlay rejections are caught and duplicate pops are ignored', async() => {
  const pops = []
  const warnings = []
  const mod = loadTs('src/navigation/utils.ts', {
    'react-native-navigation': esm({
      Navigation: {
        pop: compId => { pops.push(compId); return new Promise(resolve => setTimeout(resolve, 5)) },
        popToRoot: async() => { throw new Error('root gone') },
        popTo: async() => { throw new Error('target gone') },
        dismissOverlay: async() => { throw new Error('overlay gone') },
        showOverlay: async() => { throw new Error('show failed') },
      },
    }),
    './screenNames': loadTs('src/navigation/screenNames.ts'),
  }, { console: { log() {}, warn: (...args) => warnings.push(args), error() {} } })
  await Promise.all([mod.pop('c1'), mod.pop('c1')])
  assert.deepEqual(pops, ['c1'])
  await mod.dismissOverlay('o1')
  await mod.popToRoot('c1')
  await mod.popTo('c1')
  mod.showPactModal()
  await flush()
  assert.ok(warnings.length >= 4)
})

test('INIT2-02: failed user source init falls back to the builtin source and unblocks playback waiters', async() => {
  const settingState = { setting: { 'common.apiSource': '' } }
  const lx = { qualityList: {}, apis: {}, apiInitPromise: [Promise.resolve(false), true, () => {}] }
  const warnings = []
  const consoleMock = { log() {}, warn: (...args) => warnings.push(args), error() {} }
  const apiSource = loadTs('src/core/apiSource.ts', {
    '@/utils/musicSdk': esmDefault({ supportQuality: { kw: { kw: ['128k'] } } }),
    './common': { updateSetting: patch => Object.assign(settingState.setting, patch) },
    '@/store/setting/state': esmDefault(settingState),
    './userApi': { destroyUserApi() {}, setUserApi: async() => {} },
    '@/utils/musicSdk/api-source-info': esmDefault([{ id: 'kw', disabled: false }]),
  }, { lx, state_event: { apiSourceUpdated() {} }, requestAnimationFrame: fn => fn(), setTimeout, clearTimeout, console: consoleMock })

  let onAction
  const tips = []
  const statuses = []
  const initUserApi = loadTs('src/core/init/userApi/index.ts', {
    '@/utils/nativeModules/userApi': { onScriptAction: handler => { onAction = handler }, sendAction() {}, loadScript() {}, destroy() {} },
    '@/core/userApi': {
      log: { info() {}, warn() {}, error() {} },
      setUserApiList() {},
      setUserApiStatus: (status, message) => { statuses.push([status, message]) },
    },
    '@/store/setting/state': esmDefault(settingState),
    'react-native-background-timer': esmDefault({ setTimeout: () => 1, clearTimeout() {} }),
    './request': { fetchData: () => ({ request: Promise.resolve(), abort() {} }) },
    '@/utils/data': { getUserApiList: async() => [{ id: 'user_api_a', name: 'A' }] },
    '@/utils/tools': { confirmDialog: async() => false, openUrl: async() => {}, tipDialog: async options => { tips.push(options) } },
    '@/core/apiSource': apiSource,
  }, { lx, i18n: { t: key => key }, console: consoleMock, setTimeout, clearTimeout, setImmediate })

  await initUserApi.default(settingState.setting)
  apiSource.setApiSource('user_api_a')
  assert.equal(settingState.setting['common.apiSource'], 'user_api_a')
  assert.equal(lx.apiInitPromise[1], false)

  onAction({ action: 'init', data: { id: 'user_api_a', status: false, errorMessage: 'boom', info: { id: 'user_api_a', name: 'A' } } })
  await flush()
  assert.equal(settingState.setting['common.apiSource'], 'kw', 'failed custom source must fall back to builtin')
  assert.deepEqual(Object.keys(lx.qualityList), ['kw'])
  assert.equal(lx.apiInitPromise[1], true)
  assert.equal(await lx.apiInitPromise[0], true)
  assert.equal(tips.length, 1)
  assert.equal(warnings.length, 0)
})

test('INIT2-36: init success without any playable source is treated as failure and falls back', async() => {
  const settingState = { setting: { 'common.apiSource': '' } }
  const lx = { qualityList: {}, apis: {}, apiInitPromise: [Promise.resolve(false), true, () => {}] }
  const consoleMock = { log() {}, warn() {}, error() {} }
  const apiSource = loadTs('src/core/apiSource.ts', {
    '@/utils/musicSdk': esmDefault({ supportQuality: { kw: { kw: ['128k'] } } }),
    './common': { updateSetting: patch => Object.assign(settingState.setting, patch) },
    '@/store/setting/state': esmDefault(settingState),
    './userApi': { destroyUserApi() {}, setUserApi: async() => {} },
    '@/utils/musicSdk/api-source-info': esmDefault([{ id: 'kw', disabled: false }]),
  }, { lx, state_event: { apiSourceUpdated() {} }, requestAnimationFrame: fn => fn(), setTimeout, clearTimeout, console: consoleMock })

  let onAction
  const tips = []
  const initUserApi = loadTs('src/core/init/userApi/index.ts', {
    '@/utils/nativeModules/userApi': { onScriptAction: handler => { onAction = handler }, sendAction() {}, loadScript() {}, destroy() {} },
    '@/core/userApi': { log: { info() {}, warn() {}, error() {} }, setUserApiList() {}, setUserApiStatus() {} },
    '@/store/setting/state': esmDefault(settingState),
    'react-native-background-timer': esmDefault({ setTimeout: () => 1, clearTimeout() {} }),
    './request': { fetchData: () => ({ request: Promise.resolve(), abort() {} }) },
    '@/utils/data': { getUserApiList: async() => [{ id: 'user_api_a', name: 'A' }] },
    '@/utils/tools': { confirmDialog: async() => false, openUrl: async() => {}, tipDialog: async options => { tips.push(options) } },
    '@/core/apiSource': apiSource,
  }, { lx, i18n: { t: key => key }, console: consoleMock, setTimeout, clearTimeout, setImmediate })

  await initUserApi.default(settingState.setting)
  apiSource.setApiSource('user_api_a')
  onAction({ action: 'init', data: { id: 'user_api_a', status: true, info: { id: 'user_api_a', name: 'A', sources: {} } } })
  await flush()
  assert.equal(settingState.setting['common.apiSource'], 'kw')
  assert.equal(lx.apiInitPromise[1], true)
  assert.equal(await lx.apiInitPromise[0], true)
  assert.equal(tips.length, 1)
  assert.match(tips[0].message, /No usable music source declared/)
})

test('INIT2-14: late failure after the current source already settled is ignored', async() => {
  const settingState = { setting: { 'common.apiSource': 'user_api_a' } }
  const lx = { qualityList: {}, apis: {}, apiInitPromise: [Promise.resolve(true), true, () => {}] }
  const consoleMock = { log() {}, warn() {}, error() {} }
  let onAction
  const tips = []
  const statuses = []
  const apiSource = loadTs('src/core/apiSource.ts', {
    '@/utils/musicSdk': esmDefault({ supportQuality: { kw: { kw: ['128k'] } } }),
    './common': { updateSetting() {} },
    '@/store/setting/state': esmDefault(settingState),
    './userApi': { destroyUserApi() {}, setUserApi: async() => {} },
    '@/utils/musicSdk/api-source-info': esmDefault([{ id: 'kw', disabled: false }]),
  }, { lx, state_event: { apiSourceUpdated() {} }, requestAnimationFrame: fn => fn(), setTimeout, clearTimeout, console: consoleMock })
  const initUserApi = loadTs('src/core/init/userApi/index.ts', {
    '@/utils/nativeModules/userApi': { onScriptAction: handler => { onAction = handler }, sendAction() {}, loadScript() {}, destroy() {} },
    '@/core/userApi': { log: { info() {}, warn() {}, error() {} }, setUserApiList() {}, setUserApiStatus: (s, m) => statuses.push([s, m]) },
    '@/store/setting/state': esmDefault(settingState),
    'react-native-background-timer': esmDefault({ setTimeout: () => 1, clearTimeout() {} }),
    './request': { fetchData: () => ({ request: Promise.resolve(), abort() {} }) },
    '@/utils/data': { getUserApiList: async() => [] },
    '@/utils/tools': { confirmDialog: async() => false, openUrl: async() => {}, tipDialog: async options => { tips.push(options) } },
    '@/core/apiSource': apiSource,
  }, { lx, i18n: { t: key => key }, console: consoleMock, setTimeout, clearTimeout, setImmediate })
  await initUserApi.default(settingState.setting)
  onAction({ action: 'init', data: { id: 'user_api_a', status: false, errorMessage: 'late', info: { id: 'user_api_a', name: 'A' } } })
  await flush()
  assert.equal(tips.length, 0, 'late failure must not show an error dialog for a settled source')
  assert.equal(statuses.length, 0)
})

test('INIT2-03: out-of-order script loads cannot replace the latest selected user source', async() => {
  const loads = []
  const storeState = { list: [{ id: 'user_api_a', name: 'A' }, { id: 'user_api_b', name: 'B' }] }
  const pending = { a: deferred(), b: deferred() }
  const globals = {
    lx: { qualityList: {}, apis: {}, apiInitPromise: [Promise.resolve(false), true, () => {}] },
    state_event: { apiSourceUpdated() {} },
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    setImmediate,
    requestAnimationFrame: fn => fn(),
  }
  const coreUserApi = loadTs('src/core/userApi.ts', {
    '@/store/userApi': { action: { setStatus() {}, setUserApiList() {}, addUserApi() {}, setUserApiAllowShowUpdateAlert() {} }, state: storeState },
    '@/utils/data': {
      addUserApi() {},
      getUserApiScript: id => id === 'user_api_a' ? pending.a.promise : pending.b.promise,
      removeUserApi: async() => {},
      setUserApiAllowShowUpdateAlert: async() => {},
    },
    '@/utils/nativeModules/userApi': { destroy() {}, loadScript: info => loads.push(info.id) },
    '@/utils/log': { log: { info() {}, warn() {}, error() {} } },
  }, globals)
  const settingState = { setting: { 'common.apiSource': '' } }
  const apiSource = loadTs('src/core/apiSource.ts', {
    '@/utils/musicSdk': esmDefault({ supportQuality: { kw: { kw: ['128k'] } } }),
    './common': { updateSetting: patch => Object.assign(settingState.setting, patch) },
    '@/store/setting/state': esmDefault(settingState),
    './userApi': { destroyUserApi() {}, setUserApi: id => coreUserApi.setUserApi(id) },
    '@/utils/musicSdk/api-source-info': esmDefault([{ id: 'kw', disabled: false }]),
  }, globals)
  apiSource.setApiSource('user_api_a')
  apiSource.setApiSource('user_api_b')
  // B's storage read finishes first, A's stale read arrives later.
  pending.b.resolve('script B')
  await flush()
  pending.a.resolve('script A')
  await flush()
  assert.equal(settingState.setting['common.apiSource'], 'user_api_b')
  assert.deepEqual(loads, ['user_api_b'], 'stale source A must not be loaded after switching to B')
  assert.equal(globals.lx.apiInitPromise[1], false, 'B is still waiting for its init event')
})

test('INIT2-03: switching to builtin invalidates a pending user script load', async() => {
  const loads = []
  const storeState = { list: [{ id: 'user_api_a', name: 'A' }] }
  const pending = deferred()
  const globals = {
    lx: { qualityList: {}, apis: {}, apiInitPromise: [Promise.resolve(false), true, () => {}] },
    state_event: { apiSourceUpdated() {} },
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    setImmediate,
    requestAnimationFrame: fn => fn(),
  }
  const coreUserApi = loadTs('src/core/userApi.ts', {
    '@/store/userApi': { action: { setStatus() {}, setUserApiList() {}, addUserApi() {}, setUserApiAllowShowUpdateAlert() {} }, state: storeState },
    '@/utils/data': { addUserApi() {}, getUserApiScript: () => pending.promise, removeUserApi: async() => {}, setUserApiAllowShowUpdateAlert: async() => {} },
    '@/utils/nativeModules/userApi': { destroy() {}, loadScript: info => loads.push(info.id) },
    '@/utils/log': { log: { info() {}, warn() {}, error() {} } },
  }, globals)
  const settingState = { setting: { 'common.apiSource': '' } }
  const apiSource = loadTs('src/core/apiSource.ts', {
    '@/utils/musicSdk': esmDefault({ supportQuality: { kw: { kw: ['128k'] } } }),
    './common': { updateSetting: patch => Object.assign(settingState.setting, patch) },
    '@/store/setting/state': esmDefault(settingState),
    './userApi': { destroyUserApi: () => coreUserApi.destroyUserApi(), setUserApi: id => coreUserApi.setUserApi(id) },
    '@/utils/musicSdk/api-source-info': esmDefault([{ id: 'kw', disabled: false }]),
  }, globals)
  apiSource.setApiSource('user_api_a')
  apiSource.setApiSource('kw')
  pending.resolve('script A')
  await flush()
  assert.equal(settingState.setting['common.apiSource'], 'kw')
  assert.deepEqual(loads, [], 'script must not be loaded after switching to builtin')
})

test('INIT2-08/17: deeplink query values keep "?" and protocol scheme is case-insensitive', async() => {
  const calls = []
  const mod = loadTs('src/core/init/deeplink/index.ts', {
    'react-native': { Platform: { OS: 'web' }, Linking: { addEventListener() {}, getInitialURL: async() => null } },
    './utils': { errorDialog: message => calls.push(['error', message]) },
    './musicAction': { handleMusicAction: async(action, params) => calls.push(['music', action, params]) },
    './playerAction': { handlePlayerAction: async action => calls.push(['player', action]) },
    './songlistAction': { handleSonglistAction: async(action, params) => calls.push(['songlist', action, params]) },
    '@/utils/fs': { extname: name => name.lastIndexOf('.') > 0 ? name.substring(name.lastIndexOf('.') + 1) : '', stat: async() => { throw new Error('no file') } },
    './fileAction': { handleFileLXMCAction: async() => {}, handleFileJSAction: async() => {}, handleFileMusicAction: async() => {} },
    './launch': loadTs('src/core/init/deeplink/launch.ts'),
  }, { console: { log() {}, warn() {}, error() {} } })
  await mod.handleLinkAction('lxmusic://songlist/play?source=kw&url=https://example.com/list?id=123')
  assert.deepEqual(plain(calls[0]), ['songlist', 'play', { paths: [], source: 'kw', url: 'https://example.com/list?id=123' }])
  calls.length = 0
  await mod.handleLinkAction('LXMUSIC://player/play')
  assert.deepEqual(calls, [['player', 'play']])
})

test('INIT2-16: playSonglist no longer double-decodes already decoded links', async() => {
  const ids = []
  const mod = loadTs('src/core/init/deeplink/playSonglist.ts', {
    '@/config/constant': { LIST_IDS: { TEMP: 'temp' } },
    '@/core/list': { setTempList: async() => {} },
    '@/core/player/player': { playList: async() => {} },
    '@/core/songlist': {
      getListDetail: async(id) => { ids.push(id); return { list: [] } },
      getListDetailAll: async() => [],
    },
    '@/store/list/state': esmDefault({ tempListMeta: { id: '' } }),
  }, { console: { log() {}, warn() {}, error() {} } })
  await mod.playSonglist('kw', 'https://example.com/list/100%')
  assert.deepEqual(ids, ['https://example.com/list/100%'])
})

test('INIT2-18: searchPlay splits on the last dash and keeps the rest of the title', () => {
  const mod = loadTs('src/core/init/deeplink/musicAction.js', {
    '@/utils': { decodeName: value => value, toNewMusicInfo: value => value },
    './utils': { dataVerify: () => ({}), qualityFilter: () => [] },
    '@/store/player/state': esmDefault({}),
    '@/config/constant': { LIST_IDS: { PLAY_LATER: null } },
    '@/core/player/player': { playNext() {} },
    '@/core/music/utils': { getOtherSource: async() => [] },
    '@/core/player/tempPlayList': { addTempPlayList() {} },
  }, { console: { log() {}, warn() {}, error() {} } })
  assert.deepEqual(plain(mod.splitSearchName('A - B - C')), { name: 'A - B', singer: 'C' })
  assert.deepEqual(plain(mod.splitSearchName('A-B')), { name: 'A', singer: 'B' })
  assert.deepEqual(plain(mod.splitSearchName('NoDash')), { name: 'NoDash', singer: '' })
})

test('INIT2-19/35: file open handles audio extensions without mimeType and null display names', async() => {
  const calls = []
  const statResults = {
    'content://provider/document/msf%3A1': { name: null, path: 'content://provider/document/msf%3A1', mimeType: 'audio/mpeg' },
    'content://provider/document/ape': { name: 'a.ape', path: 'content://provider/document/ape', mimeType: 'application/octet-stream' },
    'content://provider/document/m4a': { name: 'a.m4a', path: 'content://provider/document/m4a', mimeType: 'application/octet-stream' },
  }
  const mod = loadTs('src/core/init/deeplink/index.ts', {
    'react-native': { Platform: { OS: 'web' }, Linking: { addEventListener() {}, getInitialURL: async() => null } },
    './utils': { errorDialog: message => calls.push(['error', message]) },
    './musicAction': { handleMusicAction: async() => {} },
    './playerAction': { handlePlayerAction: async() => {} },
    './songlistAction': { handleSonglistAction: async() => {} },
    '@/utils/fs': {
      extname: name => name.lastIndexOf('.') > 0 ? name.substring(name.lastIndexOf('.') + 1) : '',
      stat: async link => statResults[link],
    },
    './fileAction': {
      handleFileLXMCAction: async file => calls.push(['lxmc', file.name, file.path]),
      handleFileJSAction: async file => calls.push(['js', file.name, file.path]),
      handleFileMusicAction: async file => calls.push(['music', file.name, file.path]),
    },
    './launch': loadTs('src/core/init/deeplink/launch.ts'),
  }, { console: { log() {}, warn() {}, error() {} } })
  await mod.handleFileAction('content://provider/document/msf%3A1')
  await mod.handleFileAction('content://provider/document/ape')
  await mod.handleFileAction('content://provider/document/m4a')
  assert.deepEqual(calls, [
    ['music', '', 'content://provider/document/msf%3A1'],
    ['music', 'a.ape', 'content://provider/document/ape'],
    ['music', 'a.m4a', 'content://provider/document/m4a'],
  ])
})

test('INIT2-15: initDeeplink retries after a transient listener failure without duplicating listeners', async() => {
  let addCalls = 0
  let listener = null
  const calls = []
  const mod = loadTs('src/core/init/deeplink/index.ts', {
    'react-native': {
      Platform: { OS: 'android' },
      Linking: {
        addEventListener: (type, callback) => {
          addCalls++
          if (addCalls === 1) throw new Error('bridge not ready')
          listener = callback
          return { remove() {} }
        },
        getInitialURL: async() => 'lxmusic://player/play',
      },
    },
    './utils': { errorDialog: message => calls.push(['error', message]) },
    './musicAction': { handleMusicAction: async() => {} },
    './playerAction': { handlePlayerAction: async action => calls.push(['player', action]) },
    './songlistAction': { handleSonglistAction: async() => {} },
    '@/utils/fs': { extname: () => '', stat: async() => { throw new Error('no file') } },
    './fileAction': { handleFileLXMCAction: async() => {}, handleFileJSAction: async() => {}, handleFileMusicAction: async() => {} },
    './launch': loadTs('src/core/init/deeplink/launch.ts'),
  }, { console: { log() {}, warn() {}, error() {} } })
  await mod.initDeeplink()
  assert.equal(calls.some(call => call[0] === 'player'), false)
  await mod.initDeeplink()
  await flush()
  assert.equal(addCalls, 2)
  assert.deepEqual(calls.filter(call => call[0] === 'player'), [['player', 'play']])
  assert.equal(typeof listener, 'function')
})

test('INIT2-31: device language probe failure falls back to English instead of aborting init', async() => {
  const languages = []
  const updates = []
  const mod = loadTs('src/core/init/i18n.ts', {
    '@/lang/i18n': { createI18n: () => ({ availableLocales: ['zh_cn', 'zh_tw', 'en_us'] }) },
    '@/utils/tools': { getDeviceLanguage: async() => { throw new Error('locale bridge failed') } },
    '@/core/common': { setLanguage: locale => languages.push(locale), updateSetting: patch => updates.push(patch) },
  }, { console: { log() {}, warn() {}, error() {} } })
  await mod.default({ 'common.langId': null })
  assert.deepEqual(languages, ['en_us'])
  assert.deepEqual(plain(updates), [{ 'common.langId': 'en_us' }])
})

test('INIT2-13: dataInit tolerates corrupt user/dislike lists and still initializes downloads', async() => {
  const calls = []
  const warnings = []
  const mod = loadTs('src/core/init/dataInit.ts', {
    '@/utils/musicSdk': { init: () => Promise.reject(new Error('sdk init failed')) },
    '@/core/list': { getUserLists: async() => { throw new Error('user list corrupt') }, setUserList: () => calls.push('setUserList') },
    '../common': { setNavActiveId: id => calls.push(['nav', id]) },
    '@/utils/bootLog': { bootLog() {} },
    '@/core/dislikeList': { getDislikeInfo: async() => { throw new Error('dislike corrupt') }, setDislikeInfo: () => calls.push('setDislikeInfo') },
    '@/utils/fs': { readDir: async() => { throw new Error('ENOENT') }, unlink: async() => true },
    '@/utils/tools': { TEMP_FILE_PATH: 'tmp:' },
    '@/core/download': { initDownloadList: async() => calls.push('initDownloadList') },
    '@/utils/log': { log: { warn: (...args) => warnings.push(args), error() {} } },
  }, { console: { log() {}, warn() {}, error() {} } })
  await mod.default({})
  assert.ok(calls.includes('initDownloadList'))
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'nav' && call[1] === 'nav_search'))
  assert.equal(calls.includes('setUserList'), false)
  assert.equal(calls.includes('setDislikeInfo'), false)
  assert.ok(warnings.length >= 2)
})

test('INIT2-29: regLaunchedEvent deduplicates handlers and returns an unsubscribe function', async() => {
  let launchCallback = null
  const mod = loadTs('src/navigation/regLaunchedEvent.ts', {
    'react-native-navigation': {
      Navigation: { events: () => ({ registerAppLaunchedListener: callback => { launchCallback = callback } }) },
    },
  }, { setImmediate })
  mod.listenLaunchEvent()
  let calls = 0
  const handler = () => { calls++ }
  const off1 = mod.onAppLaunched(handler)
  const off2 = mod.onAppLaunched(handler)
  launchCallback()
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 1, 'the same handler must not run twice')
  off1()
  off2()
})

test('INIT2-25: useKeyboard reads the initial visible state when mounted with the IME already open', () => {
  const mod = loadTs('src/utils/hooks/useKeyboard.js', {
    react: { useEffect() {}, useState(value) { return [typeof value === 'function' ? value() : value, () => {}] } },
    'react-native': {
      Keyboard: {
        isVisible: () => true,
        metrics: () => ({ height: 312 }),
        addListener: () => ({ remove() {} }),
      },
    },
  }, { console: { log() {}, warn() {}, error() {} } })
  assert.deepEqual(plain(mod.readKeyboardState()), { shown: true, height: 312 })
})

test('INIT2-22/34/27: picker temp isolation, source removal error handling and overlay motion wiring', () => {
  const picker = read('src/utils/hooks/useSystemPicker.ts')
  assert.match(picker, /pick-\$\{Date\.now\(\)\}/)
  assert.match(picker, /toPath: pickDir/)
  const removeSource = read('src/screens/Home/Views/Setting/settings/Basic/UserApiEditModal/List.tsx')
  assert.match(removeSource, /removeUserApi\(\[id\]\)\.then\(/)
  assert.match(removeSource, /\.catch\(\(err: any\) =>/)
  assert.doesNotMatch(removeSource, /removeUserApi\(\[id\]\)\.finally/)
  const dataInit = read('src/core/init/dataInit.ts')
  assert.match(dataInit, /clearTempDir/)
  assert.match(dataInit, /readDir\(path\)/)
})

test('INIT2-13/29: concurrent init() calls share one run and failed steps do not abort startup', async() => {
  let initSettingCalls = 0
  let themeCalls = 0
  let dataCalls = 0
  let restoreCalls = 0
  const lx = { fontSize: 1, restorePlayInfo: { listId: 'default', index: 0 } }
  const settingState = { setting: { 'common.isAgreePact': true, 'common.apiSource': '' } }
  const mod = loadTs('src/core/init/index.ts', {
    '@/core/common': {
      initSetting: async() => { initSettingCalls++; throw new Error('setting corrupt') },
      showPactModal: () => {},
    },
    '@/plugins/player/service': esmDefault(() => {}),
    './theme': esmDefault(async() => { themeCalls++; throw new Error('theme failed') }),
    './i18n': esmDefault(async() => {}),
    './userApi': esmDefault(async() => {}),
    './player': esmDefault(async() => {}),
    './player/playInfo': esmDefault(async() => { restoreCalls++; throw new Error('restore failed') }),
    './dataInit': esmDefault(async() => { dataCalls++; throw new Error('data failed') }),
    './common': esmDefault(async() => {}),
    './dynamicColor': esmDefault(async() => {}),
    './deeplink': { initDeeplink: async() => {} },
    '@/core/apiSource': { setApiSource: () => {} },
    '@/store/common/action': esmDefault({ setFontSize() {} }),
    '@/store/setting/state': esmDefault(settingState),
    '@/utils/bootLog': { bootLog() {} },
  }, { lx, console: { log() {}, warn() {}, error() {} } })
  const [first, second] = await Promise.all([mod.default(), mod.default()])
  assert.equal(typeof first, 'function')
  assert.equal(first, second)
  assert.equal(initSettingCalls, 1)
  assert.equal(themeCalls, 1)
  assert.equal(dataCalls, 1)
  assert.equal(restoreCalls, 1)
  assert.equal(lx.restorePlayInfo, null, 'failed restore must clear the restore marker')
})

test('INIT2-33: local fallback survives metadata search failure and extensionless file names', async() => {
  const otherSourceCalls = []
  const mod = loadTs('src/core/music/local.ts', {
    '@/utils/data': { saveLyric: async() => {}, saveMusicUrl: async() => {} },
    '@/core/list': { updateListMusics: async() => {} },
    './utils': {
      buildLyricInfo: async value => value,
      getCachedLyricInfo: async() => null,
      getOnlineOtherSourceLyricByLocal: async() => { throw new Error('no lyric') },
      getOnlineOtherSourceLyricInfo: async() => { throw new Error('no lyric') },
      getOnlineOtherSourceMusicUrl: async({ musicInfos }) => ({
        url: 'https://audio.example/song',
        quality: '128k',
        musicInfo: musicInfos[0],
        isFromCache: true,
      }),
      getOnlineOtherSourceMusicUrlByLocal: async() => { throw new Error('no local api') },
      getOnlineOtherSourcePicByLocal: async() => { throw new Error('no pic') },
      getOnlineOtherSourcePicUrl: async() => { throw new Error('no pic') },
      getOtherSource: async(info, isRefresh) => {
        otherSourceCalls.push([info.name, info.singer, isRefresh])
        if (otherSourceCalls.length === 1) throw new Error('metadata search failed')
        return [{ id: 'kw_1', source: 'kw', name: info.name, singer: '', meta: {} }]
      },
    },
    '@/utils/music': { getLocalFilePath: async() => '' },
    '@/utils/localMediaMetadata': { readLyric: async() => null, readPic: async() => null },
    '@/utils/fs': { stat: async() => ({ name: 'Song' }) },
  }, { console: { log() {}, warn() {}, error() {} } })
  const musicInfo = {
    id: '/music/Song',
    name: 'Wrong',
    singer: '',
    source: 'local',
    interval: null,
    meta: { filePath: '/music/Song', songId: '/music/Song', picUrl: '', ext: '' },
  }
  const url = await mod.getMusicUrl({ musicInfo, isRefresh: false, allowToggleSource: true, onToggleSource: () => {} })
  assert.equal(url, 'https://audio.example/song')
  assert.deepEqual(otherSourceCalls.map(call => [call[0], call[1]]), [['Wrong', ''], ['Song', '']])
})
