/**
 * F-15: 桌面歌词开启流程——只有权限检查与悬浮窗显示都成功后才写入 enable=true；
 *       失败时保持/恢复 false；从系统授权页返回后自动重试；取消后不再重试。
 * F-18/F-16/F-19: Android 原生侧静态回归断言（无 Android 运行时，检查关键实现）。
 * 启动路径: core/init/player/lyric.ts 在 showDesktopLyric 失败时仍会关闭 enable。
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const jsxRuntime = require('react/jsx-runtime')

function transpile(file, jsx = false) {
  const filename = path.join(ROOT, file)
  return ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: jsx ? ts.JsxEmit.ReactJSX : undefined,
      esModuleInterop: true,
    },
  }).outputText
}

const tick = async() => {
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
}

function sameDeps(a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

function createDesktopLyricEnableHarness() {
  const updates = []
  const calls = []
  const toastCalls = []
  const appListeners = []
  const rafQueue = []
  let permissionCalls = 0
  let permissionImpl = async() => {}
  let showImpl = async() => {}
  let hideImpl = async() => {}
  let openImpl = async() => {}

  const states = []
  const memos = []
  const refs = []
  let cursor = 0
  let memoCursor = 0
  let refCursor = 0

  const react = {
    forwardRef: render => ({ __render: render }),
    useState(initial) {
      const i = cursor++
      if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial
      return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value }]
    },
    useRef(initial) {
      const i = refCursor++
      if (!(i in refs)) refs[i] = { current: initial }
      return refs[i]
    },
    useCallback(fn, deps) {
      const i = memoCursor++
      const prev = memos[i]
      if (prev && sameDeps(prev.deps, deps)) return prev.fn
      memos[i] = { fn, deps }
      return fn
    },
    useEffect(fn, deps) {
      const i = cursor++
      const prev = memos[i]
      if (prev && prev.effect && sameDeps(prev.deps, deps)) return
      if (prev && prev.cleanup) prev.cleanup()
      const cleanup = fn()
      memos[i] = { effect: true, deps, cleanup }
    },
    useImperativeHandle(ref, create) {
      ref.current = create()
    },
  }

  const requireMock = name => {
    switch (name) {
      case 'react': return react
      case 'react/jsx-runtime': return jsxRuntime
      case 'react-native': return {
        AppState: {
          addEventListener(event, handler) {
            appListeners.push(handler)
            return { remove() {} }
          },
        },
      }
      case '@/components/common/ConfirmAlert': return { __esModule: true, default: 'ConfirmAlert' }
      case '@/utils/tools': return { toast: (...args) => { toastCalls.push(args) } }
      case '@/lang': return { useI18n: () => key => key }
      case '@/core/desktopLyric': return {
        checkDesktopLyricOverlayPermission: () => { permissionCalls++; return permissionImpl() },
        showDesktopLyric: () => { calls.push('show'); return showImpl() },
        hideDesktopLyric: () => { calls.push('hide'); return hideImpl() },
        openDesktopLyricOverlayPermissionActivity: () => { calls.push('open'); return openImpl() },
      }
      case '@/core/common': return { updateSetting: setting => { updates.push({ ...setting }) } }
      default: throw new Error(`unexpected import: ${name}`)
    }
  }

  const context = {
    exports: {},
    require: requireMock,
    console: { log() {}, warn() {}, error() {} },
    requestAnimationFrame: cb => { rafQueue.push(cb) },
    setTimeout,
    clearTimeout,
  }
  vm.runInNewContext(transpile('src/components/DesktopLyricEnable.tsx', true), context, { filename: 'DesktopLyricEnable.tsx' })
  const component = context.exports.default
  const ref = { current: null }
  const render = () => {
    cursor = 0
    memoCursor = 0
    refCursor = 0
    return component.__render({}, ref)
  }
  const flushRaf = () => {
    let guard = 0
    while (rafQueue.length && guard++ < 20) rafQueue.shift()()
  }

  return {
    ref,
    render,
    flushRaf,
    updates,
    calls,
    toastCalls,
    appListeners,
    setPermission: fn => { permissionImpl = fn },
    setShow: fn => { showImpl = fn },
    setHide: fn => { hideImpl = fn },
    setOpen: fn => { openImpl = fn },
    get permissionCalls() { return permissionCalls },
  }
}

test('F-15: permission denied keeps desktopLyric.enable false and never calls show', async() => {
  const h = createDesktopLyricEnableHarness()
  h.setPermission(async() => { throw new Error('Permission denied') })
  h.render()
  h.ref.current.setEnabled(true)
  await tick()
  h.flushRaf()
  assert.deepEqual(h.calls.filter(name => name === 'show'), [])
  assert.ok(h.updates.length > 0)
  assert.ok(h.updates.every(u => u['desktopLyric.enable'] !== true), '权限失败时绝不能写入 enable=true')
  assert.equal(h.updates.at(-1)['desktopLyric.enable'], false)
  assert.equal(h.render()?.type, 'ConfirmAlert', '失败后应展示授权提示')
})

test('F-15: show failure after permission keeps enable false', async() => {
  const h = createDesktopLyricEnableHarness()
  h.setShow(async() => { throw new Error('addView failed') })
  h.render()
  h.ref.current.setEnabled(true)
  await tick()
  h.flushRaf()
  assert.deepEqual(h.calls.filter(name => name === 'show'), ['show'])
  assert.ok(h.updates.every(u => u['desktopLyric.enable'] !== true), '悬浮窗显示失败时绝不能写入 enable=true')
  assert.equal(h.updates.at(-1)['desktopLyric.enable'], false)
  assert.equal(h.render()?.type, 'ConfirmAlert')
})

test('F-15: enable is written only after permission and show both succeed', async() => {
  const h = createDesktopLyricEnableHarness()
  h.render()
  h.ref.current.setEnabled(true)
  await tick()
  h.flushRaf()
  assert.deepEqual(h.calls.filter(name => name === 'show'), ['show'])
  assert.deepEqual(h.updates, [{ 'desktopLyric.enable': true }])
  assert.equal(h.render(), null)
})

test('F-15: returning from the permission activity retries show and enables once granted', async() => {
  const h = createDesktopLyricEnableHarness()
  h.setPermission(async() => { throw new Error('Permission denied') })
  h.render()
  h.ref.current.setEnabled(true)
  await tick()
  h.flushRaf()
  const modal = h.render()
  assert.equal(modal?.type, 'ConfirmAlert')
  assert.equal(typeof modal.props.onConfirm, 'function')

  modal.props.onConfirm()
  await tick()
  assert.ok(h.calls.includes('open'), '点击同意后应打开系统授权页')
  assert.equal(h.updates.at(-1)['desktopLyric.enable'], false, '等待授权期间仍保持 false')

  // 用户授予权限并返回 App
  h.setPermission(async() => {})
  h.setShow(async() => {})
  for (const listener of h.appListeners) listener('active')
  await tick()
  h.flushRaf()
  assert.equal(h.calls.filter(name => name === 'show').length, 1, '返回后应重新显示悬浮窗')
  assert.equal(h.updates.at(-1)['desktopLyric.enable'], true, '授权返回且显示成功后才写入 true')
  assert.deepEqual(h.updates, [{ 'desktopLyric.enable': false }, { 'desktopLyric.enable': true }])
})

test('F-15: returning without granting keeps retrying prompt; cancelling stops retries', async() => {
  const h = createDesktopLyricEnableHarness()
  h.setPermission(async() => { throw new Error('Permission denied') })
  h.render()
  h.ref.current.setEnabled(true)
  await tick()
  h.flushRaf()
  h.render().props.onConfirm()
  await tick()

  // 未授权直接返回：不显示悬浮窗，仍保持 false，并再次提示
  for (const listener of h.appListeners) listener('active')
  await tick()
  h.flushRaf()
  assert.deepEqual(h.calls.filter(name => name === 'show'), [])
  assert.equal(h.updates.at(-1)['desktopLyric.enable'], false)
  const modal = h.render()
  assert.equal(modal?.type, 'ConfirmAlert', '仍未授权时应再次提示')

  // 选择“不同意”：关闭并提示，之后返回不再重试
  modal.props.onCancel()
  await tick()
  assert.equal(h.toastCalls.length, 1)
  assert.equal(h.updates.at(-1)['desktopLyric.enable'], false)
  const permissionCallsBefore = h.permissionCalls
  for (const listener of h.appListeners) listener('active')
  await tick()
  assert.equal(h.permissionCalls, permissionCallsBefore, '取消后返回不应再触发权限检查/显示')
})

test('F-15: disabling hides the lyric and writes enable=false even if hide fails', async() => {
  const h = createDesktopLyricEnableHarness()
  h.setHide(async() => { throw new Error('hide failed') })
  h.render()
  h.ref.current.setEnabled(false)
  await tick()
  assert.ok(h.calls.includes('hide'))
  assert.deepEqual(h.updates, [{ 'desktopLyric.enable': false }])
})

function loadInitLyric(showDesktopLyricImpl) {
  const updates = []
  const handlers = {}
  const context = {
    exports: {},
    require(name) {
      switch (name) {
        case '@/core/lyric': return {
          init: async() => {},
          toggleTranslation: async() => {},
          toggleRoma: async() => {},
          play: () => {},
          pause: () => {},
          clearLyric: () => {},
          seek: () => {},
          setLyric: () => {},
          setPlaybackRate: async() => {},
        }
        case '@/core/common': return { updateSetting: setting => { updates.push({ ...setting }) } }
        case '@/core/desktopLyric': return {
          onDesktopLyricPositionChange: () => {},
          showDesktopLyric: showDesktopLyricImpl,
          onLyricLinePlay: () => {},
          showRemoteLyric: async() => {},
        }
        case '@/store/player/state': return { __esModule: true, default: { musicInfo: {}, isPlay: false } }
        case '@/store/setting/state': return { __esModule: true, default: { setting: { 'player.isShowBluetoothLyric': true } } }
        case '@/core/player/player': return { reloadLyrics: () => {} }
        case '@/plugins/player/utils': return { updateNowPlayingTitles: async() => {} }
        case '@/core/player/playInfo': return { setLastLyric: () => {} }
        default: throw new Error(`unexpected import: ${name}`)
      }
    },
    global: {
      lx: { gettingUrlId: '' },
      app_event: { on(event, handler) { handlers[event] = handler } },
      state_event: { on(event, handler) { handlers[event] = handler } },
    },
    console: { log() {}, warn() {}, error() {} },
    Promise,
  }
  vm.runInNewContext(transpile('src/core/init/player/lyric.ts'), context, { filename: 'init/player/lyric.ts' })
  return { init: context.exports.default, updates }
}

test('F-15: startup show failure disables desktopLyric.enable; success keeps it', async() => {
  const failed = loadInitLyric(async() => { throw new Error('no overlay permission') })
  await failed.init({ 'desktopLyric.enable': true, 'player.playbackRate': 1, 'player.isShowLyricTranslation': false, 'player.isShowLyricRoma': false, 'player.isShowBluetoothLyric': false })
  await tick()
  assert.deepEqual(failed.updates, [{ 'desktopLyric.enable': false }])

  const ok = loadInitLyric(async() => {})
  await ok.init({ 'desktopLyric.enable': true, 'player.playbackRate': 1, 'player.isShowLyricTranslation': false, 'player.isShowLyricRoma': false, 'player.isShowBluetoothLyric': false })
  await tick()
  assert.deepEqual(ok.updates, [])
})

test('F-16/F-19: LyricModule uses current Activity + NEW_TASK startActivity and returns after reject', () => {
  const source = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricModule.java'), 'utf8').replace(/\/\/[^\n]*/g, '')
  const check = /public void checkOverlayPermission\(Promise promise\)\s*\{([\s\S]*?)\n  \}/.exec(source)
  assert.ok(check, 'checkOverlayPermission method not found')
  const checkBody = check[1]
  assert.ok(checkBody.indexOf('promise.reject') > -1)
  assert.ok(checkBody.indexOf('return;') > checkBody.indexOf('promise.reject'), 'reject 后必须 return')
  assert.ok(checkBody.indexOf('return;') < checkBody.indexOf('promise.resolve'), 'reject 后不得继续 resolve')

  const open = /public void openOverlayPermissionActivity\(Promise promise\)\s*\{([\s\S]*?)\n  \}/.exec(source)
  assert.ok(open, 'openOverlayPermissionActivity method not found')
  const openBody = open[1]
  assert.ok(!openBody.includes('startActivityForResult'), '不能从 Application Context 调 startActivityForResult')
  assert.ok(openBody.includes('FLAG_ACTIVITY_NEW_TASK'), '必须加 FLAG_ACTIVITY_NEW_TASK')
  assert.ok(openBody.includes('getCurrentActivity()'), '应优先使用当前 Activity')
  assert.ok(openBody.includes('startActivity(intent)'), '应使用 startActivity')
  assert.ok(openBody.includes('promise.reject'), '启动失败应 reject Promise')

  const show = /public void showDesktopLyric\(ReadableMap data, Promise promise\)\s*\{([\s\S]*?)\n  \}/.exec(source)
  assert.ok(show, 'showDesktopLyric method not found')
  assert.ok(show[1].includes('try') && show[1].includes('promise.reject'), 'showDesktopLyric 必须兜底 reject')
})

test('F-18: Lyric.showDesktopLyric settles duplicates and rolls back on failure', () => {
  const source = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/cn/yamakiri/zygote/lyric/Lyric.java'), 'utf8')
  const show = /public void showDesktopLyric\(Bundle options, Promise promise\)\s*\{([\s\S]*?)\n  \}/.exec(source)
  assert.ok(show, 'showDesktopLyric method not found')
  const body = show[1]
  const duplicate = /if \(isShowLyricView\)\s*\{([\s\S]*?)\}/.exec(body)
  assert.ok(duplicate, 'duplicate branch not found')
  assert.ok(duplicate[1].includes('promise.resolve(null)'), '已显示时重复调用也必须 resolve')
  assert.ok(duplicate[1].includes('return'), '已显示时应直接返回')
  const catchBlock = /catch \(Exception e\)\s*\{([\s\S]*?)promise\.reject\(e\)/.exec(body)
  assert.ok(catchBlock, 'catch block not found')
  assert.ok(catchBlock[1].includes('isShowLyricView = false'), '显示失败必须回滚 isShowLyricView')
  assert.ok(catchBlock[1].includes('lyricView = null'), '显示失败必须清理半初始化的 lyricView')
  assert.ok(body.includes('isRunPlayer = false'), '显示失败必须回滚 isRunPlayer')
  // isShowLyricView = true 必须在 try 内、showLyricView 调用之前，失败时才能被 catch 回滚
  const trueIndex = body.indexOf('isShowLyricView = true')
  assert.ok(trueIndex > body.indexOf('try {'), 'isShowLyricView = true 应在 try 内')
  assert.ok(trueIndex < body.indexOf('lyricView.showLyricView(options)'))
})
