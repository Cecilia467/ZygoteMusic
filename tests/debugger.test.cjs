const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const babel = require('@babel/core')
const ts = require('typescript')

// 使用项目安装的 RN 实现验证通知回调、日志索引和 Inspector 显隐，避免只测试模拟的 LogBox。
const dataModule = 'react-native/Libraries/LogBox/Data/LogBoxData'
const compileRN = name => babel.transformFileSync(require.resolve(name), {
  babelrc: false,
  configFile: false,
  presets: ['module:@react-native/babel-preset'],
}).code
const dataCode = compileRN(dataModule)
const logCode = compileRN('react-native/Libraries/LogBox/Data/LogBoxLog')
const compile = name => ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils', name), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const debuggerCode = compile('debugger.ts')
const loggerCode = compile('log.ts')

function setup({ dev = true, metro = false, native = true, fail = false } = {}) {
  const events = []
  const queue = []
  const flush = () => { while (queue.length) queue.shift()() }
  const global = { __FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__: true }
  const modules = {
    LogBox: native ? { show: () => events.push('show'), hide: () => events.push('hide') } : null,
    SourceCode: { getConstants: () => ({ scriptURL: metro ? 'http://localhost:8081/index.bundle' : 'assets://index.android.bundle' }) },
    DevSettings: { openDebugger() {
      events.push('devtools')
      if (fail) throw new Error('unavailable')
    } },
  }
  const mocks = {
    'react-native': {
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
      exports, global, __DEV__: dev,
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
  const { openDebugger } = run(debuggerCode)
  const data = mocks[dataModule]
  let state
  data?.observe(value => { state = value })
  const add = (level, text) => {
    data.addLog({ level, message: { content: text, substitutions: [] }, category: text, stack: 'source', componentStack: [] })
    flush()
    return Array.from(state.logs).at(-1)
  }
  return { events, global, openDebugger, data, add, flush, selected: () => state.selectedLogIndex }
}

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
  assert.equal(app.openDebugger(), false)
  assert.equal(app.global.__FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__, true)
  assert.deepEqual(app.events, [])
})

test('session view reads bounded, newest-first logs before the file is ready', () => {
  const exports = {}
  const console = { log() {}, info() {}, debug() {}, warn() {}, error() {} }
  vm.runInNewContext(loggerCode, { exports, console, require: () => ({ temporaryDirectoryPath: '/tmp' }) })
  for (let i = 0; i < 100; i++) console.log(i)
  exports.log.warn('latest')
  const lines = exports.getRecentLogs().split('\n')
  assert.equal(lines.length, 100)
  assert.match(lines[0], /\[WARN\] latest$/)
  assert.match(lines.at(-1), /\[INFO\] 1$/)
})
