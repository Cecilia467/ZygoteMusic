// Test helpers for the LX user-API runtime tests (not a test file itself).
import { Worker } from 'node:worker_threads'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

/**
 * Worker-like adapter backed by a real Node worker_threads Worker. This runs
 * the assembled sandbox in a separate V8 isolate with real asynchronous
 * postMessage delivery, mirroring the browser Web Worker transport.
 */
export function createNodeWorkerAdapter(source, options = {}) {
  const harness = fileURLToPath(new URL('./user-api-worker-harness.mjs', import.meta.url))
  const worker = new Worker(harness, {
    workerData: {
      source,
      prototypeCapabilities: !!options.prototypeCapabilities,
      disableWebAssembly: !!options.disableWebAssembly,
    },
  })
  const messageListeners = []
  const errorListeners = []
  let terminated = false
  worker.on('message', (data) => {
    for (const fn of messageListeners.slice()) fn({ data })
  })
  worker.on('error', (err) => {
    if (terminated) return
    for (const fn of errorListeners.slice()) fn({ message: err && err.message ? err.message : String(err), error: err })
  })
  worker.on('exit', (code) => {
    if (terminated || code === 0) return
    for (const fn of errorListeners.slice()) fn({ message: 'sandbox worker exited with code ' + code })
  })
  return {
    postMessage(message) {
      worker.postMessage(message)
    },
    terminate() {
      terminated = true
      return worker.terminate()
    },
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.push(fn)
      else if (type === 'error') errorListeners.push(fn)
    },
  }
}

/**
 * In-process vm-based Worker-like adapter. It executes the real assembled
 * sandbox + real preload but with synchronous message delivery, which makes it
 * possible to simulate EdgeHTML 15's missing `globalThis` and to inspect
 * sandbox state quickly. It is NOT a security boundary (tests only).
 */
export function createVmWorkerAdapter(source, options = {}) {
  // Two distinct channels: messages the sandbox sends to its parent, and
  // messages the parent sends into the sandbox. (A real Worker has the same
  // separation; sharing one array would echo parent messages back to the
  // controller and sandbox messages back into the sandbox.)
  const parentMessageListeners = []
  const sandboxMessageListeners = []
  const pendingOutgoing = []
  const errorListeners = []
  const timers = new Map()
  let nextTimer = 1
  const sandbox = {
    // EdgeHTML 15 has no globalThis: the sandbox must install it itself.
    globalThis: undefined,
    // EdgeHTML 15 (Windows 10 Mobile 1703) also lacks WebAssembly: the sandbox
    // must pick the legacy eval engine instead of the QuickJS WASM engine.
    WebAssembly: undefined,
    self: null,
    setTimeout(fn, ms) {
      const id = nextTimer++
      const handle = setTimeout(() => {
        timers.delete(id)
        fn()
      }, ms)
      timers.set(id, handle)
      return id
    },
    clearTimeout(id) {
      const handle = timers.get(id)
      if (handle !== undefined) {
        clearTimeout(handle)
        timers.delete(id)
      }
    },
  }
  sandbox.self = sandbox
  vm.createContext(sandbox)
  sandbox.postMessage = function postMessage(message) {
    // The sandbox starts executing (and posts 'ready') before the controller
    // has had a chance to attach its listener; queue until it does.
    if (parentMessageListeners.length === 0) {
      pendingOutgoing.push(message)
      return
    }
    for (const fn of parentMessageListeners.slice()) fn({ data: message })
  }
  sandbox.addEventListener = function addEventListener(type, fn) {
    if (type === 'message') sandboxMessageListeners.push(fn)
    else if (type === 'error') errorListeners.push(fn)
  }
  sandbox.removeEventListener = function removeEventListener(type, fn) {
    const list = type === 'message' ? sandboxMessageListeners : errorListeners
    const index = list.indexOf(fn)
    if (index !== -1) list.splice(index, 1)
  }
  if (options.crypto) sandbox.crypto = options.crypto
  vm.runInContext(source, sandbox, { filename: 'lx-user-api-sandbox.js' })
  return {
    postMessage(message) {
      for (const fn of sandboxMessageListeners.slice()) fn({ data: message })
    },
    terminate() {
      for (const handle of timers.values()) clearTimeout(handle)
      timers.clear()
    },
    addEventListener(type, fn) {
      if (type !== 'message') return
      parentMessageListeners.push(fn)
      // Flush the sandbox's queued outgoing messages (ready, early logs, ...).
      while (pendingOutgoing.length > 0) {
        const message = pendingOutgoing.shift()
        for (const listener of parentMessageListeners.slice()) listener({ data: message })
      }
    },
  }
}

/** Poll until predicate() is truthy or the timeout elapses. */
export async function waitFor(predicate, { timeout = 8000, interval = 5, label = 'condition' } = {}) {
  const started = Date.now()
  for (;;) {
    const value = predicate()
    if (value) return value
    if (Date.now() - started > timeout) throw new Error('Timed out waiting for ' + label)
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Collects every payload emitted by the runtime and exposes small queries. */
export function createEventLog() {
  const events = []
  const waiters = []
  function notify() {
    for (const waiter of waiters.slice()) {
      if (waiter.predicate()) {
        waiters.splice(waiters.indexOf(waiter), 1)
        waiter.resolve()
      }
    }
  }
  return {
    events,
    emit(payload) {
      events.push(payload)
      notify()
    },
    waitFor(predicate, { timeout = 8000, label = 'event' } = {}) {
      return new Promise((resolve, reject) => {
        const started = Date.now()
        const waiter = {
          predicate: () => !!predicate(),
          resolve: () => {
            clearTimeout(timer)
            resolve()
          },
        }
        const timer = setTimeout(() => {
          const index = waiters.indexOf(waiter)
          if (index !== -1) waiters.splice(index, 1)
          reject(new Error('Timed out waiting for ' + label + '; events so far: ' + JSON.stringify(events).slice(0, 2000)))
        }, timeout)
        waiters.push(waiter)
        if (waiter.predicate()) waiter.resolve()
        void started
      })
    },
    actions(action) {
      return events.filter((event) => event.action === action)
    },
    logs() {
      return events.filter((event) => event.action === 'log')
    },
    parsedActions(action) {
      return events.filter((event) => event.action === action).map((event) => JSON.parse(event.data))
    },
  }
}
