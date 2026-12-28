const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, esmDefault, esm, deferred, flush, createFakeTimers } = require('./flows-a-helpers.cjs')

const BUILTIN_IDS = ['kw', 'kg', 'tx', 'wy', 'mg']

function loadApiSourceInfo() {
  return loadTs('src/utils/musicSdk/api-source-info.ts').default
}

function loadSupportQuality(info) {
  const settingState = { setting: { 'common.apiSource': '' } }
  return loadTs('src/utils/musicSdk/api-source.js', {
    './api-source-info': esmDefault(info),
    '@/store/setting/state': esmDefault(settingState),
  }).supportQuality
}

/** Load the real src/utils/tools.ts with RN/native dependencies stubbed. */
function loadTools(musicSdk, lx) {
  return loadTs('src/utils/tools.ts', {
    'react-native': {
      Platform: { OS: 'android', constants: { Release: '13' } },
      ToastAndroid: { LONG: 1, SHORT: 0, TOP: 0, CENTER: 1, BOTTOM: 2, showWithGravityAndOffset() {} },
      BackHandler: { exitApp() {} },
      Linking: { canOpenURL: async() => true, openURL: async() => {} },
      Dimensions: { addEventListener() {} },
      Appearance: { getColorScheme: () => 'light', addChangeListener() {} },
      AppState: { currentState: 'active' },
      StyleSheet: { create: styles => styles },
    },
    '@react-native-clipboard/clipboard': { default: { setString() {} } },
    '@/config/constant': { storageDataPrefix: {} },
    '@/utils/fs': { gzipFile: async() => {}, readFile: async() => '', temporaryDirectoryPath: 'tmp:', unGzipFile: async() => {}, unlink: async() => {}, writeFile: async() => {} },
    '@/utils/nativeModules/utils': { getSystemLocales: async() => 'zh-cn', isIgnoringBatteryOptimization: async() => true, isNotificationsEnabled: async() => true, requestNotificationPermission: async() => true, requestIgnoreBatteryOptimization: async() => true, shareText: async() => {} },
    '@/utils/musicSdk': esmDefault(musicSdk),
    '@/plugins/storage': { getData: async() => null, removeData: async() => {}, saveData: async() => {} },
    'react-native-background-timer': esmDefault({ setTimeout: () => 1, clearTimeout() {} }),
    './pixelRatio': { scaleSizeH: value => value, scaleSizeW: value => value, setSpText: value => value },
    './index': { toOldMusicInfo: info => info },
    './layoutMode': { isHorizontalMode: (width, height) => width / height > 1.2, isWideLayout: () => false },
    './alert': { showAlert: async() => 'confirm' },
    'react-native-quick-md5': { stringMd5: value => value },
    '@/utils/windowSizeTools': { windowSizeTools: { getSize: () => ({ width: 400, height: 800 }) } },
  }, { lx })
}

function createMusicSdk(info) {
  const supportQuality = loadSupportQuality(info)
  const sdk = {
    supportQuality,
    sources: [
      { name: '酷我音乐', id: 'kw' },
      { name: '酷狗音乐', id: 'kg' },
      { name: 'QQ音乐', id: 'tx' },
      { name: '网易音乐', id: 'wy' },
      { name: '咪咕音乐', id: 'mg' },
    ],
    xm: { getMusicUrl() {} },
  }
  for (const id of BUILTIN_IDS) {
    sdk[id] = { getMusicUrl() { return { promise: Promise.resolve({ url: 'http://example.org/' + id }) } } }
  }
  return { sdk, supportQuality }
}

function createApiSourceEnv({ setting = '', setUserApiImpl } = {}) {
  const info = loadApiSourceInfo()
  const { sdk, supportQuality } = createMusicSdk(info)
  const settingState = { setting: { 'common.apiSource': setting } }
  const timers = createFakeTimers()
  const calls = { updateSetting: [], apiSourceUpdated: [], destroyed: 0, setUserApi: [], warn: [], log: [] }
  const lx = { qualityList: {}, apis: {}, apiInitPromise: [Promise.resolve(false), true, () => {}] }
  let userApiImpl = setUserApiImpl ?? (async() => {})
  const { setApiSource } = loadTs('src/core/apiSource.ts', {
    '@/utils/musicSdk': esmDefault(sdk),
    './common': {
      updateSetting(patch) {
        calls.updateSetting.push(patch)
        Object.assign(settingState.setting, patch)
      },
    },
    '@/store/setting/state': esmDefault(settingState),
    './userApi': {
      destroyUserApi() { calls.destroyed++ },
      setUserApi(apiId) {
        calls.setUserApi.push(apiId)
        return userApiImpl(apiId)
      },
    },
    '@/utils/musicSdk/api-source-info': esmDefault(info),
  }, {
    lx,
    state_event: { apiSourceUpdated(id) { calls.apiSourceUpdated.push(id) } },
    requestAnimationFrame: fn => fn(),
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    console: { log: (...args) => calls.log.push(args), warn: (...args) => calls.warn.push(args.join(' ')), error: (...args) => calls.log.push(args) },
  })
  return {
    info,
    sdk,
    supportQuality,
    settingState,
    timers,
    calls,
    lx,
    setApiSource,
    setUserApiImpl(fn) { userApiImpl = fn },
  }
}

test('F-01: api-source-info 为内置源提供非空能力表，supportQuality 按源生成', () => {
  const info = loadApiSourceInfo()
  assert.ok(Array.isArray(info) && info.length >= BUILTIN_IDS.length)
  for (const id of BUILTIN_IDS) {
    const entry = info.find(api => api.id == id)
    assert.ok(entry, 'missing built-in source info: ' + id)
    assert.equal(entry.disabled, false)
    assert.equal(typeof entry.name, 'string')
    assert.ok(entry.name.length > 0)
    assert.deepEqual([...entry.supportQualitys[id]], ['128k', '320k', 'flac', 'flac24bit'])
  }
  // apiSourceInfo.find(api => !api.disabled) 的用法（setApiSource 回退 / 删除音源回退）必须能命中内置源
  assert.equal(info.find(api => !api.disabled)?.id, 'kw')

  const supportQuality = loadSupportQuality(info)
  for (const id of BUILTIN_IDS) {
    assert.equal(JSON.stringify(supportQuality[id]), JSON.stringify({ [id]: ['128k', '320k', 'flac', 'flac24bit'] }))
  }
})

test('F-01: 内置源 setApiSource 后 qualityList 非空，高音质与跨源回退判定生效', async() => {
  const info = loadApiSourceInfo()
  const { sdk } = createMusicSdk(info)
  const lx = { qualityList: {}, apis: {}, apiInitPromise: [Promise.resolve(false), true, () => {}] }
  const tools = loadTools(sdk, lx)

  const env = createApiSourceEnv({ setting: '' })
  // 旧行为：默认空 apiSource 走内置分支后 qualityList 恒为 {}
  env.setApiSource('kw')
  assert.equal(await env.lx.apiInitPromise[0], true)
  assert.deepEqual(Object.keys(env.lx.qualityList), ['kw'])
  assert.deepEqual([...env.lx.qualityList.kw], ['128k', '320k', 'flac', 'flac24bit'])
  assert.equal(env.settingState.setting['common.apiSource'], 'kw')
  assert.equal(JSON.stringify(env.calls.updateSetting), JSON.stringify([{ 'common.apiSource': 'kw' }]))
  assert.deepEqual(env.calls.apiSourceUpdated, ['kw'])
  assert.equal(env.calls.destroyed, 1)

  // assertApiSupport / isApiSourceSupported 使用真实 tools.ts 实现
  lx.qualityList = env.lx.qualityList
  assert.equal(tools.assertApiSupport('kw'), true)
  assert.equal(tools.assertApiSupport('local'), true)
  // 内置 SDK 提供 getMusicUrl 的源可参与跨源回退，不再被全部跳过
  assert.equal(tools.assertApiSupport('kg'), true)
  assert.equal(tools.assertApiSupport('tx'), true)
  assert.equal(tools.assertApiSupport('wy'), true)
  assert.equal(tools.assertApiSupport('mg'), true)
  assert.equal(tools.isApiSourceSupported('kw'), true)

  // 自定义音源只声明 kw 时：kw 支持；未声明但属于内置 SDK 的源仍可尝试回退
  lx.qualityList = { kw: ['128k', '320k'] }
  assert.equal(tools.assertApiSupport('kw'), true)
  assert.equal(tools.assertApiSupport('kg'), true)
  // xm 不在 musicSdk.sources 内，也不在 qualityList 中 -> 不支持
  assert.equal(tools.assertApiSupport('xm'), false)
  assert.equal(tools.isBuiltinApiSource('xm'), false)
  assert.equal(tools.isBuiltinApiSource('local'), true)

  // 默认设置 ''（恢复默认/首次启动）回退到可用内置源，而不是留下空 qualityList
  const envDefault = createApiSourceEnv({ setting: '' })
  envDefault.setApiSource('')
  assert.equal(await envDefault.lx.apiInitPromise[0], true)
  assert.equal(envDefault.settingState.setting['common.apiSource'], 'kw')
  assert.deepEqual(Object.keys(envDefault.lx.qualityList), ['kw'])
})

test('F-01: getPlayQuality 在内置能力表/能力表缺失时都能选中歌曲实际可用的高音质', () => {
  const info = loadApiSourceInfo()
  const { sdk } = createMusicSdk(info)
  const lx = { qualityList: {}, apis: {}, apiInitPromise: [Promise.resolve(true), true, () => {}] }
  const settingState = { setting: { 'player.playQuality': 'flac' } }
  const { getPlayQuality } = loadTs('src/core/music/utils.ts', {
    '@/utils/musicSdk': esm({ default: sdk, findMusic: async() => [] }),
    '@/utils/data': { getMusicUrl: async() => '', getPlayerLyric: async() => ({}) },
    '@/utils': { langS2T: async text => text, toNewMusicInfo: info => info, toOldMusicInfo: info => info },
    '@/utils/tools': { assertApiSupport: () => true },
    '@/store/setting/state': esmDefault(settingState),
    '@/utils/message': { requestMsg: { tooManyRequests: 'too many requests' } },
    'react-native-background-timer': esmDefault({ setTimeout: () => 1, clearTimeout() {} }),
    '@/utils/musicSdk/api-source': { apis: () => ({}) },
    '@/utils/musicSdk/fallbackUrl': { getFallbackMusicUrl: async() => null },
    '@/utils/request': { checkUrl: async() => {} },
    '@/utils/musicSdk/bili/headers': { BILI_REQUEST_HEADERS: {} },
  }, { lx, BackgroundTimer: { setTimeout: () => 1, clearTimeout() {} } })

  const musicInfo = qualitys => ({ source: 'kw', meta: { _qualitys: qualitys } })
  const allQualitys = { '128k': {}, '320k': {}, flac: {}, flac24bit: {} }

  // 内置源 qualityList 已填充（F-01 修复后的默认场景）
  lx.qualityList = { kw: ['128k', '320k', 'flac', 'flac24bit'] }
  assert.equal(getPlayQuality('flac', musicInfo(allQualitys)), 'flac')
  assert.equal(getPlayQuality('flac24bit', musicInfo(allQualitys)), 'flac24bit')
  assert.equal(getPlayQuality('320k', musicInfo({ '128k': {}, '320k': {} })), '320k')
  assert.equal(getPlayQuality('flac', musicInfo({ '128k': {}, flac: {}, '320k': {} })), 'flac')
  assert.equal(getPlayQuality('flac', musicInfo({ '128k': {} })), '128k')
  assert.equal(getPlayQuality('128k', musicInfo(allQualitys)), '128k')

  // 能力表限制：kw 只声明到 320k 时，即使歌曲有 flac 也只能选 320k
  lx.qualityList = { kw: ['128k', '320k'] }
  assert.equal(getPlayQuality('flac', musicInfo(allQualitys)), '320k')
  assert.equal(getPlayQuality('flac24bit', musicInfo(allQualitys)), '320k')
  assert.equal(getPlayQuality('flac24bit', musicInfo({ '128k': {}, '320k': {}, flac: {} })), '320k')

  // 能力表缺失（自定义源未声明该 source / 切换瞬间）：退化为仅按歌曲 _qualitys 选择
  lx.qualityList = {}
  assert.equal(getPlayQuality('flac', musicInfo(allQualitys)), 'flac')
  assert.equal(getPlayQuality('flac24bit', musicInfo({ '128k': {}, '320k': {}, flac: {} })), 'flac')
  assert.equal(getPlayQuality('flac', musicInfo({ '128k': {}, '320k': {} })), '320k')
  assert.equal(getPlayQuality('flac', musicInfo({ '128k': {} })), '128k')
})

test('F-11: 旧版预置源 id 已删除（user_api_* 不存在）时回退到可用内置源且初始化 Promise 为 true', async() => {
  const env = createApiSourceEnv({
    setting: 'user_api_legacy_preset',
    setUserApiImpl: async() => { throw new Error('api not found') },
  })
  env.setApiSource('user_api_legacy_preset')
  assert.equal(env.lx.apiInitPromise[1], false)
  await flush()
  assert.equal(env.settingState.setting['common.apiSource'], 'kw')
  assert.deepEqual(Object.keys(env.lx.qualityList), ['kw'])
  assert.equal(env.lx.apiInitPromise[1], true)
  assert.equal(await env.lx.apiInitPromise[0], true)
  assert.equal(env.calls.warn.length, 0)
  assert.ok(env.calls.destroyed >= 1)
  assert.deepEqual(env.calls.apiSourceUpdated, ['kw'])
})

test('F-11: common.apiSource 指向非 user_api 的已删除旧预置 id 时同样回退内置源', async() => {
  for (const staleId of ['legacy_preset_source', 'pdone', 'xm']) {
    const env = createApiSourceEnv({ setting: staleId })
    env.setApiSource(staleId)
    assert.equal(await env.lx.apiInitPromise[0], true, staleId)
    assert.equal(env.settingState.setting['common.apiSource'], 'kw', staleId)
    assert.deepEqual(Object.keys(env.lx.qualityList), ['kw'], staleId)
    assert.equal(env.calls.setUserApi.length, 0, staleId)
  }
})

test('F-09: 切换到新的自定义源后，旧源的 12 秒定时器不会误杀新源', async() => {
  const pending = new Map()
  const env = createApiSourceEnv({
    setting: 'user_api_a',
    setUserApiImpl: apiId => {
      const d = deferred()
      pending.set(apiId, d)
      return d.promise
    },
  })
  env.setApiSource('user_api_a')
  assert.deepEqual(env.timers.pendingDelays(), [15000])
  env.timers.advance(6000)

  // 12 秒内改选用户源 B：A 的定时器必须被清除，B 获得自己的 12 秒窗口
  env.setApiSource('user_api_b')
  assert.equal(env.settingState.setting['common.apiSource'], 'user_api_b')
  assert.equal(env.lx.apiInitPromise[1], false)
  assert.equal(env.timers.pending(), 1)
  assert.deepEqual(env.timers.pendingDelays(), [15000])

  // 距 A 的定时器到期时间（再 6000ms）已过：B 不能被误判超时
  env.timers.advance(9000)
  assert.equal(env.settingState.setting['common.apiSource'], 'user_api_b')
  assert.equal(env.calls.warn.length, 0)
  assert.equal(env.lx.apiInitPromise[1], false)
  assert.equal(JSON.stringify(env.calls.updateSetting), JSON.stringify([{ 'common.apiSource': 'user_api_b' }]))

  // B 自己的 12 秒到期后才回退到内置源，且初始化 Promise 最终为 true（可继续播放）
  env.timers.advance(6000)
  assert.equal(env.calls.warn.length, 1)
  assert.match(env.calls.warn[0], /user_api_b/)
  assert.equal(env.settingState.setting['common.apiSource'], 'kw')
  assert.equal(await env.lx.apiInitPromise[0], true)
  assert.equal(env.lx.apiInitPromise[1], true)
  assert.deepEqual(Object.keys(env.lx.qualityList), ['kw'])
  assert.deepEqual(env.calls.apiSourceUpdated, ['user_api_b', 'kw'])
  assert.equal(JSON.stringify(env.calls.updateSetting), JSON.stringify([{ 'common.apiSource': 'user_api_b' }, { 'common.apiSource': 'kw' }]))
})

test('F-09: 旧自定义源迟到的失败回调不得切走新选中的源', async() => {
  const pending = new Map()
  const env = createApiSourceEnv({
    setting: 'user_api_a',
    setUserApiImpl: apiId => {
      const d = deferred()
      pending.set(apiId, d)
      return d.promise
    },
  })
  env.setApiSource('user_api_a')
  env.setApiSource('user_api_b')
  // A 迟到的失败
  pending.get('user_api_a').reject(new Error('old source failed'))
  await flush()
  assert.equal(env.settingState.setting['common.apiSource'], 'user_api_b')
  assert.equal(env.calls.warn.length, 0)
  assert.equal(env.lx.apiInitPromise[1], false)
  assert.equal(env.timers.pending(), 1)
  assert.deepEqual(env.timers.pendingDelays(), [15000])

  // B 初始化成功（模拟 init 事件回调 apiInitPromise[2](true)）
  env.lx.apiInitPromise[2](true)
  assert.equal(await env.lx.apiInitPromise[0], true)
  assert.equal(env.lx.apiInitPromise[1], true)
  assert.equal(env.timers.pending(), 0)
  assert.equal(env.settingState.setting['common.apiSource'], 'user_api_b')
  assert.equal(env.calls.updateSetting.at(-1)['common.apiSource'], 'user_api_b')
})

test('F-09: 自定义源初始化成功后清理 12 秒定时器，不再触发超时回退', async() => {
  const env = createApiSourceEnv({ setting: 'user_api_ok', setUserApiImpl: async() => {} })
  env.setApiSource('user_api_ok')
  await flush()
  assert.equal(env.timers.pending(), 1)
  // 模拟脚本 init 事件成功
  env.lx.apiInitPromise[2](true)
  assert.equal(await env.lx.apiInitPromise[0], true)
  assert.equal(env.timers.pending(), 0)
  env.timers.advance(24000)
  assert.equal(env.calls.warn.length, 0)
  assert.equal(env.settingState.setting['common.apiSource'], 'user_api_ok')
})

test('F-09: 合法慢速自定义源（QuickJS 启动 + TLS 回退耗时 > 6s）在 12 秒窗口内完成初始化不被误杀', async() => {
  const env = createApiSourceEnv({ setting: 'user_api_slow', setUserApiImpl: async() => {} })
  env.setApiSource('user_api_slow')
  await flush()
  assert.deepEqual(env.timers.pendingDelays(), [15000])
  // 模拟真实 UWP「野花」源：6 秒时仍在初始化（旧实现此时已超时回退并切走音源）
  env.timers.advance(8000)
  assert.equal(env.calls.warn.length, 0)
  assert.equal(env.settingState.setting['common.apiSource'], 'user_api_slow')
  assert.equal(env.lx.apiInitPromise[1], false)
  // 8 秒时脚本 init 成功
  env.lx.apiInitPromise[2](true)
  assert.equal(await env.lx.apiInitPromise[0], true)
  assert.equal(env.timers.pending(), 0)
  env.timers.advance(24000)
  assert.equal(env.calls.warn.length, 0)
  assert.equal(env.settingState.setting['common.apiSource'], 'user_api_slow')
  assert.deepEqual(env.calls.updateSetting, [])
})

test('F-09: 卡死的自定义源 12 秒后回退到内置源，之后切换内置源不再受旧定时器影响', async() => {
  const pending = new Map()
  const env = createApiSourceEnv({
    setting: 'user_api_stuck',
    setUserApiImpl: apiId => {
      const d = deferred()
      pending.set(apiId, d)
      return d.promise
    },
  })
  env.setApiSource('user_api_stuck')
  // 合法初始化（QuickJS 启动 + HTTP-first 探测 + 受控 TLS 回退）在 12 秒窗口内不得被误杀
  env.timers.advance(14999)
  assert.equal(env.calls.warn.length, 0)
  env.timers.advance(1)
  assert.equal(env.calls.warn.length, 1)
  assert.equal(env.settingState.setting['common.apiSource'], 'kw')
  assert.equal(await env.lx.apiInitPromise[0], true)
  assert.deepEqual(Object.keys(env.lx.qualityList), ['kw'])
  assert.equal(env.timers.pending(), 0)

  // 卡死脚本随后 reject：旧请求序号已过期，不得再改动当前内置源
  pending.get('user_api_stuck').reject(new Error('late failure'))
  await flush()
  assert.equal(env.settingState.setting['common.apiSource'], 'kw')
  assert.equal(env.calls.warn.length, 1)
})

test('F-09: 等待中的自定义源切到内置源时，旧 promise 由内置源成功结算且旧回调失效', async() => {
  const pending = new Map()
  const env = createApiSourceEnv({
    setting: 'user_api_a',
    setUserApiImpl: apiId => {
      const d = deferred()
      pending.set(apiId, d)
      return d.promise
    },
  })
  env.setApiSource('user_api_a')
  assert.equal(env.lx.apiInitPromise[1], false)
  env.setApiSource('kg')
  // 复用的 pending promise 由内置源成功结算
  assert.equal(await env.lx.apiInitPromise[0], true)
  assert.equal(env.settingState.setting['common.apiSource'], 'kg')
  assert.deepEqual(Object.keys(env.lx.qualityList), ['kg'])
  assert.equal(env.timers.pending(), 0)

  pending.get('user_api_a').reject(new Error('late failure'))
  await flush()
  env.timers.advance(24000)
  assert.equal(env.settingState.setting['common.apiSource'], 'kg')
  assert.equal(env.calls.warn.length, 0)
  assert.deepEqual(Object.keys(env.lx.qualityList), ['kg'])
})
