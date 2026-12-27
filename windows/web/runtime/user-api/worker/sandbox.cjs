/*
 * LX user API sandbox bootstrap.
 *
 * This file is NOT a module: ../assemble.mjs concatenates
 *   crypto.cjs + this file
 * inside one IIFE, with `var __LX_PRELOAD_SOURCE__ = "<compat preload>"` and
 * the raw user script arriving later over postMessage. It is named .cjs only
 * so the repository ESLint glob (--ext .js,.jsx,.ts,.tsx) leaves it alone.
 *
 * It must parse and run on EdgeHTML 15 (Windows 10 Mobile 1703): ES5 syntax
 * only, no BigInt, no TextEncoder, no optional chaining, no globalThis
 * assumption. `self` is the global object in both a Worker and an iframe.
 *
 * Protocol with the parent (controller.mjs):
 *   sandbox -> parent  { __lx: 1, token, kind: 'ready' }
 *                      { __lx: 1, token, kind: 'action', action, data }
 *                      { __lx: 1, token, kind: 'log', type, log }
 *                      { __lx: 1, token, kind: 'fatal', errorMessage }
 *   parent  -> sandbox { __lx: 1, kind: 'load', payload: scriptInfo }
 *                      { __lx: 1, kind: 'action', action, data }
 * The token is generated here and never placed in parent->sandbox messages,
 * so a script running in the iframe fallback cannot forge sandbox->parent
 * events by calling parent.postMessage directly. In the Worker transport the
 * script cannot reach the parent's postMessage at all (we shadow it below).
 */
/* global __LX_PRELOAD_SOURCE__ */
var __lxRoot = self
var __lxCrypto = __lxRoot.__LXCrypto
try { delete __lxRoot.__LXCrypto } catch (__lxErr0) {}
if (!__lxCrypto) throw new Error('LX user API sandbox: crypto library missing')

// The sandbox runs in its own Worker/iframe realm and does not inherit the
// window polyfills. Community LX sources rely on these ES2019+ built-ins
// (e.g. Promise.any to race API mirrors), which EdgeHTML 15/18 lack.
if (typeof Promise.any !== 'function') {
  Promise.any = function (items) {
    return new Promise(function (resolve, reject) {
      var list = typeof Array.from === 'function' ? Array.from(items) : Array.prototype.slice.call(items)
      var errors = new Array(list.length)
      var remaining = list.length
      var settled = false
      if (!remaining) {
        reject(new Error('All promises were rejected'))
        return
      }
      list.forEach(function (item, index) {
        Promise.resolve(item).then(function (value) {
          if (settled) return
          settled = true
          resolve(value)
        }, function (err) {
          errors[index] = err
          remaining--
          if (remaining === 0 && !settled) {
            var agg = new Error('All promises were rejected')
            agg.name = 'AggregateError'
            agg.errors = errors
            reject(agg)
          }
        })
      })
    })
  }
}
if (typeof Promise.allSettled !== 'function') {
  Promise.allSettled = function (items) {
    var list = typeof Array.from === 'function' ? Array.from(items) : Array.prototype.slice.call(items)
    return Promise.all(list.map(function (item) {
      return Promise.resolve(item).then(function (value) {
        return { status: 'fulfilled', value: value }
      }, function (reason) {
        return { status: 'rejected', reason: reason }
      })
    }))
  }
}
if (typeof Array.prototype.at !== 'function') {
  Array.prototype.at = function (n) {
    n = Math.trunc(Number(n)) || 0
    if (n < 0) n += this.length
    return n < 0 || n >= this.length ? undefined : this[n]
  }
}
if (typeof String.prototype.at !== 'function') {
  String.prototype.at = function (n) {
    n = Math.trunc(Number(n)) || 0
    if (n < 0) n += this.length
    return n < 0 || n >= this.length ? undefined : this.charAt(n)
  }
}
if (typeof String.prototype.replaceAll !== 'function') {
  String.prototype.replaceAll = function (search, replacement) {
    if (search instanceof RegExp) return this.replace(search, replacement)
    return this.split(String(search)).join(String(replacement))
  }
}
if (typeof Object.fromEntries !== 'function') {
  Object.fromEntries = function (entries) {
    var out = {}
    Array.prototype.forEach.call(entries, function (pair) { out[pair[0]] = pair[1] })
    return out
  }
}
var __lxIsIframe = false
try { __lxIsIframe = typeof __lxRoot.document !== 'undefined' && !!__lxRoot.parent && __lxRoot.parent !== __lxRoot } catch (__lxErr1) {}

// Capture real host functions before the preload replaces any global.
var __lxRawEval = eval
var __lxRealSetTimeout = typeof __lxRoot.setTimeout === 'function' ? __lxRoot.setTimeout.bind(__lxRoot) : null
var __lxOriginalPost = null
var __lxSendRaw
if (__lxIsIframe) {
  __lxSendRaw = function (msg) { __lxRoot.parent.postMessage(msg, '*') }
} else {
  __lxOriginalPost = __lxRoot.postMessage
  __lxSendRaw = function (msg) { __lxOriginalPost.call(__lxRoot, msg) }
}

var __lxToken = ''
var __lxState = 'idle' // idle | booting | running | failed
var __lxInited = false // mirrors QuickJS.inited: set by the first 'init' native call
var __lxSessionKey = ''
var __lxActiveTimers = {}
var __lxLogLimit = 8192

function __lxRandomToken() {
  var hex = ''
  var i
  try {
    var c = __lxRoot.crypto || __lxRoot.msCrypto
    if (c && typeof c.getRandomValues === 'function') {
      var arr = new Uint8Array(16)
      c.getRandomValues(arr)
      for (i = 0; i < arr.length; i++) hex += (arr[i] < 16 ? '0' : '') + arr[i].toString(16)
      return hex
    }
  } catch (__lxErr2) {}
  for (i = 0; i < 4; i++) hex += ('00000000' + Math.floor(Math.random() * 4294967296).toString(16)).slice(-8)
  hex += ('00000000' + (Date.now() & 0xffffffff).toString(16)).slice(-8)
  return hex
}

__lxToken = __lxRandomToken()
__lxSessionKey = __lxRandomToken() + __lxRandomToken()

function __lxErrorMessage(err) {
  if (err === null || err === undefined) return 'Unknown error'
  if (typeof err === 'string') return err
  try {
    if (err.message !== undefined && err.message !== null) return String(err.message)
    return String(err)
  } catch (__lxErr3) {
    return 'Unknown error'
  }
}

function __lxTruncate(text, limit) {
  var s = text === null || text === undefined ? '' : String(text)
  if (s.length > limit) s = s.substring(0, limit) + '...'
  return s
}

// Build the outgoing envelope with Object.defineProperty so that accessors a
// hostile script may have planted on Object.prototype (e.g. a `token` setter
// trying to steal the per-instance token) are never invoked, and the token is
// always an own data property. Object/Object.defineProperty are frozen by the
// preload before user code runs.
function __lxSend(msg) {
  var envelope = {}
  Object.defineProperty(envelope, '__lx', { value: 1, enumerable: true, writable: true, configurable: true })
  Object.defineProperty(envelope, 'token', { value: __lxToken, enumerable: true, writable: true, configurable: true })
  var keys = Object.keys(msg)
  for (var i = 0; i < keys.length; i++) {
    Object.defineProperty(envelope, keys[i], { value: msg[keys[i]], enumerable: true, writable: true, configurable: true })
  }
  try {
    __lxSendRaw(envelope)
  } catch (__lxErr4) {}
}

function __lxLog(type, text) {
  __lxSend({ kind: 'log', type: type, log: __lxTruncate(text, __lxLogLimit) })
}

function __lxAction(action, data) {
  __lxSend({ kind: 'action', action: action, data: data === null || data === undefined ? null : String(data) })
}

function __lxFormatArgs(args) {
  var parts = []
  for (var i = 0; i < args.length; i++) {
    var a = args[i]
    var s
    if (typeof a === 'string') s = a
    else if (a === undefined) s = 'undefined'
    else if (a === null) s = 'null'
    else if (typeof a === 'object') {
      if (a instanceof Error) {
        s = String(a.stack || a.message || a)
      } else {
        try {
          s = JSON.stringify(a)
          if (s === undefined) s = String(a)
        } catch (__lxErr5) {
          try { s = String(a) } catch (__lxErr6) { s = '[object]' }
        }
      }
    } else {
      try { s = String(a) } catch (__lxErr7) { s = '[value]' }
    }
    parts.push(s)
  }
  return parts.join(' ')
}

// The object the preload sees as `globalThis`.
//  - Worker: the real worker global (globalThis === self). Preload's
//    freezeObjectProperty(globalThis) then locks down the worker's globals,
//    exactly as it does on Android/QuickJS.
//  - iframe fallback: a plain object, so the preload's deep freeze never walks
//    the browser's DOM globals (which may be non-configurable host objects).
//    `window.globalThis` points at it; after lx_setup the public handles
//    (lx, setTimeout, clearTimeout, eval, Function) are mirrored onto window
//    so bare identifiers in user scripts behave the same.
var __lxGlobal = __lxRoot
var __lxConsole = {
  log: function () { __lxLog('log', __lxFormatArgs(arguments)) },
  info: function () { __lxLog('info', __lxFormatArgs(arguments)) },
  warn: function () { __lxLog('warn', __lxFormatArgs(arguments)) },
  error: function () { __lxLog('error', __lxFormatArgs(arguments)) },
  debug: function () { __lxLog('log', __lxFormatArgs(arguments)) },
  trace: function () { __lxLog('log', __lxFormatArgs(arguments)) },
}

function __lxDefineHidden(root, name, value) {
  try {
    Object.defineProperty(root, name, { value: value, writable: false, configurable: false, enumerable: false })
  } catch (__lxErr8) {
    try { root[name] = value } catch (__lxErr9) {}
  }
}

function __lxBlocked(name) {
  return function () { throw new Error(name + ' is not available to user scripts') }
}

function __lxLockdown() {
  var root = __lxRoot
  // 1. console -> bridge log events
  try { root.console = __lxConsole } catch (__lxErr10) {
    try { Object.defineProperty(root, 'console', { value: __lxConsole, writable: false, configurable: false }) } catch (__lxErr11) {}
  }
  // 2. network / storage / nested-worker APIs: LX scripts must go through
  //    lx.request so the app's request pipeline (CORS-free native fetch, proxy,
  //    timeouts, cancellation) is the only way out of the sandbox.
  var blocked = [
    'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'webkitIndexedDB',
    'caches', 'BroadcastChannel', 'SharedWorker', 'Worker', 'openDatabase', 'applicationCache',
    'localStorage', 'sessionStorage', 'webkitRequestFileSystem', 'webkitResolveLocalFileSystemURL',
    // Node/harness globals: absent in a browser Worker, hidden here so the
    // sandbox behaves identically when tests host it in worker_threads.
    'process', 'require', 'module', 'exports', 'Buffer', 'global',
  ]
  for (var i = 0; i < blocked.length; i++) __lxDefineHidden(root, blocked[i], undefined)
  // 3. raw postMessage: the script may only talk to the parent through the
  //    lx API. In the iframe fallback parent.postMessage still exists but the
  //    per-instance token (never sent to the script) makes forged events fail.
  __lxDefineHidden(root, 'postMessage', __lxBlocked('postMessage'))
}

if (__lxIsIframe) {
  __lxGlobal = {}
  var __lxSafeGlobals = [
    'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'Date', 'RegExp', 'Error', 'TypeError', 'RangeError',
    'SyntaxError', 'ReferenceError', 'EvalError', 'URIError', 'Math', 'JSON', 'Map', 'Set', 'WeakMap', 'WeakSet',
    'Promise', 'Proxy', 'Reflect', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array',
    'Float32Array', 'Float64Array', 'ArrayBuffer', 'DataView', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
    'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'atob', 'btoa',
  ]
  for (var __lxGi = 0; __lxGi < __lxSafeGlobals.length; __lxGi++) {
    try {
      var __lxGname = __lxSafeGlobals[__lxGi]
      if (typeof __lxRoot[__lxGname] !== 'undefined') __lxGlobal[__lxGname] = __lxRoot[__lxGname]
    } catch (__lxErr12) {}
  }
}

__lxLockdown()
if (__lxIsIframe) {
  __lxGlobal.console = __lxRoot.console
  try { __lxRoot.globalThis = __lxGlobal } catch (__lxErr13) {}
} else if (typeof __lxRoot.globalThis === 'undefined') {
  __lxRoot.globalThis = __lxRoot
}

// ---------------------------------------------------------------------------
// __lx_native_call__* implementations (the sync native functions the preload
// captures and deletes in lx_setup).
// ---------------------------------------------------------------------------
function __lxWrapNative(fn) {
  return function (a, b, c, d) {
    try {
      return fn(a, b, c, d)
    } catch (__lxErr14) {
      return '' // Android: QuickJS native util wrappers catch and return ""
    }
  }
}

function __lxNativeSetTimeout(callbackId, ms) {
  if (!__lxRealSetTimeout) return null
  var delay = Number(ms)
  if (!isFinite(delay) || delay < 0) delay = 0
  if (delay > 2147483647) delay = 2147483647
  var key = String(callbackId)
  var handle = __lxRealSetTimeout(function () {
    delete __lxActiveTimers[key]
    __lxCallJS('__set_timeout__', [key])
  }, delay)
  __lxActiveTimers[key] = handle
  return null
}

function __lxOnNativeCall(key, action, data) {
  if (key !== __lxSessionKey) return null
  var name = action === null || action === undefined ? '' : String(action)
  if (name === 'init') {
    if (__lxInited) return null // QuickJS.callNative drops duplicate init events
    __lxInited = true
  }
  __lxAction(name, data)
  return null
}

// Mirrors QuickJS.callJS(key, action, ...args): calls the preload's
// __lx_native__(key, action, ...) and turns thrown errors into log / fatal
// events exactly like QuickJS.java + JsHandler.java do.
function __lxCallJS(action, args) {
  var fn = __lxGlobal.__lx_native__
  if (typeof fn !== 'function') {
    var missing = '__lx_native__ is not available'
    __lxLog('error', 'Call script error: ' + missing)
    if (!__lxInited) {
      __lxInited = true
      __lxState = 'failed'
      __lxSend({ kind: 'fatal', errorMessage: missing })
    }
    return null
  }
  try {
    var params = [__lxSessionKey, action]
    if (args && args.length) {
      for (var i = 0; i < args.length; i++) params.push(args[i])
    }
    return fn.apply(null, params)
  } catch (err) {
    var msg = __lxErrorMessage(err)
    __lxLog('error', 'Call script error: ' + __lxTruncate(msg, 1024))
    if (!__lxInited) {
      __lxInited = true
      __lxState = 'failed'
      __lxSend({ kind: 'fatal', errorMessage: __lxTruncate(msg, 1024) })
    }
    return null
  }
}

// ---------------------------------------------------------------------------
// Boot: preload -> lx_setup -> user script (same order as QuickJS.createJSEnv
// + QuickJS.loadScript).
// ---------------------------------------------------------------------------
function __lxStartScript(info) {
  info = info || {}
  var script = typeof info.script === 'string' ? info.script : ''
  var id = info.id === null || info.id === undefined ? '' : String(info.id)
  var name = info.name === null || info.name === undefined ? 'Unknown' : String(info.name)
  var description = info.description === null || info.description === undefined ? '' : String(info.description)
  var version = info.version === null || info.version === undefined ? '' : String(info.version)
  var author = info.author === null || info.author === undefined ? '' : String(info.author)
  var homepage = info.homepage === null || info.homepage === undefined ? '' : String(info.homepage)

  __lxGlobal.__lx_native_call__ = __lxOnNativeCall
  __lxGlobal.__lx_native_call__set_timeout = __lxNativeSetTimeout
  __lxGlobal.__lx_native_call__utils_str2b64 = __lxWrapNative(__lxCrypto.str2b64)
  __lxGlobal.__lx_native_call__utils_b642buf = __lxWrapNative(__lxCrypto.b642buf)
  __lxGlobal.__lx_native_call__utils_str2md5 = __lxWrapNative(__lxCrypto.str2md5)
  __lxGlobal.__lx_native_call__utils_aes_encrypt = __lxWrapNative(__lxCrypto.aesEncrypt)
  __lxGlobal.__lx_native_call__utils_rsa_encrypt = __lxWrapNative(__lxCrypto.rsaEncrypt)

  try {
    ;(0, __lxRawEval)(__LX_PRELOAD_SOURCE__)
  } catch (err) {
    __lxState = 'failed'
    __lxSend({ kind: 'fatal', errorMessage: 'Create JavaScript Env Failed: ' + __lxErrorMessage(err) })
    return
  }
  try {
    if (typeof __lxGlobal.lx_setup !== 'function') throw new Error('lx_setup is not defined')
    __lxGlobal.lx_setup(__lxSessionKey, id, name, description, version, author, homepage, script)
  } catch (err2) {
    __lxState = 'failed'
    __lxSend({ kind: 'fatal', errorMessage: 'Create JavaScript Env Failed: ' + __lxErrorMessage(err2) })
    return
  }
  if (__lxIsIframe) {
    // Mirror the preload-installed handles onto the real window so bare
    // identifiers in user scripts resolve to them (globalThis stays the
    // plain sandbox object set above).
    try { __lxRoot.lx = __lxGlobal.lx } catch (__lxErr15) {}
    try { __lxRoot.setTimeout = __lxGlobal.setTimeout } catch (__lxErr16) {}
    try { __lxRoot.clearTimeout = __lxGlobal.clearTimeout } catch (__lxErr17) {}
    try { __lxRoot.eval = __lxGlobal.eval } catch (__lxErr18) {}
    try { __lxRoot.Function = __lxGlobal.Function } catch (__lxErr19) {}
  }
  var sourceName = 'lx-user-script-' + encodeURIComponent(name || 'script').replace(/%/g, '_') + '.js'
  try {
    ;(0, __lxRawEval)(script + '\n//# sourceURL=' + sourceName)
  } catch (err3) {
    // QuickJS.loadScript: __run_error__ marks the preload as inited; if the
    // script already emitted init, Android treats the load as successful.
    __lxCallJS('__run_error__', [])
    var evalMsg = __lxErrorMessage(err3)
    if (__lxInited) {
      __lxState = 'running'
      __lxLog('error', 'Uncaught ' + __lxTruncate(evalMsg, 1024))
    } else {
      __lxState = 'failed'
      __lxSend({ kind: 'fatal', errorMessage: __lxTruncate(evalMsg, 1024) })
    }
    return
  }
  __lxState = 'running'
}

function __lxOnParentMessage(msg) {
  if (!msg || msg.__lx !== 1) return
  if (msg.kind === 'load') {
    if (__lxState !== 'idle') return
    __lxState = 'booting'
    __lxStartScript(msg.payload || {})
    return
  }
  if (msg.kind === 'action') {
    if (__lxState !== 'running') return
    var action = msg.action === null || msg.action === undefined ? '' : String(msg.action)
    __lxCallJS(action, msg.data === null || msg.data === undefined ? [] : [msg.data])
  }
}

if (__lxIsIframe) {
  __lxRoot.addEventListener('message', function (ev) {
    if (!ev || ev.source !== __lxRoot.parent) return
    __lxOnParentMessage(ev.data)
  })
} else {
  __lxRoot.addEventListener('message', function (ev) {
    __lxOnParentMessage(ev && ev.data)
  })
}

// Errors escaping user code outside __lxCallJS (e.g. native setInterval
// callbacks, event handlers) are reported as error logs; timers created with
// the preload's setTimeout are routed through __lxCallJS and handled there.
try {
  __lxRoot.addEventListener('error', function (ev) {
    if (__lxState === 'failed') return
    var msg = 'Unknown script error'
    try {
      if (ev && ev.error) msg = __lxErrorMessage(ev.error)
      else if (ev && ev.message) msg = String(ev.message)
    } catch (__lxErr20) {}
    __lxLog('error', 'Uncaught ' + __lxTruncate(msg, 1024))
  })
} catch (__lxErr21) {}
try {
  __lxRoot.addEventListener('unhandledrejection', function (ev) {
    if (__lxState === 'failed') return
    var reason = ev && ev.reason
    __lxLog('error', 'Unhandled promise rejection: ' + __lxTruncate(__lxErrorMessage(reason), 1024))
  })
} catch (__lxErr22) {}

__lxSend({ kind: 'ready' })
