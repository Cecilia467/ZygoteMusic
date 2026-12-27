/**
 * Shared harness for flows-a regression tests (F-01..F-14).
 * Loads app TypeScript/TSX modules directly with typescript.transpileModule + vm,
 * supplying lightweight mocks for RN/native/store dependencies. Not a test file itself.
 */
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')

function transpile(file) {
  const filename = path.join(ROOT, file)
  return ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText
}

/**
 * Load a TS/TSX module in an isolated VM context.
 * @param {string} file repo-relative path (e.g. 'src/core/search/music.ts')
 * @param {Record<string, unknown>} imports module id -> mocked exports
 * @param {Record<string, unknown>} globals extra globals placed on globalThis (global === globalThis)
 * @param {{ console?: Console }} [options]
 */
function loadTs(file, imports = {}, globals = {}, options = {}) {
  const exports = {}
  const sandbox = {
    exports,
    module: { exports },
    console: options.console ?? console,
    setTimeout,
    clearTimeout,
    setImmediate,
    Promise,
    ...globals,
    require: name => {
      if (Object.prototype.hasOwnProperty.call(imports, name)) return imports[name]
      throw new Error(`unexpected import "${name}" while loading ${file}`)
    },
  }
  vm.createContext(sandbox)
  // Make `global.x` and `globalThis.x` refer to the same object (app code uses both).
  vm.runInContext('globalThis.global = globalThis', sandbox)
  vm.runInContext(transpile(file), sandbox, { filename: file })
  return exports
}

/** Mock for an ES module with a default export (matches `__importDefault`). */
function esmDefault(value) {
  return { __esModule: true, default: value }
}

/** Mock for an ES module with named exports only. */
function esm(value) {
  return { __esModule: true, ...value }
}

/** Promise + external resolve/reject. */
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Let queued microtasks/timers run. */
async function flush(rounds = 8) {
  for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve))
}

/** Poll until predicate is truthy (or fail after limit rounds). */
async function waitFor(predicate, { rounds = 400, label = 'condition' } = {}) {
  for (let i = 0; i < rounds; i++) {
    if (await predicate()) return
    await new Promise(resolve => setImmediate(resolve))
  }
  throw new Error('timed out waiting for ' + label)
}

/** Deterministic timer queue for apiSource timeout tests. */
function createFakeTimers() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  return {
    setTimeout(fn, delay = 0) {
      const id = nextId++
      timers.set(id, { fn, at: now + delay, delay })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    advance(ms) {
      now += ms
      for (;;) {
        let due = null
        for (const [id, timer] of timers) {
          if (timer.at <= now && (!due || timer.at < due.timer.at)) due = { id, timer }
        }
        if (!due) break
        timers.delete(due.id)
        due.timer.fn()
      }
    },
    pending() {
      return timers.size
    },
    pendingDelays() {
      return [...timers.values()].map(timer => timer.at - now)
    },
  }
}

module.exports = { ROOT, loadTs, esmDefault, esm, deferred, flush, waitFor, createFakeTimers }
