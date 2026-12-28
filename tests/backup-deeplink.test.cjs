// Unit tests for U-4 (All data backup/restore), U-9 (About runtime info) and
// U-5 (UWP launch/deep-link JS handling). Pure helpers are tested directly;
// actions/deeplink are transpiled with mocked native/storage modules.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const src = path.resolve(__dirname, '../src')

function load(file, imports = {}, globals = {}) {
  const filename = path.join(src, file)
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText
  const exports = {}
  const module = { exports }
  const context = {
    exports,
    module,
    require: name => {
      if (Object.hasOwn(imports, name)) return imports[name]
      throw new Error(`unexpected import: ${name}`)
    },
    console,
    setTimeout,
    clearTimeout,
    ...globals,
  }
  context.global = context
  context.globalThis = context
  vm.runInNewContext(code, context, { filename })
  return module.exports
}

const plain = value => JSON.parse(JSON.stringify(value))
const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const t = (key, vals) => {
  let text = `t:${key}`
  if (vals) {
    for (const [name, value] of Object.entries(vals)) {
      const placeholder = `{${name}}`
      if (text.includes(placeholder)) text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(value))
      else text += ` ${name}=${String(value)}`
    }
  }
  return text
}

// ---------------------------------------------------------------------------
// allData pure helpers
// ---------------------------------------------------------------------------

const defaultSettingMock = {
  version: '2.1',
  'common.isAgreePact': false,
  'common.langId': null,
  'common.apiSource': '',
  'common.safeAreaTop': 0,
  'theme.dynamicBg': false,
  'player.playQuality': '128k',
  'player.volume': 1,
  'download.maxDownloadNum': 3,
  'list.isShowSource': true,
}

const allData = load('screens/Home/Views/Setting/settings/Backup/allData.ts', {
  '@/config/defaultSetting': defaultSettingMock,
})

const v2Music = { id: 'kw_1', name: 'Song', singer: 'A', source: 'kw', meta: { _qualitys: { '128k': { size: '1M' } } } }
const localMusic = { id: 'local:/a.mp3', name: 'Local', singer: '', source: 'local', meta: { filePath: '/a.mp3' } }
const userScript = '/*\n * @name Test Source\n * @version 1.0.0\n */\nmodule.exports = {}'
const validV2 = {
  type: 'allData_v2',
  setting: { 'theme.dynamicBg': true, 'common.apiSource': 'user_api_a', 'common.isAgreePact': false },
  playList: [
    { id: 'default', name: '试听列表', list: [v2Music] },
    { id: 'love', name: '我的收藏', list: [] },
    { id: 'userlist_1', name: 'Mine', list: [localMusic] },
  ],
  userApi: [
    { id: 'user_api_a', name: 'Test Source', description: 'd', author: 'me', homepage: '', version: '1.0.0', allowShowUpdateAlert: true, script: userScript },
  ],
}

test('allData: parses a valid allData_v2 backup with lists, settings and custom sources', () => {
  const parsed = allData.parseAllDataBackup(validV2)
  assert.equal(parsed.type, 'allData_v2')
  assert.equal(parsed.playList.length, 3)
  assert.equal(parsed.userApi.length, 1)
  assert.equal(parsed.userApi[0].script, userScript)
  assert.equal(parsed.userApi[0].name, 'Test Source')
  assert.equal(parsed.rawSetting['theme.dynamicBg'], true)
  assert.deepEqual(plain(allData.getAllDataImportCounts(parsed)), { listCount: 3, sourceCount: 1 })
})

test('allData: desktop allData_v2 without userApi is accepted', () => {
  const desktop = { type: 'allData_v2', setting: { 'player.volume': 0.5 }, playList: [{ id: 'default', name: '试听列表', list: [] }] }
  const parsed = allData.parseAllDataBackup(desktop)
  assert.equal(parsed.userApi.length, 0)
  assert.deepEqual(plain(allData.getAllDataImportCounts(parsed)), { listCount: 1, sourceCount: 0 })
})

test('allData: legacy allData with defaultList and playList is accepted', () => {
  const oldMusic = { songmid: '123', name: 'Old', singer: 'A', source: 'kw', types: [], _types: { '128k': { size: '1M' } } }
  const legacy = {
    type: 'allData',
    setting: { version: '1.0.0', 'player.volume': 0.4 },
    defaultList: { id: 'default', name: '试听列表', list: [oldMusic] },
    playList: [{ id: 'love', name: '我的收藏', list: [oldMusic] }],
  }
  const parsed = allData.parseAllDataBackup(legacy)
  assert.equal(parsed.type, 'allData')
  assert.equal(parsed.defaultList.list.length, 1)
  assert.equal(parsed.playList.length, 1)
  assert.equal(parsed.userApi.length, 0)
  assert.deepEqual(plain(allData.getAllDataImportCounts(parsed)), { listCount: 2, sourceCount: 0 })
})

test('allData: rejects incomplete or corrupted backups with a clear error', () => {
  assert.throws(() => allData.parseAllDataBackup(null), /not an object/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'playList_v2' }), /unsupported backup type/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', playList: [] }), /"setting"/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {} }), /"playList" must be an array/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {}, playList: [{ name: 'no id', list: [] }] }), /missing a valid "id"/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {}, playList: [{ id: 'default', list: [] }] }), /missing a valid "name"/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {}, playList: [{ id: 'default', name: '试听列表', list: 'nope' }] }), /"list" array/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {}, playList: [{ id: 'default', name: '试听列表', list: [{ id: 'kw_1', name: 'x', source: 'kw' }] }] }), /"meta"/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {}, playList: [{ id: 'default', name: '试听列表', list: [{ id: 'kw_1', name: 'x', source: 'kw', meta: {} }] }] }), /meta\._qualitys/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {}, playList: [], userApi: {} }), /"userApi" must be an array/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {}, playList: [], userApi: [{ name: 'no script' }] }), /script is missing/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData_v2', setting: {}, playList: [], userApi: [{ script: 'not a source' }] }), /not a valid custom source script/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData', setting: {}, defaultList: { list: 'x' } }), /defaultList\.list/)
  assert.throws(() => allData.parseAllDataBackup({ type: 'allData', setting: {}, playList: [] }), /missing or empty/)
})

test('allData: sanitize keeps only known primitive settings, preserves pact flag and drops bad values', () => {
  const raw = {
    version: '9.9',
    'common.isAgreePact': false,
    'common.langId': 'en_us',
    'common.apiSource': 'user_api_a',
    'common.safeAreaTop': 12,
    'theme.dynamicBg': true,
    'player.volume': 0.6,
    'player.playQuality': 123,
    'download.maxDownloadNum': 'many',
    'list.isShowSource': false,
    'unknown.futureKey': 'ignored',
    'player.isS2t': undefined,
  }
  const sanitized = allData.sanitizeAllDataSetting(raw)
  assert.deepEqual(plain(sanitized), {
    'common.langId': 'en_us',
    'common.apiSource': 'user_api_a',
    'common.safeAreaTop': 12,
    'theme.dynamicBg': true,
    'player.volume': 0.6,
    'list.isShowSource': false,
  })
  assert.equal(Object.hasOwn(sanitized, 'version'), false)
  assert.equal(Object.hasOwn(sanitized, 'common.isAgreePact'), false)
  assert.equal(Object.hasOwn(sanitized, 'unknown.futureKey'), false)
})

test('allData: sanitize rejects unknown locales, null locales and non-finite numbers', () => {
  assert.deepEqual(plain(allData.sanitizeAllDataSetting({ 'common.langId': 'xx_yy' })), {})
  assert.deepEqual(plain(allData.sanitizeAllDataSetting({ 'common.langId': null })), {})
  assert.deepEqual(plain(allData.sanitizeAllDataSetting({ 'common.langId': 'zh_tw' })), { 'common.langId': 'zh_tw' })
  assert.deepEqual(plain(allData.sanitizeAllDataSetting({ 'player.volume': NaN })), {})
  assert.deepEqual(plain(allData.sanitizeAllDataSetting({ 'player.volume': Infinity })), {})
  assert.deepEqual(plain(allData.sanitizeAllDataSetting('not an object')), {})
  assert.deepEqual(plain(allData.sanitizeAllDataSetting({ 'player.volume': 2 }, { defaults: { 'player.volume': 1 } })), { 'player.volume': 2 })
})

test('allData: resolveImportedApiSource accepts built-ins/restored sources and keeps local otherwise', () => {
  assert.equal(allData.resolveImportedApiSource('kw', 'user_api_local', []), 'kw')
  assert.equal(allData.resolveImportedApiSource('user_api_imported', 'user_api_local', ['user_api_imported']), 'user_api_imported')
  assert.equal(allData.resolveImportedApiSource('user_api_missing', 'user_api_local', ['user_api_imported']), 'user_api_local')
  assert.equal(allData.resolveImportedApiSource('', 'user_api_local', ['user_api_imported']), 'user_api_local')
  assert.equal(allData.resolveImportedApiSource(undefined, 'kw', []), 'kw')
  assert.equal(allData.resolveImportedApiSource('  kw  ', 'user_api_local', []), 'kw')
  assert.equal(allData.resolveImportedApiSource(123, 'kw', []), 'kw')
})

// ---------------------------------------------------------------------------
// UWP launch normalisation
// ---------------------------------------------------------------------------

const launch = load('core/init/deeplink/launch.ts')

test('launch: file URIs are decoded into filesystem paths', () => {
  assert.equal(launch.fileUriToPath('file:///C:/Music/My%20Song.mp3'), 'C:/Music/My Song.mp3')
  assert.equal(launch.fileUriToPath('file:///c:/Users/a/List.LXMC'), 'c:/Users/a/List.LXMC')
  assert.equal(launch.fileUriToPath('file://localhost/C:/Docs/a.js'), 'C:/Docs/a.js')
  assert.equal(launch.fileUriToPath('file:///storage/emulated/0/Music/a.mp3'), '/storage/emulated/0/Music/a.mp3')
  assert.equal(launch.fileUriToPath('local:/music/a.mp3'), 'local:/music/a.mp3')
  assert.equal(launch.fileUriToPath('C:\\Music\\a b.mp3'), 'C:\\Music\\a b.mp3')
})

test('launch: protocol and file activation items map to the right target', () => {
  assert.deepEqual(plain(launch.launchItemToTarget({ kind: 'protocol', uri: 'lxmusic://player/togglePlay' })), { kind: 'url', value: 'lxmusic://player/togglePlay' })
  assert.deepEqual(plain(launch.launchItemToTarget({ kind: 'protocol', uri: 'xyplayer://songlist/play/kw/abc' })), { kind: 'url', value: 'xyplayer://songlist/play/kw/abc' })
  // filePath wins over the (possibly percent-encoded) file URI
  assert.deepEqual(plain(launch.launchItemToTarget({ kind: 'file', uri: 'file:///C:/Music/My%20Song.mp3', filePath: 'C:\\Music\\My Song.mp3' })), { kind: 'file', value: 'C:\\Music\\My Song.mp3' })
  // URI-only file activation is decoded
  assert.deepEqual(plain(launch.launchItemToTarget({ kind: 'file', uri: 'file:///C:/Docs/My%20List.LXMC' })), { kind: 'file', value: 'C:/Docs/My List.LXMC' })
  // Native file activations also carry a FutureAccessList handle; prefer it for fs access
  // while keeping the original path as the de-duplication identity.
  assert.deepEqual(
    plain(launch.launchItemToTarget({ kind: 'file', uri: 'file:///C:/Music/My%20Song.mp3', filePath: 'C:\\Music\\My Song.mp3', handle: 'pick:abc123' })),
    { kind: 'file', value: 'pick:abc123', key: 'file:C:/Music/My Song.mp3' },
  )
  assert.equal(
    launch.getLaunchTargetKey(launch.launchItemToTarget({ kind: 'file', uri: 'file:///C:/Music/My%20Song.mp3', filePath: 'C:\\Music\\My Song.mp3', handle: 'pick:abc123' })),
    launch.getLaunchTargetKey(launch.launchItemToTarget({ kind: 'file', uri: 'file:///C:/Music/My%20Song.mp3' })),
  )
  // toast / launch kinds only act on an explicit supported uri/filePath
  assert.equal(launch.launchItemToTarget({ kind: 'toast', argument: 'show' }), null)
  assert.equal(launch.launchItemToTarget({ kind: 'launch', argument: '--debug' }), null)
  assert.deepEqual(plain(launch.launchItemToTarget({ kind: 'launch', uri: 'lxmusic://player/play' })), { kind: 'url', value: 'lxmusic://player/play' })
  assert.deepEqual(plain(launch.launchItemToTarget({ kind: 'toast', filePath: 'C:\\Music\\a.flac' })), { kind: 'file', value: 'C:\\Music\\a.flac' })
  assert.equal(launch.launchItemToTarget(null), null)
  assert.equal(launch.launchItemToTarget({ kind: 'protocol', uri: 'https://example.com' }), null)
})

test('launch: raw URLs and launch arguments are only accepted when they are real targets', () => {
  assert.deepEqual(plain(launch.launchUrlToTarget('lxmusic://music/play?data=%7B%7D')), { kind: 'url', value: 'lxmusic://music/play?data=%7B%7D' })
  assert.deepEqual(plain(launch.launchUrlToTarget('file:///C:/Docs/DATA.JSON')), { kind: 'file', value: 'C:/Docs/DATA.JSON' })
  assert.equal(launch.launchUrlToTarget('https://example.com/a.mp3'), null)
  assert.equal(launch.launchUrlToTarget('ms-appx-web:///index.html'), null)

  assert.deepEqual(plain(launch.launchArgumentsToTarget('lxmusic://player/play')), { kind: 'url', value: 'lxmusic://player/play' })
  assert.deepEqual(plain(launch.launchArgumentsToTarget('file:///C:/Docs/a.lxmc')), { kind: 'file', value: 'C:/Docs/a.lxmc' })
  assert.deepEqual(plain(launch.launchArgumentsToTarget('C:\\Music\\SONG.MP3')), { kind: 'file', value: 'C:\\Music\\SONG.MP3' })
  assert.deepEqual(plain(launch.launchArgumentsToTarget('local:/userApi/test.js')), { kind: 'file', value: 'local:/userApi/test.js' })
  assert.equal(launch.launchArgumentsToTarget('--debug'), null)
  assert.equal(launch.launchArgumentsToTarget('show'), null)
  assert.equal(launch.launchArgumentsToTarget(''), null)
  assert.equal(launch.launchArgumentsToTarget(undefined), null)
})

test('launch: target keys are stable', () => {
  assert.equal(launch.getLaunchTargetKey({ kind: 'url', value: 'lxmusic://player/play' }), 'url:lxmusic://player/play')
  assert.equal(launch.getLaunchTargetKey({ kind: 'file', value: 'C:/a.mp3' }), 'file:C:/a.mp3')
})

// ---------------------------------------------------------------------------
// About runtime info
// ---------------------------------------------------------------------------

const runtimeInfo = load('screens/Home/Views/Setting/settings/About/runtimeInfo.ts')

test('About: UWP platform comes from app.info device family/os/arch', () => {
  assert.equal(runtimeInfo.formatUwpPlatform({ deviceFamily: 'Windows.Desktop', osVersion: '10.0.19045.0', arch: 'X64' }), 'Windows Desktop · 10.0.19045.0 · X64')
  assert.equal(runtimeInfo.formatUwpPlatform({ deviceFamily: 'Windows.Mobile', osVersion: '10.0.15063.0', arch: 'ARM' }), 'Windows Mobile · 10.0.15063.0 · ARM')
  assert.equal(runtimeInfo.formatUwpPlatform({ isMobile: true, arch: 'x64' }), 'Windows Mobile · x64')
  assert.equal(runtimeInfo.formatUwpPlatform({ isDesktop: true, version: '1.0.0.7' }), 'Windows Desktop')
  assert.equal(runtimeInfo.formatUwpPlatform(null), 'Windows (UWP)')
})

test('About: UWP version uses app.info version, not Android metadata', () => {
  assert.equal(runtimeInfo.formatUwpVersion({ version: '1.0.0.7' }), '1.0.0.7')
  assert.equal(runtimeInfo.formatUwpVersion({ version: '1.0.0.8', hostVersion: '1.0.0.7' }), '1.0.0.8')
  assert.equal(runtimeInfo.formatUwpVersion({ hostVersion: '1.0.0.7' }), '1.0.0.7')
  assert.equal(runtimeInfo.formatUwpVersion({}), '')
  assert.equal(runtimeInfo.formatUwpVersion(null), '')
})

test('About: loadAppInfo reads app.info through the bridge and rejects when the bridge fails', async () => {
  const requests = []
  const viaRequest = await runtimeInfo.loadAppInfo({
    request: async (method, params, options) => {
      requests.push([method, params, options])
      return { version: '1.0.0.7', deviceFamily: 'Windows.Desktop', osVersion: '10.0.19045.0', arch: 'X64' }
    },
  })
  assert.equal(viaRequest.version, '1.0.0.7')
  assert.equal(requests[0][0], 'app.info')
  assert.equal(requests[0][2].timeoutMs, 8000)

  const viaApp = await runtimeInfo.loadAppInfo({ app: { info: async () => ({ version: '1.0.0.9' }) } })
  assert.equal(viaApp.version, '1.0.0.9')

  assert.equal(await runtimeInfo.loadAppInfo(null), null)
  // Plain browser: the shim facade exists but has no native transport.
  assert.equal(await runtimeInfo.loadAppInfo({ available: false, request: async () => { throw new Error('UNAVAILABLE') } }), null)
  // Real UWP host: available === true goes through the RPC.
  const availableInfo = await runtimeInfo.loadAppInfo({ available: true, request: async () => ({ version: '1.0.0.7' }) })
  assert.equal(availableInfo.version, '1.0.0.7')
  await assert.rejects(() => runtimeInfo.loadAppInfo({ request: async () => { throw new Error('boom') } }), /boom/)
  await assert.rejects(() => runtimeInfo.loadAppInfo({}), /not available/)
})

// ---------------------------------------------------------------------------
// Backup actions (export/import orchestration, honest errors)
// ---------------------------------------------------------------------------

const allDataMock = allData

function createActionsHarness(overrides = {}) {
  const calls = []
  const state = {
    setting: {
      version: '2.1',
      'common.isAgreePact': true,
      'common.langId': 'zh_cn',
      'common.apiSource': 'user_api_local',
      'common.safeAreaTop': 0,
      'theme.dynamicBg': false,
      'player.playQuality': '128k',
      'player.volume': 0.5,
      'download.maxDownloadNum': 3,
      'list.isShowSource': true,
    },
    lists: {
      default: [{ id: 'kw_old', name: 'Old Default', singer: 'A', source: 'kw', meta: { _qualitys: {} } }],
      love: [],
      userlist_1: [{ id: 'kw_old2', name: 'Old Mine', singer: 'B', source: 'kw', meta: { _qualitys: {} } }],
    },
    userList: [{ id: 'userlist_1', name: 'Mine' }],
    userApis: [
      { id: 'user_api_local', name: 'Local Source', description: 'local', author: 'me', homepage: '', version: '1.0.0', allowShowUpdateAlert: true },
    ],
    scripts: { user_api_local: '/*\n * @name Local Source\n */\nlocal()' },
    savedFile: null,
    readFileData: null,
    appliedApiSource: null,
    lastSettingPatch: null,
    errorDialog: null,
  }
  const globalObject = {
    i18n: {
      t,
      locale: 'zh_cn',
      availableLocales: ['zh_cn', 'zh_tw', 'en_us'],
    },
  }

  const listState = {
    defaultList: { id: 'default', name: '试听列表' },
    loveList: { id: 'love', name: '我的收藏' },
    userList: state.userList,
    allList: [],
    tempListMeta: { id: '' },
  }
  const syncAllList = () => {
    listState.userList = state.userList
    listState.allList = [listState.defaultList, listState.loveList, ...state.userList]
  }
  syncAllList()
  const settingState = { setting: state.setting }

  const mocks = {
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' } },
    '@/config/migrateSetting': setting => ({ ...setting }),
    '@/core/apiSource': {
      setApiSource: id => {
        calls.push(['setApiSource', id])
        state.appliedApiSource = id
        if (state.setting['common.apiSource'] !== id) state.setting['common.apiSource'] = id
      },
    },
    '@/core/common': {
      updateSetting: partial => {
        calls.push(['updateSetting', plain(partial)])
        state.lastSettingPatch = plain(partial)
        Object.assign(state.setting, partial)
      },
      setLanguage: lang => {
        calls.push(['setLanguage', lang])
        state.setting['common.langId'] = lang
        globalObject.i18n.locale = lang
      },
    },
    '@/core/list': {
      getListMusics: async id => state.lists[id] ?? [],
      overwriteListFull: async data => {
        calls.push(['overwriteListFull', { defaultCount: data.defaultList.length, loveCount: data.loveList.length, userList: data.userList.map(l => ({ id: l.id, name: l.name })) }])
        state.lists.default = data.defaultList
        state.lists.love = data.loveList
        state.userList = data.userList.map(l => ({ id: l.id, name: l.name, source: l.source, sourceListId: l.sourceListId, locationUpdateTime: l.locationUpdateTime }))
        for (const list of data.userList) state.lists[list.id] = list.list
        syncAllList()
      },
      overwriteListMusics: async (id, musics) => {
        calls.push(['overwriteListMusics', id, musics.length])
        state.lists[id] = musics
      },
      overwriteList: async () => { calls.push(['overwriteList']) },
      createList: async info => {
        calls.push(['createList', info.id, info.name, info.list.length])
        state.userList = [...state.userList, { id: info.id, name: info.name }]
        state.lists[info.id] = info.list
        syncAllList()
      },
    },
    '@/core/userApi': {
      setUserApiList: list => {
        calls.push(['setUserApiList', list.map(api => api.id)])
      },
    },
    '@/utils': {
      filterMusicList: list => list.filter(item => item && item.id && item.name),
      fixNewMusicInfoQuality: item => item,
      toNewMusicInfo: item => {
        const meta = item.meta ?? (item.source === 'local'
          ? { filePath: item.filePath ?? item.songmid ?? '' }
          : { _qualitys: item._types ?? {}, qualitys: item.types ?? [] })
        return item.id ? { ...item, meta } : { ...item, id: `${item.source}_${item.songmid}`, meta }
      },
    },
    '@/utils/data': {
      getUserApiList: async () => state.userApis.map(api => ({ ...api })),
      getUserApiScript: async id => state.scripts[id] ?? '',
      importUserApiList: async items => {
        calls.push(['importUserApiList', items.map(item => item.id)])
        if (overrides.importUserApiError) throw overrides.importUserApiError
        const current = state.userApis.map(api => ({ ...api }))
        let added = 0
        let updated = 0
        for (const item of items) {
          const info = {
            id: item.id || `user_api_generated_${current.length + added}`,
            name: item.name || 'unnamed',
            description: item.description || '',
            author: item.author || '',
            homepage: item.homepage || '',
            version: item.version || '',
            allowShowUpdateAlert: item.allowShowUpdateAlert !== false,
          }
          const index = current.findIndex(api => api.id === info.id)
          if (index > -1) {
            current[index] = info
            updated++
          } else {
            current.push(info)
            added++
          }
          state.scripts[info.id] = item.script
        }
        state.userApis = current
        return { list: current.map(api => ({ ...api })), added, updated }
      },
    },
    '@/utils/log': {
      log: {
        error: (...args) => { calls.push(['log.error', args.map(String)]) },
        warn: () => {},
        info: () => {},
      },
    },
    '@/utils/tools': {
      toast: (message, duration) => { calls.push(['toast', message, duration]) },
      handleSaveFile: async (filePath, data) => {
        calls.push(['handleSaveFile', filePath])
        if (overrides.saveFileError) throw overrides.saveFileError
        state.savedFile = { path: filePath, data: plain(data) }
      },
      handleReadFile: async filePath => {
        calls.push(['handleReadFile', filePath])
        if (overrides.readFileError) throw overrides.readFileError
        return overrides.readFileData ?? state.readFileData
      },
      confirmDialog: async options => {
        calls.push(['confirmDialog', plain(options)])
        return overrides.confirm ?? true
      },
      showImportTip: type => { calls.push(['showImportTip', type]) },
    },
    '@/store/list/state': listState,
    '@/store/setting/state': settingState,
    './allData': allDataMock,
  }

  const actions = load('screens/Home/Views/Setting/settings/Backup/actions.ts', mocks, { global: globalObject, ...globalObject })
  return { actions, state, calls, globalObject }
}

function makeBackupFromHarness(harness) {
  const { state } = harness
  return {
    type: 'allData_v2',
    setting: { ...state.setting },
    playList: [
      { id: 'default', name: '试听列表', list: state.lists.default.map(m => ({ ...m })) },
      { id: 'love', name: '我的收藏', list: state.lists.love.map(m => ({ ...m })) },
      ...state.userList.map(list => ({ ...list, list: (state.lists[list.id] ?? []).map(m => ({ ...m })) })),
    ],
    userApi: state.userApis.map(api => ({ ...api, script: state.scripts[api.id] })),
  }
}

test('backup: exportAllData writes lx_all_data.lxmc with settings + all lists + custom sources and scripts', async () => {
  const h = createActionsHarness()
  await h.actions.exportAllData('pick:abc:/')
  assert.equal(h.state.savedFile.path, 'pick:abc:/lx_all_data.lxmc')
  const data = h.state.savedFile.data
  assert.equal(data.type, 'allData_v2')
  assert.equal(data.setting['common.isAgreePact'], true)
  assert.equal(data.setting['common.apiSource'], 'user_api_local')
  assert.equal(data.playList.length, 3)
  assert.deepEqual(data.playList.map(list => list.id), ['default', 'love', 'userlist_1'])
  assert.equal(data.playList[0].list[0].name, 'Old Default')
  assert.equal(data.playList[2].list[0].name, 'Old Mine')
  assert.equal(data.userApi.length, 1)
  assert.equal(data.userApi[0].id, 'user_api_local')
  assert.match(data.userApi[0].script, /Local Source/)
  // A path without a trailing slash is joined with exactly one slash.
  await h.actions.exportAllData('C:\\Backups')
  assert.equal(h.state.savedFile.path, 'C:\\Backups/lx_all_data.lxmc')
})

test('backup: export failures never report success (write error / missing script)', async () => {
  const failing = createActionsHarness({ saveFileError: new Error('disk full') })
  failing.actions.handleExportAllData('pick:abc:/')
  await flush()
  const toasts = failing.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.some(text => text.startsWith('t:setting_backup_all_export_failed')))
  assert.ok(toasts.some(text => text.includes('disk full')))
  assert.equal(toasts.some(text => text.startsWith('t:setting_backup_all_export_success')), false)

  const missing = createActionsHarness()
  delete missing.state.scripts.user_api_local
  await assert.rejects(() => missing.actions.exportAllData('pick:abc:/'), /setting_backup_all_export_source_missing/)
  assert.equal(missing.state.savedFile, null)
  missing.actions.handleExportAllData('pick:abc:/')
  await flush()
  const missingToasts = missing.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(missingToasts.some(text => text.includes('setting_backup_all_export_source_missing')))
  assert.equal(missingToasts.some(text => text.startsWith('t:setting_backup_all_export_success')), false)
})

test('backup: export success toast names the written file', async () => {
  const h = createActionsHarness()
  h.actions.handleExportAllData('pick:abc:/')
  await flush()
  const toasts = h.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.includes('t:setting_backup_all_export_tip'))
  const success = h.calls.find(call => call[0] === 'toast' && call[1].startsWith('t:setting_backup_all_export_success'))
  assert.ok(success)
  assert.match(success[1], /name=lx_all_data\.lxmc/)
})

test('backup: full import restores custom sources, lists and settings, then activates the imported source', async () => {
  const h = createActionsHarness()
  const base = makeBackupFromHarness(h)
  const newDefault = [
    { id: 'kw_new1', name: 'New Default 1', singer: 'A', source: 'kw', meta: { _qualitys: {} } },
    { id: 'kw_new2', name: 'New Default 2', singer: 'B', source: 'kw', meta: { _qualitys: {} } },
  ]
  const newMine = [{ id: 'kw_new3', name: 'New Mine', singer: 'C', source: 'kw', meta: { _qualitys: {} } }]
  const newExtra = [{ id: 'local:/x.mp3', name: 'Local X', singer: '', source: 'local', meta: { filePath: '/x.mp3' } }]
  const backup = {
    type: 'allData_v2',
    setting: {
      ...base.setting,
      'common.isAgreePact': false,
      'common.langId': 'en_us',
      'common.apiSource': 'user_api_imported',
      'theme.dynamicBg': true,
      'player.playQuality': 'flac',
      'player.volume': 0.25,
      'download.maxDownloadNum': 'not-a-number',
      'unknown.future': 'ignored',
      version: '9.9',
    },
    playList: [
      { id: 'default', name: '试听列表', list: newDefault },
      { id: 'love', name: '我的收藏', list: [] },
      { id: 'userlist_1', name: 'Mine', list: newMine },
      { id: 'userlist_2', name: 'Extra', list: newExtra },
    ],
    userApi: [
      { id: 'user_api_local', name: 'Local Source v2', description: 'updated', author: 'me', homepage: '', version: '2.0.0', allowShowUpdateAlert: false, script: '/*\n * @name Local Source v2\n */\nlocalV2()' },
      { id: 'user_api_imported', name: 'Imported Source', description: 'new', author: 'you', homepage: 'https://example.com', version: '1.2.3', allowShowUpdateAlert: true, script: '/*\n * @name Imported Source\n */\nimported()' },
    ],
  }
  h.state.readFileData = backup
  await h.actions.handleImportAllData('temp:/backup.lxmc')

  const names = h.calls.map(call => call[0])
  // confirmation mentions the real counts
  const confirm = h.calls.find(call => call[0] === 'confirmDialog')[1]
  assert.equal(confirm.title, 't:setting_backup_all_import_confirm_title')
  assert.match(confirm.message, /t:setting_backup_all_import_confirm/)
  // sources → lists → settings → active source
  assert.ok(names.indexOf('importUserApiList') > -1)
  assert.ok(names.indexOf('importUserApiList') < names.indexOf('overwriteListFull'))
  assert.ok(names.indexOf('overwriteListFull') < names.indexOf('updateSetting'))
  assert.ok(names.indexOf('updateSetting') < names.indexOf('setApiSource'))

  // custom sources: existing id updated in place, new one appended; scripts persisted
  assert.deepEqual(h.state.userApis.map(api => api.id), ['user_api_local', 'user_api_imported'])
  assert.equal(h.state.userApis[0].name, 'Local Source v2')
  assert.equal(h.state.userApis[0].version, '2.0.0')
  assert.equal(h.state.userApis[0].allowShowUpdateAlert, false)
  assert.match(h.state.scripts.user_api_local, /localV2/)
  assert.match(h.state.scripts.user_api_imported, /imported\(\)/)
  const setUserApiListCall = h.calls.find(call => call[0] === 'setUserApiList')
  assert.deepEqual(plain(Array.from(setUserApiListCall[1])), ['user_api_local', 'user_api_imported'])

  // lists: same-id lists overwritten, new user list appended, local-only lists kept
  assert.deepEqual(h.state.lists.default.map(m => m.id), ['kw_new1', 'kw_new2'])
  assert.deepEqual(h.state.lists.love, [])
  assert.deepEqual(h.state.lists.userlist_1.map(m => m.id), ['kw_new3'])
  assert.deepEqual(h.state.lists.userlist_2.map(m => m.id), ['local:/x.mp3'])
  assert.deepEqual(plain(Array.from(h.state.userList, l => l.id)), ['userlist_1', 'userlist_2'])
  const overwrite = h.calls.find(call => call[0] === 'overwriteListFull')
  assert.deepEqual(plain(overwrite[1]), { defaultCount: 2, loveCount: 0, userList: [{ id: 'userlist_1', name: 'Mine' }, { id: 'userlist_2', name: 'Extra' }] })

  // settings: only known primitive keys; pact flag preserved; bad types/unknown/version dropped
  const patch = h.state.lastSettingPatch
  assert.equal(Object.hasOwn(patch, 'version'), false)
  assert.equal(Object.hasOwn(patch, 'common.isAgreePact'), false)
  assert.equal(Object.hasOwn(patch, 'common.apiSource'), false)
  assert.equal(Object.hasOwn(patch, 'unknown.future'), false)
  assert.equal(Object.hasOwn(patch, 'download.maxDownloadNum'), false)
  assert.equal(patch['theme.dynamicBg'], true)
  assert.equal(patch['player.playQuality'], 'flac')
  assert.equal(patch['player.volume'], 0.25)
  assert.equal(patch['common.langId'], 'en_us')
  assert.equal(h.state.setting['common.isAgreePact'], true)
  // language + active source side effects
  assert.deepEqual(h.calls.find(call => call[0] === 'setLanguage'), ['setLanguage', 'en_us'])
  assert.deepEqual(h.calls.find(call => call[0] === 'setApiSource'), ['setApiSource', 'user_api_imported'])
  assert.equal(h.state.setting['common.apiSource'], 'user_api_imported')
  assert.equal(h.state.appliedApiSource, 'user_api_imported')

  // success toast reports real counts; no failure toast
  const toasts = h.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.some(text => text.startsWith('t:setting_backup_all_import_success')))
  const successToast = toasts.find(text => text.startsWith('t:setting_backup_all_import_success'))
  assert.match(successToast, /listCount=4/)
  assert.match(successToast, /sourceCount=2/)
  assert.equal(toasts.some(text => text.startsWith('t:setting_backup_all_import_failed')), false)
})

test('backup: re-importing the same all-data backup is idempotent (no duplicate lists or sources)', async () => {
  const h = createActionsHarness()
  const backup = makeBackupFromHarness(h)
  backup.playList.push({ id: 'userlist_2', name: 'Extra', list: [] })
  backup.userApi.push({ id: 'user_api_imported', name: 'Imported', description: '', author: '', homepage: '', version: '1', allowShowUpdateAlert: true, script: '/*\n * @name Imported\n */\nimported()' })
  h.state.readFileData = backup
  await h.actions.handleImportAllData('temp:/backup.lxmc')
  await h.actions.handleImportAllData('temp:/backup.lxmc')
  assert.deepEqual(h.state.userApis.map(api => api.id), ['user_api_local', 'user_api_imported'])
  assert.deepEqual(plain(Array.from(h.state.userList, l => l.id)), ['userlist_1', 'userlist_2'])
  const importCalls = h.calls.filter(call => call[0] === 'importUserApiList')
  assert.equal(importCalls.length, 2)
})

test('backup: importing a desktop backup without userApi keeps local sources and local active source', async () => {
  const h = createActionsHarness()
  const desktop = {
    type: 'allData_v2',
    setting: { ...h.state.setting, 'common.apiSource': '', 'theme.dynamicBg': true },
    playList: [{ id: 'default', name: '试听列表', list: [{ id: 'kw_d', name: 'Desktop Song', singer: 'D', source: 'kw', meta: { _qualitys: {} } }] }],
  }
  h.state.readFileData = desktop
  await h.actions.handleImportAllData('temp:/desktop.lxmc')
  assert.equal(h.calls.some(call => call[0] === 'importUserApiList'), false)
  assert.deepEqual(h.state.userApis.map(api => api.id), ['user_api_local'])
  assert.match(h.state.scripts.user_api_local, /Local Source/)
  assert.deepEqual(h.state.lists.default.map(m => m.id), ['kw_d'])
  // local active custom source kept, and reloaded in case its script changed
  assert.equal(h.state.setting['common.apiSource'], 'user_api_local')
  assert.deepEqual(h.calls.find(call => call[0] === 'setApiSource'), ['setApiSource', 'user_api_local'])
  assert.equal(h.state.lastSettingPatch['theme.dynamicBg'], true)
  // no language change requested
  assert.equal(h.calls.some(call => call[0] === 'setLanguage'), false)
})

test('backup: an unknown imported apiSource falls back to the current local source', async () => {
  const h = createActionsHarness()
  const backup = makeBackupFromHarness(h)
  backup.setting['common.apiSource'] = 'user_api_does_not_exist'
  backup.userApi = []
  h.state.readFileData = backup
  await h.actions.handleImportAllData('temp:/backup.lxmc')
  assert.equal(h.state.setting['common.apiSource'], 'user_api_local')
  assert.deepEqual(h.calls.find(call => call[0] === 'setApiSource'), ['setApiSource', 'user_api_local'])
})

test('backup: legacy allData restores default/love lists and settings (migrated), without touching custom sources', async () => {
  const h = createActionsHarness()
  const oldMusic = songmid => ({ songmid, name: `Old ${songmid}`, singer: 'Legacy', source: 'kw', types: [], _types: { '128k': { size: '1M' } } })
  h.state.readFileData = {
    type: 'allData',
    setting: { version: '1.0.0', 'player.volume': 0.3, 'common.isAgreePact': false, 'player.togglePlayMethod': 'listLoop' },
    defaultList: { id: 'default', name: '试听列表', list: [oldMusic('d1'), oldMusic('d2')] },
    playList: [{ id: 'love', name: '我的收藏', list: [oldMusic('l1')] }],
  }
  await h.actions.handleImportAllData('temp:/old-all-data.lxmc')
  assert.equal(h.calls.some(call => call[0] === 'importUserApiList'), false)
  assert.deepEqual(plain(Array.from(h.state.lists.default, m => m.id)), ['kw_d1', 'kw_d2'])
  assert.deepEqual(plain(Array.from(h.state.lists.love, m => m.id)), ['kw_l1'])
  // defaultList goes through overwriteListMusics; playList goes through importOldListData → overwriteListFull.
  const overwriteDefault = h.calls.find(call => call[0] === 'overwriteListMusics')
  assert.equal(overwriteDefault[1], 'default')
  assert.equal(overwriteDefault[2], 2)
  assert.ok(h.calls.find(call => call[0] === 'overwriteListFull'))
  assert.equal(h.state.lastSettingPatch['player.volume'], 0.3)
  assert.equal(Object.hasOwn(h.state.lastSettingPatch, 'common.isAgreePact'), false)
  assert.equal(h.state.setting['common.isAgreePact'], true)
  // Local custom source + its scripts are untouched.
  assert.deepEqual(plain(Array.from(h.state.userApis, api => api.id)), ['user_api_local'])
  assert.match(h.state.scripts.user_api_local, /Local Source/)
  const toasts = h.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.some(text => text.startsWith('t:setting_backup_all_import_success')))
  assert.equal(toasts.some(text => text.startsWith('t:setting_backup_all_import_failed')), false)
})

test('backup: import failures are reported honestly and never show success', async () => {
  // 1. Source import throws: report failure, do not touch lists/settings, no success toast.
  const h1 = createActionsHarness({ importUserApiError: new Error('storage full') })
  const backup1 = makeBackupFromHarness(h1)
  backup1.userApi.push({ id: 'user_api_new', name: 'New', description: '', author: '', homepage: '', version: '1', allowShowUpdateAlert: true, script: '/*\n * @name New\n */\nnew()' })
  h1.state.readFileData = backup1
  await h1.actions.handleImportAllData('temp:/backup.lxmc')
  let toasts = h1.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.some(text => text.startsWith('t:setting_backup_all_import_failed_partial')))
  assert.ok(toasts.some(text => text.includes('storage full')))
  assert.equal(toasts.some(text => text.startsWith('t:setting_backup_all_import_success')), false)
  assert.equal(h1.calls.some(call => call[0] === 'overwriteListFull' || call[0] === 'updateSetting'), false)

  // 2. Malformed backup: rejected before confirmation / any write.
  const h2 = createActionsHarness()
  h2.state.readFileData = { type: 'allData_v2', setting: {}, playList: [{ id: 'default', name: '试听列表', list: [{ id: 'kw_bad', name: 'Bad', source: 'kw' }] }] }
  await h2.actions.handleImportAllData('temp:/bad.lxmc')
  toasts = h2.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.some(text => text.startsWith('t:setting_backup_all_import_failed')))
  assert.ok(toasts.some(text => text.includes('meta')))
  assert.equal(h2.calls.some(call => call[0] === 'confirmDialog' || call[0] === 'overwriteListFull' || call[0] === 'updateSetting'), false)
  assert.equal(toasts.some(text => text.startsWith('t:setting_backup_all_import_success')), false)

  // 3. Read error: failure toast.
  const h3 = createActionsHarness({ readFileError: new Error('ENOENT') })
  await h3.actions.handleImportAllData('temp:/missing.lxmc')
  toasts = h3.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.ok(toasts.some(text => text.startsWith('t:setting_backup_all_import_failed')))
  assert.ok(toasts.some(text => text.includes('ENOENT')))
  assert.equal(h3.calls.some(call => call[0] === 'confirmDialog'), false)

  // 4. User cancels the confirmation: nothing applied, no success toast.
  const h4 = createActionsHarness({ confirm: false })
  h4.state.readFileData = makeBackupFromHarness(h4)
  await h4.actions.handleImportAllData('temp:/backup.lxmc')
  toasts = h4.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.equal(h4.calls.some(call => call[0] === 'overwriteListFull' || call[0] === 'updateSetting' || call[0] === 'importUserApiList'), false)
  assert.equal(toasts.some(text => text.startsWith('t:setting_backup_all_import_success')), false)
})

test('backup: importing a non-all-data file into "All data" shows the right tip and changes nothing', async () => {
  const h = createActionsHarness()
  h.state.readFileData = { type: 'playList_v2', data: [] }
  await h.actions.handleImportAllData('temp:/list.lxmc')
  assert.deepEqual(h.calls.find(call => call[0] === 'showImportTip'), ['showImportTip', 'playList_v2'])
  assert.equal(h.calls.some(call => call[0] === 'confirmDialog' || call[0] === 'overwriteListFull' || call[0] === 'updateSetting'), false)
})

test('backup: list import of an all-data file now points to "All data → Import" instead of silently importing lists only', async () => {
  const h = createActionsHarness()
  h.state.readFileData = makeBackupFromHarness(h)
  h.actions.handleImportList('temp:/all.lxmc')
  await flush()
  await flush()
  assert.deepEqual(h.calls.find(call => call[0] === 'showImportTip'), ['showImportTip', 'allData_v2'])
  assert.equal(h.calls.some(call => call[0] === 'overwriteListFull' || call[0] === 'confirmDialog'), false)
})

test('backup: list import of an unknown file type shows the tip without a false success toast', async () => {
  const h = createActionsHarness()
  h.state.readFileData = { type: 'somethingElse', data: [] }
  h.actions.handleImportList('temp:/weird.lxmc')
  await flush()
  await flush()
  assert.deepEqual(h.calls.find(call => call[0] === 'showImportTip'), ['showImportTip', 'somethingElse'])
  const toasts = h.calls.filter(call => call[0] === 'toast').map(call => call[1])
  assert.equal(toasts.some(text => text.startsWith('t:setting_backup_part_import_list_tip_success')), false)
  assert.equal(h.calls.some(call => call[0] === 'overwriteListFull'), false)
})

test('backup: deeplink import of an all-data .lxmc restores everything (not just lists)', async () => {
  const h = createActionsHarness()
  const backup = makeBackupFromHarness(h)
  backup.setting['theme.dynamicBg'] = true
  backup.userApi.push({ id: 'user_api_imported', name: 'Imported', description: '', author: '', homepage: '', version: '1', allowShowUpdateAlert: true, script: '/*\n * @name Imported\n */\nimported()' })
  h.state.readFileData = backup
  await h.actions.handleImportLxmcFile('C:/Docs/all data.lxmc', 'all data.lxmc')
  assert.equal(h.calls.some(call => call[0] === 'importUserApiList'), true)
  assert.equal(h.calls.some(call => call[0] === 'overwriteListFull'), true)
  assert.equal(h.calls.some(call => call[0] === 'updateSetting'), true)
  assert.equal(h.state.setting['theme.dynamicBg'], true)
  assert.deepEqual(h.state.userApis.map(api => api.id), ['user_api_local', 'user_api_imported'])
})

test('backup: deeplink import of a list backup uses the list flow only', async () => {
  const h = createActionsHarness()
  h.state.readFileData = {
    type: 'playList_v2',
    data: [{ id: 'default', name: '试听列表', list: [{ id: 'kw_dl', name: 'DeepLink Song', singer: 'E', source: 'kw', meta: { _qualitys: {} } }] }],
  }
  await h.actions.handleImportLxmcFile('C:/Docs/list.lxmc', 'list.lxmc')
  await flush()
  await flush()
  assert.equal(h.calls.some(call => call[0] === 'importUserApiList' || call[0] === 'updateSetting'), false)
  assert.deepEqual(h.state.lists.default.map(m => m.id), ['kw_dl'])
})

test('backup: deeplink import of a single-list part file confirms before creating the list', async () => {
  const h = createActionsHarness()
  h.state.readFileData = {
    type: 'playListPart_v2',
    data: { id: 'userlist_part', name: 'Part', list: [{ id: 'kw_part', name: 'Part Song', singer: 'F', source: 'kw', meta: { _qualitys: {} } }] },
  }
  await h.actions.handleImportLxmcFile('C:/Docs/part.lxmc', 'part.lxmc')
  await flush()
  await flush()
  const confirm = h.calls.find(call => call[0] === 'confirmDialog')
  assert.ok(confirm)
  assert.equal(confirm[1].message, 't:deep_link_file_lxmc_confirm_tip name=part.lxmc')
  const create = h.calls.find(call => call[0] === 'createList')
  assert.ok(create)
  assert.deepEqual(create.slice(1), ['userlist_part', 'Part', 1])
})

test('backup: deeplink import of a malformed all-data file rejects with a user-facing error', async () => {
  const h = createActionsHarness()
  h.state.readFileData = { type: 'allData_v2', setting: {}, playList: 'broken' }
  await assert.rejects(() => h.actions.handleImportLxmcFile('C:/Docs/bad.lxmc', 'bad.lxmc'), /setting_backup_all_import_failed/)
  assert.equal(h.calls.some(call => call[0] === 'confirmDialog' || call[0] === 'overwriteListFull'), false)
})

// ---------------------------------------------------------------------------
// data.ts custom-source persistence (real importUserApiList / getUserApiList)
// ---------------------------------------------------------------------------

function createDataHarness() {
  const store = new Map()
  const calls = []
  const prefixes = {
    fontSize: '@font_size',
    playInfo: '@play_info',
    userList: '@user_list',
    listScrollPosition: '@list_scroll_position',
    listUpdateInfo: '@list_update_info',
    ignoreVersion: '@ignore_version',
    ignoreVersionFailTipTimeKey: '@ignore_version_fail_tip_time',
    searchSetting: '@search_setting',
    searchHistoryList: '@search_history_list',
    songListSetting: '@songist_setting',
    leaderboardSetting: '@leaderboard_setting',
    listPrevSelectId: '@list_prev_select_id',
    list: '@list__',
    dislikeList: '@dislike_list',
    userApi: '@user_api__',
    selectedManagedFolder: '@selected_managed_folder',
    downloadList: '@download_list',
    musicUrl: '@music_url__',
    lyric: '@lyric__',
    musicOtherSource: '@music_other_source__',
  }
  const mocks = {
    '@/plugins/storage': {
      getData: async key => store.has(key) ? JSON.parse(store.get(key)) : null,
      saveData: async (key, value) => { calls.push(['saveData', key]); store.set(key, JSON.stringify(value)) },
      getAllKeys: async () => [...store.keys()],
      removeDataMultiple: async keys => { calls.push(['removeDataMultiple', keys]); for (const key of keys) store.delete(key) },
      saveDataMultiple: async entries => { calls.push(['saveDataMultiple', entries.map(([key]) => key)]); for (const [key, value] of entries) store.set(key, JSON.stringify(value)) },
      removeData: async key => { calls.push(['removeData', key]); store.delete(key) },
      getDataMultiple: async keys => keys.map(key => [key, store.has(key) ? JSON.parse(store.get(key)) : null]),
    },
    '@/config/constant': {
      DEFAULT_SETTING: { search: {}, songList: {}, leaderboard: {} },
      LIST_IDS: { DEFAULT: 'default', LOVE: 'love' },
      storageDataPrefix: prefixes,
    },
    './common': { throttle: fn => (...args) => fn(...args) },
  }
  // `global` is the VM context itself (see load()), so expose i18n on the context.
  const data = load('utils/data.ts', mocks, { i18n: { t: key => `t:${key}` } })
  return { data, store, calls }
}

const sourceScriptA = '/*\n * @name Source A\n * @version 1.0.0\n * @author a\n */\nA()'
const sourceScriptB = '/*\n * @name Source B\n * @version 1.0.0\n * @author b\n */\nB()'

test('data.ts: importUserApiList upserts by id, writes scripts before the index and reports real counts', async () => {
  const h = createDataHarness()
  assert.deepEqual(plain(Array.from(await h.data.getUserApiList())), [])
  const added = await h.data.addUserApi(sourceScriptA)
  assert.match(added.id, /^user_api_/)
  assert.equal((await h.data.getUserApiList()).length, 1)

  h.calls.length = 0
  const result = await h.data.importUserApiList([
    { id: added.id, name: 'Source A v2', version: '2.0.0', allowShowUpdateAlert: false, script: sourceScriptA.replace('A()', 'A2()') },
    { id: 'user_api_backup_1', name: 'Source B', description: 'from backup', author: 'me', homepage: '', version: '1.2.3', allowShowUpdateAlert: true, script: sourceScriptB },
  ])
  assert.equal(result.added, 1)
  assert.equal(result.updated, 1)
  assert.deepEqual(plain(Array.from(result.list, api => api.id)), [added.id, 'user_api_backup_1'])
  assert.equal(result.list[0].name, 'Source A v2')
  assert.equal(result.list[0].version, '2.0.0')
  assert.equal(result.list[0].allowShowUpdateAlert, false)
  assert.equal(result.list[1].description, 'from backup')
  assert.equal(result.list[1].author, 'me')
  assert.equal(result.list[1].version, '1.2.3')

  const saveCall = h.calls.find(call => call[0] === 'saveDataMultiple')
  assert.deepEqual(plain(saveCall[1]), [`@user_api__${added.id}`, '@user_api__user_api_backup_1', '@user_api__'])
  assert.match(h.store.get(`@user_api__${added.id}`), /A2\(\)/)
  assert.match(h.store.get('@user_api__user_api_backup_1'), /B\(\)/)
  const persisted = JSON.parse(h.store.get('@user_api__'))
  assert.deepEqual(persisted.map(api => api.id), [added.id, 'user_api_backup_1'])
  assert.equal(persisted.some(api => 'script' in api), false)
  assert.deepEqual(plain(Array.from(await h.data.getUserApiList(), api => api.id)), [added.id, 'user_api_backup_1'])
  assert.equal(await h.data.getUserApiScript(added.id), sourceScriptA.replace('A()', 'A2()'))

  // Missing/invalid backup id → generated unique id, appended.
  const generated = await h.data.importUserApiList([{ name: 'No Id', script: sourceScriptB }, { id: 'bad id!', name: 'Bad Id', script: sourceScriptB }])
  assert.equal(generated.added, 2)
  assert.equal(generated.list.length, 4)
  assert.equal(new Set(generated.list.map(api => api.id)).size, 4)
  for (const api of generated.list.slice(2)) assert.match(api.id, /^user_api_/)

  // Removing a source after an import keeps the in-memory cache in sync.
  const removed = await h.data.removeUserApi([added.id])
  assert.deepEqual(plain(Array.from(removed, api => api.id)), ['user_api_backup_1', generated.list[2].id, generated.list[3].id])
  assert.equal(h.store.has(`@user_api__${added.id}`), false)
})

test('data.ts: one invalid script aborts the whole batch without writing anything', async () => {
  const h = createDataHarness()
  await h.data.getUserApiList()
  const before = JSON.stringify([...h.store.entries()])
  await assert.rejects(
    () => h.data.importUserApiList([{ id: 'user_api_ok', name: 'ok', script: sourceScriptB }, { id: 'user_api_bad', name: 'bad', script: 'not a source' }]),
    /user_api_add_failed_tip/,
  )
  assert.equal(JSON.stringify([...h.store.entries()]), before)
  assert.deepEqual(plain(Array.from(await h.data.getUserApiList())), [])
})

test('data.ts: getUserApiList still removes embedded scripts and legacy preset sources', async () => {
  const h = createDataHarness()
  h.store.set('@user_api__', JSON.stringify([
    { id: 'user_api_preset', name: 'Preset', isPreset: true },
    { id: 'user_api_keep', name: 'Keep', description: '', author: '', homepage: '', version: '', allowShowUpdateAlert: true, script: 'embedded' },
  ]))
  h.store.set('@user_api__user_api_preset', JSON.stringify('preset script'))
  h.store.set('@user_api__user_api_keep', JSON.stringify('keep script'))
  const list = await h.data.getUserApiList()
  assert.deepEqual(plain(Array.from(list, api => api.id)), ['user_api_keep'])
  assert.equal('script' in list[0], false)
  assert.equal(h.store.has('@user_api__user_api_preset'), false)
  const persisted = JSON.parse(h.store.get('@user_api__'))
  assert.deepEqual(persisted.map(api => api.id), ['user_api_keep'])
  assert.equal('script' in persisted[0], false)
  assert.equal(await h.data.getUserApiScript('user_api_keep'), 'keep script')
})

test('data.ts: F-30 empty saveListMusics/removeListMusics calls are safe no-ops', async () => {
  const h = createDataHarness()
  await h.data.saveListMusics([])
  await h.data.removeListMusics([])
  assert.deepEqual(h.calls, [])
})

// ---------------------------------------------------------------------------
// F-10: deep-link "play songlist" must replace the temp list with all pages
// ---------------------------------------------------------------------------

function createPlaySonglistHarness({ page1, all, onPlayList, onGetListDetailAll } = {}) {
  const calls = []
  const listState = { tempListMeta: { id: '' } }
  const setTempListCalls = []
  const mocks = {
    '@/config/constant': { LIST_IDS: { DEFAULT: 'default', LOVE: 'love', TEMP: 'temp' } },
    '@/core/list': {
      setTempList: async (id, list) => {
        setTempListCalls.push([id, list.length])
        listState.tempListMeta = { id }
      },
    },
    '@/core/player/player': {
      playList: async (id, index) => {
        calls.push(['playList', id, index])
        if (onPlayList) onPlayList({ calls, listState })
      },
    },
    '@/core/songlist': {
      getListDetail: async () => ({ list: page1 ?? [] }),
      getListDetailAll: async () => {
        if (onGetListDetailAll) onGetListDetailAll({ calls, listState })
        return all ?? []
      },
    },
    '@/store/list/state': listState,
  }
  const mod = load('core/init/deeplink/playSonglist.ts', mocks)
  return { mod, calls, listState, setTempListCalls }
}

const songs = count => Array.from({ length: count }, (_, index) => ({ id: `kw_${index}`, name: `Song ${index}`, singer: 'A', source: 'kw', meta: { _qualitys: {} } }))

test('F-10: playing a >30-song songlist via deep link replaces the temp list with all songs', async () => {
  const h = createPlaySonglistHarness({ page1: songs(30), all: songs(45) })
  await h.mod.playSonglist('kw', 'abc123')
  assert.deepEqual(h.setTempListCalls, [['kw__abc123', 30], ['kw__abc123', 45]])
  assert.equal(h.listState.tempListMeta.id, 'kw__abc123')
  assert.deepEqual(h.calls, [['playList', 'temp', 0]])
})

test('F-10: explicit index beyond page 1 plays from the full list at the right position', async () => {
  const h = createPlaySonglistHarness({ page1: songs(30), all: songs(45) })
  await h.mod.playSonglist('kw', 'abc123', 40)
  assert.deepEqual(h.setTempListCalls, [['kw__abc123', 45]])
  assert.deepEqual(h.calls, [['playList', 'temp', 39]])
})

test('F-10: the full list does not overwrite the temp list if the user switched to another list meanwhile', async () => {
  // Simulate the user switching to another songlist while getListDetailAll is in flight.
  const h = createPlaySonglistHarness({
    page1: songs(30),
    all: songs(45),
    onPlayList: ({ listState }) => { listState.tempListMeta = { id: 'kw__other' } },
  })
  await h.mod.playSonglist('kw', 'abc123')
  // First setTempList happened before the switch; the second one must be skipped.
  assert.equal(h.setTempListCalls[0][0], 'kw__abc123')
  assert.equal(h.setTempListCalls.length, 1)
  assert.equal(h.listState.tempListMeta.id, 'kw__other')
})

// ---------------------------------------------------------------------------
// U-5: initDeeplink wiring (UWP bridge RPC / events / global; Android Linking)
// ---------------------------------------------------------------------------

function createDeeplinkHarness({ platform = 'web', bridge, launchGlobal, linkingInitial = null, statResult, fileActionOverrides = {} } = {}) {
  const calls = []
  const bridgeListeners = {}
  const linkingListeners = []
  let getLaunchInfoCalls = 0
  const defaultBridge = bridge === undefined
    ? {
        request: async (method) => {
          if (method === 'app.getLaunchInfo') {
            getLaunchInfoCalls++
            return { launches: [{ kind: 'protocol', uri: 'lxmusic://player/togglePlay' }] }
          }
          if (method === 'app.info') return { version: '1.0.0.7', launchArguments: '' }
          throw new Error('unexpected bridge method ' + method)
        },
        on: (event, listener) => {
          bridgeListeners[event] = listener
          return () => {}
        },
      }
    : bridge
  const files = {
    'SONG.MP3': { name: 'SONG.MP3', path: 'C:/Music/SONG.MP3', mimeType: 'audio/mpeg' },
    'DATA.LXMC': { name: 'DATA.LXMC', path: 'C:/Docs/DATA.LXMC', mimeType: 'application/octet-stream' },
    'SCRIPT.JS': { name: 'SCRIPT.JS', path: 'C:/Docs/SCRIPT.JS', mimeType: 'application/octet-stream' },
    'a.mp3': { name: 'a.mp3', path: 'C:/Music/a.mp3', mimeType: 'audio/mpeg' },
  }
  const mocks = {
    'react-native': {
      Platform: { OS: platform },
      Linking: {
        addEventListener: (type, listener) => { linkingListeners.push({ type, listener }); return { remove() {} } },
        getInitialURL: async () => linkingInitial,
      },
    },
    './utils': { errorDialog: message => calls.push(['errorDialog', message]) },
    './musicAction': { handleMusicAction: async (action, params) => calls.push(['handleMusicAction', action, params]) },
    './playerAction': { handlePlayerAction: async action => calls.push(['handlePlayerAction', action]) },
    './songlistAction': { handleSonglistAction: async (action, params) => calls.push(['handleSonglistAction', action, params]) },
    '@/utils/fs': {
      // Uppercase-preserving extname, like the original implementation (F-26):
      // the deeplink dispatcher itself must lower-case before matching.
      extname: name => name.lastIndexOf('.') > 0 ? name.substring(name.lastIndexOf('.') + 1) : '',
      stat: async link => {
        calls.push(['stat', link])
        if (statResult) return typeof statResult === 'function' ? statResult(link) : statResult
        const base = String(link).split('/').pop()
        const file = files[base]
        if (!file) throw new Error('ENOENT: ' + link)
        return file
      },
    },
    './fileAction': {
      handleFileLXMCAction: async file => calls.push(['handleFileLXMCAction', file.name, file.path]),
      handleFileJSAction: async file => calls.push(['handleFileJSAction', file.name, file.path]),
      handleFileMusicAction: async file => calls.push(['handleFileMusicAction', file.name, file.path]),
      ...fileActionOverrides,
    },
    './launch': load('core/init/deeplink/launch.ts'),
  }
  const globals = {
    __ZYGOTE_BRIDGE__: bridge === null ? undefined : defaultBridge,
    __ZYGOTE_UWP_LAUNCH__: launchGlobal,
  }
  const mod = load('core/init/deeplink/index.ts', mocks, globals)
  return { mod, calls, bridgeListeners, linkingListeners, defaultBridge, getLaunchInfoCount: () => getLaunchInfoCalls }
}

test('deeplink UWP: cold-start launch is read from app.getLaunchInfo and dispatched (protocol)', async () => {
  const h = createDeeplinkHarness()
  await h.mod.initDeeplink()
  await flush()
  assert.deepEqual(h.calls.filter(call => call[0] === 'handlePlayerAction'), [['handlePlayerAction', 'togglePlay']])
  // RNW Linking.getInitialURL() (window.location.href on web) must not be treated as a launch.
  assert.equal(h.calls.some(call => call[0] === 'errorDialog'), false)
  assert.equal(h.linkingListeners.length, 1)
  assert.equal(h.linkingListeners[0].type, 'url')
})

test('deeplink UWP: warm app.launch events dispatch protocol and file activations', async () => {
  const h = createDeeplinkHarness()
  await h.mod.initDeeplink()
  await flush()
  h.calls.length = 0
  h.bridgeListeners['app.launch']({ kind: 'protocol', uri: 'lxmusic://player/play' })
  h.bridgeListeners['app.launch']({ kind: 'protocol', uri: 'xyplayer://songlist/play/kw/abc' })
  h.bridgeListeners['app.launch']({ kind: 'file', uri: 'file:///C:/Music/SONG.MP3', filePath: 'C:/Music/SONG.MP3', name: 'SONG.MP3', ext: 'MP3' })
  await flush()
  await flush()
  assert.deepEqual(h.calls.filter(call => call[0] === 'handlePlayerAction'), [['handlePlayerAction', 'play']])
  assert.deepEqual(plain(h.calls.filter(call => call[0] === 'handleSonglistAction')), [['handleSonglistAction', 'play', { paths: ['kw', 'abc'] }]])
  assert.deepEqual(h.calls.filter(call => call[0] === 'handleFileMusicAction'), [['handleFileMusicAction', 'SONG.MP3', 'C:/Music/SONG.MP3']])
  assert.equal(h.calls.some(call => call[0] === 'errorDialog'), false)
})

test('deeplink UWP: uppercase extensions dispatch correctly for audio, lists and user scripts (F-26)', async () => {
  const h = createDeeplinkHarness()
  await h.mod.initDeeplink()
  await flush()
  h.calls.length = 0
  // warm file activations with upper-case extensions, URI-only (no filePath) to exercise decoding
  h.bridgeListeners['app.launch']({ kind: 'file', uri: 'file:///C:/Music/SONG.MP3' })
  h.bridgeListeners['app.launch']({ kind: 'file', uri: 'file:///C:/Docs/DATA.LXMC' })
  h.bridgeListeners['app.launch']({ kind: 'file', uri: 'file:///C:/Docs/SCRIPT.JS' })
  await flush()
  await flush()
  assert.deepEqual(h.calls.filter(call => call[0] === 'stat').map(call => call[1]), ['C:/Music/SONG.MP3', 'C:/Docs/DATA.LXMC', 'C:/Docs/SCRIPT.JS'])
  assert.deepEqual(h.calls.filter(call => call[0] === 'handleFileMusicAction'), [['handleFileMusicAction', 'SONG.MP3', 'C:/Music/SONG.MP3']])
  assert.deepEqual(h.calls.filter(call => call[0] === 'handleFileLXMCAction'), [['handleFileLXMCAction', 'DATA.LXMC', 'C:/Docs/DATA.LXMC']])
  assert.deepEqual(h.calls.filter(call => call[0] === 'handleFileJSAction'), [['handleFileJSAction', 'SCRIPT.JS', 'C:/Docs/SCRIPT.JS']])
  assert.equal(h.calls.some(call => call[0] === 'errorDialog'), false)
})

test('deeplink UWP: __ZYGOTE_UWP_LAUNCH__ global handles initial URL and live url events without duplicating the RPC snapshot', async () => {
  const globalListeners = []
  const launchGlobal = {
    getInitialURL: async () => 'lxmusic://player/togglePlay',
    addEventListener: (type, listener) => { if (type === 'url') globalListeners.push(listener) },
  }
  // A bridge without an event subscription hook: the Linking-like global is the
  // only live-delivery channel, so initDeeplink must subscribe to it.
  const bridge = {
    request: async method => {
      if (method === 'app.getLaunchInfo') return { launches: [{ kind: 'protocol', uri: 'lxmusic://player/togglePlay' }] }
      throw new Error('unexpected bridge method ' + method)
    },
  }
  const h = createDeeplinkHarness({ bridge, launchGlobal })
  await h.mod.initDeeplink()
  await flush()
  await flush()
  // RPC snapshot and global initial URL are the same launch → handled exactly once.
  assert.deepEqual(h.calls.filter(call => call[0] === 'handlePlayerAction'), [['handlePlayerAction', 'togglePlay']])
  assert.equal(globalListeners.length, 1)
  h.calls.length = 0
  // live Linking-like event with a file URI → decoded and dispatched
  globalListeners[0]({ url: 'file:///C:/Music/a.mp3' })
  await flush()
  assert.deepEqual(h.calls.filter(call => call[0] === 'stat').map(call => call[1]), ['C:/Music/a.mp3'])
  assert.deepEqual(h.calls.filter(call => call[0] === 'handleFileMusicAction'), [['handleFileMusicAction', 'a.mp3', 'C:/Music/a.mp3']])
  // the same launch delivered twice in quick succession is de-duplicated
  globalListeners[0]({ url: 'file:///C:/Music/a.mp3' })
  await flush()
  assert.equal(h.calls.filter(call => call[0] === 'handleFileMusicAction').length, 1)
})

test('deeplink UWP: bridge launch items use the pick handle (not the raw path) and are not duplicated by the global', async () => {
  const globalListeners = []
  const bridgeListeners = {}
  const bridge = {
    request: async method => {
      if (method === 'app.getLaunchInfo') {
        return { launches: [{ kind: 'file', uri: 'file:///C:/Music/My%20Song.mp3', filePath: 'C:\\Music\\My Song.mp3', handle: 'pick:abc123', name: 'My Song.mp3', ext: 'mp3' }] }
      }
      if (method === 'app.info') return { version: '1.0.0.7', launchArguments: '' }
      throw new Error('unexpected bridge method ' + method)
    },
    on: (event, listener) => { bridgeListeners[event] = listener; return () => {} },
  }
  const launchGlobal = {
    getInitialURL: async () => 'file:///C:/Music/My%20Song.mp3',
    addEventListener: (type, listener) => { if (type === 'url') globalListeners.push(listener) },
  }
  const h = createDeeplinkHarness({
    bridge,
    launchGlobal,
    statResult: link => {
      const base = String(link).split('/').pop()
      if (base === 'pick:abc123') return { name: 'My Song.mp3', path: 'pick:abc123:/', mimeType: 'audio/mpeg' }
      if (base === 'pick:def456') return { name: 'DATA.LXMC', path: 'pick:def456:/', mimeType: 'application/octet-stream' }
      throw new Error('unexpected stat ' + link)
    },
  })
  await h.mod.initDeeplink()
  await flush()
  await flush()
  // Cold-start file: the pick handle is used for fs access; the global duplicate is de-duplicated.
  assert.deepEqual(h.calls.filter(call => call[0] === 'stat').map(call => call[1]), ['pick:abc123'])
  assert.deepEqual(h.calls.filter(call => call[0] === 'handleFileMusicAction'), [['handleFileMusicAction', 'My Song.mp3', 'pick:abc123:/']])
  assert.equal(globalListeners.length, 0) // bridge events available → global 'url' listener not used for live delivery
  h.calls.length = 0
  // Warm file activation with a new pick handle and an uppercase extension.
  bridgeListeners['app.launch']({ kind: 'file', uri: 'file:///C:/Docs/DATA.LXMC', filePath: 'C:\\Docs\\DATA.LXMC', handle: 'pick:def456', name: 'DATA.LXMC', ext: 'LXMC' })
  await flush()
  await flush()
  assert.deepEqual(h.calls.filter(call => call[0] === 'stat').map(call => call[1]), ['pick:def456'])
  assert.deepEqual(h.calls.filter(call => call[0] === 'handleFileLXMCAction'), [['handleFileLXMCAction', 'DATA.LXMC', 'pick:def456:/']])
  assert.equal(h.calls.some(call => call[0] === 'errorDialog'), false)
})

test('deeplink UWP: overlapping file activations are queued (a warm import waits for the cold one) while protocols stay immediate', async () => {
  const events = []
  const h = createDeeplinkHarness({
    fileActionOverrides: {
      handleFileLXMCAction: async file => {
        events.push(`start:${file.name}`)
        await new Promise(resolve => setTimeout(resolve, 40))
        events.push(`end:${file.name}`)
      },
      handleFileJSAction: async file => {
        events.push(`start:${file.name}`)
        await new Promise(resolve => setTimeout(resolve, 10))
        events.push(`end:${file.name}`)
      },
    },
  })
  await h.mod.initDeeplink()
  await flush()
  await flush()
  h.calls.length = 0
  events.length = 0
  // Cold list file starts its (slow) confirmation/import; a warm list file must wait.
  h.bridgeListeners['app.launch']({ kind: 'file', uri: 'file:///C:/Docs/DATA.LXMC' })
  // A protocol action is not blocked by the pending file import.
  h.bridgeListeners['app.launch']({ kind: 'protocol', uri: 'lxmusic://player/play' })
  h.bridgeListeners['app.launch']({ kind: 'file', uri: 'file:///C:/Docs/SCRIPT.JS' })
  await sleep(12)
  assert.deepEqual(events, ['start:DATA.LXMC'])
  assert.deepEqual(h.calls.filter(call => call[0] === 'handlePlayerAction'), [['handlePlayerAction', 'play']])
  await sleep(110)
  assert.deepEqual(events, ['start:DATA.LXMC', 'end:DATA.LXMC', 'start:SCRIPT.JS', 'end:SCRIPT.JS'])
  assert.equal(h.calls.some(call => call[0] === 'errorDialog'), false)
})

test('deeplink UWP: falls back to __ZYGOTE_UWP_LAUNCH__.getInitialURL when app.getLaunchInfo is unsupported', async () => {
  const bridge = {
    request: async method => { throw new Error('ENOSUCHMETHOD: ' + method) },
    on: () => () => {},
  }
  const launchGlobal = { getInitialURL: async () => 'xyplayer://player/play', addEventListener: () => {} }
  const h = createDeeplinkHarness({ bridge, launchGlobal })
  await h.mod.initDeeplink()
  await flush()
  assert.deepEqual(h.calls.filter(call => call[0] === 'handlePlayerAction'), [['handlePlayerAction', 'play']])
  assert.equal(h.calls.some(call => call[0] === 'errorDialog'), false)
})

test('deeplink UWP: falls back to app.info().launchArguments for cold start when no RPC/global exists', async () => {
  const methods = []
  const bridge = {
    request: async method => {
      methods.push(method)
      if (method === 'app.info') return { version: '1.0.0.7', launchArguments: 'lxmusic://player/play' }
      throw new Error('ENOSUCHMETHOD: ' + method)
    },
    on: () => () => {},
  }
  const h = createDeeplinkHarness({ bridge })
  await h.mod.initDeeplink()
  await flush()
  assert.ok(methods.includes('app.getLaunchInfo'))
  assert.ok(methods.includes('app.info'))
  assert.deepEqual(h.calls.filter(call => call[0] === 'handlePlayerAction'), [['handlePlayerAction', 'play']])
})

test('deeplink: initDeeplink is idempotent (listeners and launch RPC only once)', async () => {
  const h = createDeeplinkHarness()
  await h.mod.initDeeplink()
  await h.mod.initDeeplink()
  await flush()
  assert.equal(h.getLaunchInfoCount(), 1)
  assert.equal(h.linkingListeners.length, 1)
  assert.deepEqual(h.calls.filter(call => call[0] === 'handlePlayerAction'), [['handlePlayerAction', 'togglePlay']])
})

test('deeplink browser preview: an unavailable bridge facade is ignored without RPC calls', async () => {
  const methods = []
  const bridge = {
    available: false,
    request: async method => { methods.push(method); throw new Error('UNAVAILABLE') },
    on: () => () => {},
  }
  const h = createDeeplinkHarness({ bridge })
  await h.mod.initDeeplink()
  await flush()
  assert.deepEqual(methods, [])
  assert.equal(h.calls.length, 0)
})

test('deeplink UWP: dispatch failures show the error dialog instead of being swallowed', async () => {
  const h = createDeeplinkHarness({ statResult: () => { throw new Error('EACCES: denied') } })
  await h.mod.initDeeplink()
  await flush()
  h.calls.length = 0
  h.bridgeListeners['app.launch']({ kind: 'file', uri: 'file:///C:/Docs/DATA.LXMC' })
  await flush()
  await flush()
  assert.deepEqual(h.calls.filter(call => call[0] === 'errorDialog'), [['errorDialog', 'EACCES: denied']])
})

test('deeplink Android: Linking initial URL and url events keep the existing protocol/file handling', async () => {
  const h = createDeeplinkHarness({ platform: 'android', bridge: null, linkingInitial: 'lxmusic://player/play' })
  await h.mod.initDeeplink()
  await flush()
  assert.deepEqual(h.calls.filter(call => call[0] === 'handlePlayerAction'), [['handlePlayerAction', 'play']])
  // Android Linking url event with content:// goes through the original file handler
  h.calls.length = 0
  h.linkingListeners[0].listener({ url: 'content://media/external/audio/1' })
  await flush()
  await flush()
  assert.equal(h.calls.filter(call => call[0] === 'stat').length, 1)
  assert.equal(h.calls.some(call => call[0] === 'errorDialog'), true) // statResult lookup for content:// is not in the fake map
})
