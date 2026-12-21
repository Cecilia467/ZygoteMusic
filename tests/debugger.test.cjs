const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const babel = require('@babel/core')
const ts = require('typescript')

// 使用项目安装的 RN 实现验证通知回调、日志索引和 Inspector 显隐，避免只测试模拟的 LogBox。
const dataModule = 'zygote-logbox-data'
const dataPath = require('../metro.config').resolver.extraNodeModules[dataModule]
const compileRN = name => babel.transformFileSync(require.resolve(name), {
  babelrc: false,
  configFile: false,
  presets: ['module:@react-native/babel-preset'],
}).code
const dataCode = compileRN(dataPath)
const logCode = compileRN('react-native/Libraries/LogBox/Data/LogBoxLog')
const compile = name => ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils', name), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
// RN 的开发预设会给深层导入注入 console.warn，单用 tsc 转译无法复现启动警告。
const debuggerCode = babel.transformFileSync(path.join(__dirname, '../src/utils/debugger.ts'), {
  envName: 'development',
}).code
const loggerCode = compile('log.ts')

function setup({ dev = true, metro = false, native = true, fail = false } = {}) {
  const events = []
  const warnings = []
  const queue = []
  const flush = () => { while (queue.length) queue.shift()() }
  const global = { __FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__: true }
  const modules = {
    LogBox: native ? { show: () => events.push('show'), hide: () => events.push('hide') } : null,
    SourceCode: { getConstants: () => ({ scriptURL: metro ? 'http://localhost:8081/index.bundle' : 'assets://index.android.bundle' }) },
    DevSettings: {
      toggleElementInspector: () => events.push('inspector'),
      openDebugger() {
        events.push('devtools')
        if (fail) throw new Error('unavailable')
      },
    },
  }
  const mocks = {
    'react-native': {
      DevMenu: { show: () => events.push('menu') },
      DevSettings: { reload: () => events.push('reload') },
      TurboModuleRegistry: { get: name => modules[name] },
      Alert: { alert: (level, text) => events.push([level, text]) },
    },
    react: require('react'),
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../../../src/private/devsupport/rndevtools/FuseboxSessionObserver': { subscribe: () => () => {}, hasActiveSession: () => false },
    '../../../src/private/devsupport/rndevtools/TracingStateObserver': { subscribe: () => () => {}, isTracing: () => false },
    '../../../src/private/utilities/toExtendedError': error => error,
    '../../Core/Devtools/parseErrorStack': stack => [{ file: stack }],
    '../../NativeModules/specs/NativeLogBox': modules.LogBox,
    '../../NativeModules/specs/NativeDevSettings': { default: modules.DevSettings },
    './LogBoxSymbolication': {},
    './parseLogBoxLog': {},
  }
  function run(code) {
    const exports = {}
    vm.runInNewContext(code, {
      exports, global, __DEV__: dev, console: { warn: (...args) => warnings.push(args) },
      setImmediate: fn => queue.push(fn), setTimeout: fn => queue.push(fn),
      require: name => {
        if (name.startsWith('@babel/runtime/')) return require(name)
        assert.ok(Object.hasOwn(mocks, name), name)
        return mocks[name]
      },
    })
    return exports
  }
  if (dev) {
    mocks['./LogBoxLog'] = run(logCode)
    mocks[dataModule] = run(dataCode)
  }
  const debuggerApi = run(debuggerCode)
  const data = mocks[dataModule]
  let state
  data?.observe(value => { state = value })
  const add = (level, text) => {
    data.addLog({ level, message: { content: text, substitutions: [] }, category: text, stack: 'source', componentStack: [] })
    flush()
    return Array.from(state.logs).at(-1)
  }
  return { events, warnings, global, modules, ...debuggerApi, data, add, flush, selected: () => state.selectedLogIndex }
}

test('loading the debugger in a development bundle emits no startup warning', () => {
  const app = setup()
  app.flush()
  assert.deepEqual(app.warnings, [])
})

test('bundled JS can show the menu, inspect elements and reload without requesting desktop DevTools', () => {
  const app = setup()
  assert.equal(app.isMetroBundle(), false)
  assert.equal(app.runDebugAction('devtools'), false)
  for (const action of ['menu', 'inspector', 'reload']) assert.equal(app.runDebugAction(action), true)
  assert.deepEqual(app.events, ['menu', 'inspector', 'reload'])
})

test('debug actions tolerate missing native capabilities and unavailable bundle information', () => {
  const app = setup({ metro: true })
  assert.equal(app.isMetroBundle(), true)
  assert.equal(app.runDebugAction('devtools'), true)
  app.modules.SourceCode.getConstants = () => { throw new Error('not ready') }
  assert.equal(app.runDebugAction('devtools'), false)
  app.modules.DevSettings = null
  assert.equal(app.runDebugAction('inspector'), false)
  assert.deepEqual(app.events, ['devtools'])
})

test('offline warning opens its own stack, even when an error was added later', () => {
  const app = setup()
  const warning = app.add('warn', 'first')
  const error = app.add('error', 'second')
  assert.equal(warning.message.content, 'first')
  assert.equal(warning.stack[0].file, 'source')
  assert.deepEqual(app.events, [])
  warning.onNotificationPress()
  app.flush()
  assert.equal(app.selected(), 0)
  app.data.setSelectedLog(-1)
  app.flush()
  error.onNotificationPress()
  app.flush()
  assert.equal(app.selected(), 1)
  assert.deepEqual(app.events, ['show', 'hide', 'show'])
})

test('manual open selects the latest issue and returns to the session view after dismiss', () => {
  const app = setup()
  assert.equal(app.openDebugger(), false)
  app.add('warn', 'first')
  app.add('warn', 'second')
  assert.equal(app.openDebugger(), true)
  app.flush()
  assert.equal(app.selected(), 1)
  app.data.clearWarnings()
  app.flush()
  assert.equal(app.openDebugger(), false)
  app.add('warn', 'third').onNotificationPress()
  app.flush()
  assert.deepEqual(app.events, ['show', 'hide', 'show'])
})

test('Metro is requested on manual open and click; native launch failure does not block inspection', () => {
  const app = setup({ metro: true, fail: true })
  assert.equal(app.openDebugger(), false)
  app.add('warn', 'first').onNotificationPress()
  app.flush()
  assert.deepEqual(app.events, ['devtools', 'devtools', 'show'])
})

test('missing native inspector shows the tapped message instead', () => {
  const app = setup({ native: false })
  app.add('warn', 'offline').onNotificationPress()
  app.flush()
  assert.deepEqual(app.events, [['warn', 'offline']])
})

test('a stale selection cannot prevent the native window from reopening', () => {
  const app = setup()
  const warning = app.add('warn', 'retry')
  app.data.setSelectedLog(0)
  app.flush()
  warning.onNotificationPress()
  app.flush()
  assert.equal(app.selected(), 0)
  assert.deepEqual(app.events, ['show', 'hide', 'show'])
})

test('release does not load LogBox or change the console flag', () => {
  const app = setup({ dev: false, metro: true })
  for (const action of ['menu', 'inspector', 'reload', 'devtools']) assert.equal(app.runDebugAction(action), false)
  assert.equal(app.isMetroBundle(), false)
  assert.equal(app.openDebugger(), false)
  assert.equal(app.global.__FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__, true)
  assert.deepEqual(app.events, [])
})

test('session view reads bounded, newest-first logs before the file is ready', () => {
  const exports = {}
  const console = { log() {}, info() {}, debug() {}, warn() {}, error() {} }
  vm.runInNewContext(loggerCode, { exports, console, require: () => ({ temporaryDirectoryPath: '/tmp' }) })
  for (let i = 0; i < 100; i++) console.log(i)
  exports.log.warn('latest\nsecond line')
  const lines = exports.getRecentLogs()
  assert.equal(lines.length, 100)
  assert.match(lines[0], /\[WARN\] latest\nsecond line$/)
  assert.match(lines.at(-1), /\[INFO\] 1$/)
  assert.equal(lines.join('\n').split('\n').length, 101)
})
