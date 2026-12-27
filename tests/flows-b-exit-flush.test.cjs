/**
 * F-28: 退出应用前必须 flush 节流中的设置/下载列表/搜索历史/列表设置与播放进度，并等待关键写入完成后
 *       才调用原生 exitApp（原生侧随后 finishAndRemoveTask + System.exit(0)）。
 * 同时验证 utils/common 的 throttle.flush 行为与失败不阻塞退出。
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function loadTs(file, mocks = {}, globals = {}) {
  const filename = path.join(ROOT, file)
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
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
    ...globals,
  }, { filename })
  return module.exports
}

const realCommon = loadTs('src/utils/common.ts')
const constant = loadTs('src/config/constant.ts')

async function waitFor(predicate, timeout = 5000) {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error('waitFor timeout')
    await delay(10)
  }
}

test('F-28: flushThrottled runs pending throttled callbacks immediately with latest args and awaits them', async() => {
  const calls = []
  let finished = false
  const fn = realCommon.throttle(async(arg) => {
    calls.push(arg)
    await delay(20)
    finished = true
  }, 1000)
  fn('first')
  fn('second')
  assert.deepEqual(calls, [], '节流窗口内不应立即执行')
  await realCommon.flushThrottled()
  assert.deepEqual(calls, ['second'], 'flush 应使用最后一次参数立即执行一次')
  assert.equal(finished, true, 'flush 必须等待回调返回的 Promise 完成')
})

test('F-28: exitApp flushes settings/download list/play info/search history/list settings before native exit', async() => {
  const log = []
  const writes = []
  const setting = { 'desktopLyric.enable': false, 'player.isSavePlayTime': true }
  const downloadList = [{ id: 'task1', status: 'completed', progress: 100 }]
  const exitCalls = []
  const warnings = []

  const mocks = {
    './desktopLyric': { hideDesktopLyric: async() => { await delay(4); log.push('hideDesktopLyric') } },
    '@/utils/nativeModules/utils': { exitApp: () => { log.push('nativeExit'); exitCalls.push(1) } },
    '@/plugins/player/utils': { destroy: async() => { await delay(4); log.push('destroyPlayer') } },
    '@/config/setting': { initSetting: async() => ({ setting: {} }) },
    '@/lang/i18n': { setLanguage: () => {} },
    '@/store/setting/action': {
      __esModule: true,
      default: {
        updateSetting: patch => {
          Object.assign(setting, patch)
        },
      },
    },
    '@/store/setting/state': { __esModule: true, default: { setting } },
    '@/store/common/action': { __esModule: true, default: { setFontSize() {}, setStatusbarHeight() {}, setComponentId() {}, removeComponentId() {}, setNavActiveId() {}, setBgPic() {} } },
    '@/store/common/state': { __esModule: true, default: { fontSize: 1 } },
    '@/config/constant': constant,
    '@/plugins/storage': {
      saveData: async(key, value) => {
        log.push('start:' + key)
        await delay(8)
        writes.push([key, JSON.parse(JSON.stringify(value))])
        log.push('done:' + key)
      },
    },
    '@/utils/common': realCommon,
    '@/utils/data': {
      saveFontSize: async() => {},
      saveDownloadListImmediate: async(list) => {
        log.push('start:download')
        await delay(8)
        writes.push(['@download_list', JSON.parse(JSON.stringify(list))])
        log.push('done:download')
      },
      getSearchHistory: async() => { await delay(2); return ['h1', 'h2'] },
      getSearchSetting: async() => { await delay(2); return { source: 'kw', type: 'music' } },
      getSongListSetting: async() => { await delay(2); return { source: 'kw' } },
      getLeaderboardSetting: async() => { await delay(2); return { source: 'kw' } },
      getListPrevSelectId: async() => { await delay(2); return 'default' },
      getListUpdateInfo: async() => { await delay(2); return { default: { updateTime: 0 } } },
    },
    '@/store/download/state': { __esModule: true, default: { downloadList } },
    '@/core/init/player/playProgress': {
      flushPlayInfo: async() => {
        log.push('start:playInfo')
        await delay(8)
        writes.push(['@play_info', { time: 42, listId: 'default', index: 0 }])
        log.push('done:playInfo')
      },
    },
    '@/navigation': { showPactModal: () => {} },
    '@/utils/nativeModules/lyricDesktop': { hideDesktopLyricView: async() => { log.push('hideLyricDesktopView') } },
  }
  const common = loadTs('src/core/common.ts', mocks, {
    console: { log() {}, warn: (...args) => { warnings.push(args) }, error() {} },
    requestAnimationFrame: cb => cb(),
  })

  // 修改设置：只进入 1s 节流队列，尚未落盘
  common.updateSetting({ 'desktopLyric.enable': true })
  assert.equal(writes.length, 0, '节流窗口内不应立即写盘')

  common.exitApp('test')
  // 重复调用不应触发两次退出
  common.exitApp('test-again')
  await waitFor(() => exitCalls.length === 1)

  assert.equal(exitCalls.length, 1, '原生 exitApp 只应调用一次')
  const nativeExitIndex = log.indexOf('nativeExit')
  assert.ok(nativeExitIndex > -1)
  const keyOf = ([key]) => key
  const saved = Object.fromEntries(writes.map(([key, value]) => [key, value]))
  const prefix = constant.storageDataPrefix
  assert.deepEqual(saved[prefix.setting], { 'desktopLyric.enable': true, 'player.isSavePlayTime': true }, '设置节流中的最新值必须落盘')
  assert.deepEqual(saved['@download_list'], downloadList, '下载列表必须落盘')
  assert.deepEqual(saved['@play_info'], { time: 42, listId: 'default', index: 0 }, '播放进度/队列必须落盘')
  assert.deepEqual(saved[prefix.searchHistoryList], ['h1', 'h2'], '搜索历史必须落盘')
  assert.deepEqual(saved[prefix.searchSetting], { source: 'kw', type: 'music' })
  assert.deepEqual(saved[prefix.songListSetting], { source: 'kw' })
  assert.deepEqual(saved[prefix.leaderboardSetting], { source: 'kw' })
  assert.equal(saved[prefix.listPrevSelectId], 'default')
  assert.deepEqual(saved[prefix.listUpdateInfo], { default: { updateTime: 0 } })

  // 所有关键写入的 done 都必须发生在 nativeExit 之前
  for (const line of log) {
    if (!line.startsWith('done:')) continue
    assert.ok(log.indexOf(line) < nativeExitIndex, `${line} 必须在原生退出前完成`)
  }
  assert.ok(log.includes('hideDesktopLyric'))
  assert.ok(log.includes('destroyPlayer'))
  assert.ok(log.includes('hideLyricDesktopView'))
  assert.ok(log.indexOf('hideDesktopLyric') < nativeExitIndex)
  assert.ok(log.indexOf('destroyPlayer') < nativeExitIndex)
  assert.equal(warnings.length, 0, '正常路径不应有写入失败警告')
})

test('F-28: a failing write is logged and still lets the app exit', async() => {
  const exitCalls = []
  const warnings = []
  const mocks = {
    './desktopLyric': { hideDesktopLyric: async() => {} },
    '@/utils/nativeModules/utils': { exitApp: () => { exitCalls.push(1) } },
    '@/plugins/player/utils': { destroy: async() => {} },
    '@/config/setting': { initSetting: async() => ({ setting: {} }) },
    '@/lang/i18n': { setLanguage: () => {} },
    '@/store/setting/action': { __esModule: true, default: { updateSetting: () => {} } },
    '@/store/setting/state': { __esModule: true, default: { setting: {} } },
    '@/store/common/action': { __esModule: true, default: {} },
    '@/store/common/state': { __esModule: true, default: {} },
    '@/config/constant': constant,
    '@/plugins/storage': { saveData: async() => { throw new Error('disk full') } },
    '@/utils/common': realCommon,
    '@/utils/data': {
      saveFontSize: async() => {},
      saveDownloadListImmediate: async() => { throw new Error('disk full') },
      getSearchHistory: async() => [],
      getSearchSetting: async() => ({}),
      getSongListSetting: async() => ({}),
      getLeaderboardSetting: async() => ({}),
      getListPrevSelectId: async() => 'default',
      getListUpdateInfo: async() => ({}),
    },
    '@/store/download/state': { __esModule: true, default: { downloadList: [] } },
    '@/core/init/player/playProgress': { flushPlayInfo: async() => { throw new Error('save play info failed') } },
    '@/navigation': { showPactModal: () => {} },
    '@/utils/nativeModules/lyricDesktop': { hideDesktopLyricView: async() => {} },
  }
  const common = loadTs('src/core/common.ts', mocks, {
    console: { log() {}, warn: (...args) => { warnings.push(args) }, error() {} },
    requestAnimationFrame: cb => cb(),
  })
  common.exitApp('test')
  await waitFor(() => exitCalls.length === 1)
  assert.equal(exitCalls.length, 1, '写入失败也必须退出，不能卡死')
  assert.ok(warnings.length > 0, '写入失败应记录警告')
})
