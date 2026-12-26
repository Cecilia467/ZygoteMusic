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

;(0, eval)(workerData.source)
