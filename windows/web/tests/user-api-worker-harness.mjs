// Node worker_threads harness that hosts the assembled LX sandbox script for
// the runtime tests. It gives the sandbox the same shape as a browser Worker:
// `self` is the global, postMessage reaches the parent, and addEventListener
// receives 'message' events. The real browser test (user-api-browser.mjs)
// exercises actual Web Workers / iframes in Edge (Chromium).
import { parentPort, workerData } from 'node:worker_threads'

const messageListeners = []

globalThis.self = globalThis
globalThis.postMessage = function postMessage(message) {
  parentPort.postMessage(message)
}
globalThis.addEventListener = function addEventListener(type, listener) {
  if (type === 'message' && typeof listener === 'function') messageListeners.push(listener)
}
globalThis.removeEventListener = function removeEventListener(type, listener) {
  if (type !== 'message') return
  const index = messageListeners.indexOf(listener)
  if (index !== -1) messageListeners.splice(index, 1)
}

parentPort.on('message', (data) => {
  for (const listener of messageListeners.slice()) {
    try {
      listener({ data })
    } catch (err) {
      // A listener bug must not take down the harness; the sandbox reports its
      // own errors through the protocol.
      parentPort.postMessage({ __lxHarnessError: String(err && err.stack ? err.stack : err) })
    }
  }
})

// Optional fake WorkerGlobalScope prototype: real browser Workers expose
// fetch/importScripts/indexedDB/caches on the prototype chain, not as own
// properties of `self`. Installing them on a custom prototype of globalThis
// lets Node tests prove the sandbox scrubs inherited capabilities too.
if (workerData && workerData.prototypeCapabilities) {
  globalThis.__lxNativeCalls = []
  const note = (name) => {
    globalThis.__lxNativeCalls.push(name)
    throw new Error('NATIVE_CAPABILITY_CALLED:' + name)
  }
  const proto = {
    fetch() { return note('fetch') },
    importScripts() { return note('importScripts') },
    caches: { open() { return note('caches') } },
    postMessage() { return note('proto.postMessage') },
    addEventListener() {},
  }
  Object.defineProperty(proto, 'indexedDB', {
    configurable: true,
    enumerable: true,
    get() { return note('indexedDB') },
  })
  Object.setPrototypeOf(globalThis, proto)
}

// Simulate EdgeHTML 15 (no WebAssembly): the sandbox must pick the legacy eval
// engine, which runs user code in this Worker global.
if (workerData && workerData.disableWebAssembly) {
  try { Object.defineProperty(globalThis, 'WebAssembly', { value: undefined, writable: false, configurable: true, enumerable: false }) } catch (err) {}
}

;(0, eval)(workerData.source)
