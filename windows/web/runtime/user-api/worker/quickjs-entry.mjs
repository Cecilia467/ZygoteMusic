// QuickJS (compiled to WebAssembly) user-script engine for the LX sandbox.
//
// This module is bundled by ../build-quickjs.mjs into
// generated/quickjs-runtime.generated.cjs, a classic IIFE that exposes
// `__LXQuickJS__` to worker/sandbox.cjs. It runs the *real* Android LX preload
// and the untouched user script inside a QuickJS interpreter (the same engine
// family Android uses through com.whl.quickjs), so community sources get
// modern ECMAScript (Promise.any, AggregateError, at/replaceAll/fromEntries,
// Proxy, optional chaining, async/await, ...) without Babel downleveling.
//
// The host (sandbox.cjs) owns the Worker protocol, timers and crypto; this
// module only bridges QuickJS <-> host through synchronous native functions
// that mirror Android's QuickJS.java `createEnvObj`:
//
//   __lx_native_call__(key, action, data)      -> host.action(name, data)
//   __lx_native_call__set_timeout(id, ms)      -> host.setTimeout -> callJS('__set_timeout__', id)
//   __lx_native_call__utils_str2b64(str)       -> host.crypto.str2b64
//   __lx_native_call__utils_b642buf(str)       -> host.crypto.b642buf
//   __lx_native_call__utils_str2md5(str)       -> host.crypto.str2md5
//   __lx_native_call__utils_aes_encrypt(...)   -> host.crypto.aesEncrypt
//   __lx_native_call__utils_rsa_encrypt(...)   -> host.crypto.rsaEncrypt
//   __lx_console__(type, text)                 -> host.log(type, text)
//
// QuickJS has no `console`; a small bootstrap (evaluated before the preload)
// installs a console whose formatting matches the eval-fallback sandbox. The
// wasm bytes are inlined as base64 and only decoded/instantiated when
// `typeof WebAssembly === 'object'` (EdgeHTML 16+/18); on EdgeHTML 15
// (Windows 10 Mobile 1703) the sandbox never calls this module and keeps the
// legacy eval engine.
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import { QuickJSFFI } from '@jitl/quickjs-wasmfile-release-sync/ffi'
import QuickJSRaw from '@jitl/quickjs-wasmfile-release-sync/emscripten-module'
import wasmBase64 from '@jitl/quickjs-wasmfile-release-sync/wasm'

var modulePromise = null
var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
var b64Lookup = null

// Pure-JS base64 decoder: EdgeHTML workers cannot be assumed to expose `atob`
// and the wasm must load without any network / fetch / XHR.
function decodeBase64(b64) {
  if (!b64Lookup) {
    b64Lookup = new Int16Array(128)
    for (var i = 0; i < 128; i++) b64Lookup[i] = -1
    for (var j = 0; j < B64_CHARS.length; j++) b64Lookup[B64_CHARS.charCodeAt(j)] = j
  }
  var len = b64.length
  var pad = 0
  if (len > 0 && b64.charCodeAt(len - 1) === 61) pad++
  if (len > 1 && b64.charCodeAt(len - 2) === 61) pad++
  var outLen = ((len / 4) | 0) * 3 - pad
  var out = new Uint8Array(outLen)
  var pos = 0
  for (var k = 0; k < len; k += 4) {
    var c0 = b64Lookup[b64.charCodeAt(k)]
    var c1 = b64Lookup[b64.charCodeAt(k + 1)]
    var c2 = b64.charCodeAt(k + 2) === 61 ? 0 : b64Lookup[b64.charCodeAt(k + 2)]
    var c3 = b64.charCodeAt(k + 3) === 61 ? 0 : b64Lookup[b64.charCodeAt(k + 3)]
    if (c0 < 0 || c1 < 0) continue
    var n = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3)
    if (pos < outLen) out[pos++] = (n >> 16) & 255
    if (pos < outLen) out[pos++] = (n >> 8) & 255
    if (pos < outLen) out[pos++] = n & 255
  }
  return out
}

function loadQuickJS() {
  if (!modulePromise) {
    var variant = {
      type: 'sync',
      importFFI: function () { return Promise.resolve(QuickJSFFI) },
      importModuleLoader: function () {
        return Promise.resolve(function () {
          // `wasmBinary` keeps the wasm local and synchronous to obtain: the
          // emscripten glue never fetches a .wasm asset. `locateFile` only
          // stops it from resolving `import.meta.url` (unavailable in a
          // classic Blob-URL worker).
          return QuickJSRaw({
            wasmBinary: decodeBase64(wasmBase64),
            locateFile: function () { return 'quickjs.wasm' },
          })
        })
      },
    }
    modulePromise = newQuickJSWASMModuleFromVariant(variant)
    modulePromise.catch(function () { modulePromise = null })
  }
  return modulePromise
}

// Installed into the QuickJS realm before the preload runs. It mirrors the
// eval-fallback sandbox's __lxFormatArgs (see worker/sandbox.cjs) and then
// deletes the native bridge so user code cannot reach it.
var CONSOLE_BOOTSTRAP = [
  '(function () {',
  '  var hostLog = globalThis.__lx_console__;',
  '  try { delete globalThis.__lx_console__; } catch (e0) {}',
  '  function format(args) {',
  '    var parts = [];',
  '    for (var i = 0; i < args.length; i++) {',
  '      var a = args[i];',
  '      var s;',
  '      if (typeof a === "string") s = a;',
  '      else if (a === undefined) s = "undefined";',
  '      else if (a === null) s = "null";',
  '      else if (typeof a === "object") {',
  '        if (a instanceof Error) {',
  '          s = String(a.stack || a.message || a);',
  '        } else {',
  '          try {',
  '            s = JSON.stringify(a);',
  '            if (s === undefined) s = String(a);',
  '          } catch (e1) {',
  '            try { s = String(a); } catch (e2) { s = "[object]"; }',
  '          }',
  '        }',
  '      } else {',
  '        try { s = String(a); } catch (e3) { s = "[value]"; }',
  '      }',
  '      parts.push(s);',
  '    }',
  '    return parts.join(" ");',
  '  }',
  '  function make(type) { return function () { try { hostLog(type, format(arguments)); } catch (e4) {} }; }',
  '  globalThis.console = { log: make("log"), info: make("info"), warn: make("warn"), error: make("error"), debug: make("log"), trace: make("log") };',
  // The eval-fallback sandbox hides the host Worker's raw postMessage behind a
  // blocked function; scripts may only talk to the parent through lx.*. Define
  // the same blocked shape inside QuickJS so both engines behave identically.
  '  Object.defineProperty(globalThis, "postMessage", { value: function postMessage() { throw new Error("postMessage is not available to user scripts"); }, writable: true, configurable: true, enumerable: false });',
  '})();',
].join('\n')

function truncate(text, limit) {
  var s = text === null || text === undefined ? '' : String(text)
  if (s.length > limit) s = s.substring(0, limit) + '...'
  return s
}

// Convert a dumped QuickJS exception into the string Android's
// QuickJS.java/JsHandler would surface. `throw new Error('x')` -> 'x' (the
// message, like V8's err.message in the eval fallback); parse errors keep the
// SyntaxError prefix so users can tell them apart.
function errorText(info) {
  if (info === null || info === undefined) return 'Unknown error'
  if (typeof info === 'string') return info
  if (typeof info === 'object') {
    var name = typeof info.name === 'string' ? info.name : ''
    var message = info.message !== undefined && info.message !== null ? String(info.message) : ''
    if (!message) {
      try { message = JSON.stringify(info) } catch (e) { message = String(info) }
    }
    if (name === 'SyntaxError') return 'SyntaxError: ' + message
    // QuickJS quotes identifiers in ReferenceError messages ("'foo' is not
    // defined"); the eval fallback (V8/Chakra) does not. Keep the existing
    // runtime contract / user-facing text engine-independent.
    if (name === 'ReferenceError') return message.replace(/'([^']+)' is not defined/g, '$1 is not defined')
    return message
  }
  return String(info)
}

function hostErrorText(err) {
  if (err === null || err === undefined) return 'Unknown error'
  if (typeof err === 'string') return err
  try {
    if (err.message !== undefined && err.message !== null) return String(err.message)
    return String(err)
  } catch (e) {
    return 'Unknown error'
  }
}

/**
 * Create one QuickJS engine (runtime + context with host hooks installed).
 * The preload and user script are evaluated later by `engine.start(info)`.
 *
 * @param {{
 *   preloadSource: string,
 *   sessionKey: string,
 *   action: (name: string, data: string | null) => void,
 *   log: (type: string, text: string) => void,
 *   fatal: (message: string) => void,
 *   onInit?: () => void,
 *   crypto: Record<string, Function>,
 *   setTimeout: (fn: () => void, ms: number) => any,
 *   clearTimeout: (handle: any) => void,
 * }} host
 */
export async function createQuickJSEngine(host) {
  var QuickJS = await loadQuickJS()
  var runtime = QuickJS.newRuntime()
  var vm = runtime.newContext()
  var global = vm.global
  var sessionKey = String(host.sessionKey)
  var inited = false
  var failed = false
  var started = false
  var disposed = false
  var timers = {}
  var timerSeq = 0

  function takeError(errorHandle) {
    var info = null
    try { info = vm.dump(errorHandle) } catch (e) { info = hostErrorText(e) }
    try { errorHandle.dispose() } catch (e2) {}
    return info
  }

  function evalSource(code, filename) {
    var result = vm.evalCode(code, filename, { type: 'global' })
    if (result.error) return { ok: false, error: errorText(takeError(result.error)) }
    try { result.value.dispose() } catch (e) {}
    return { ok: true }
  }

  // Android evaluates the user script as global code (JS_EVAL_TYPE_GLOBAL).
  // In QuickJS a top-level `const lx = globalThis.lx` is a SyntaxError because
  // the preload froze `globalThis.lx` as a non-configurable property (V8/Chakra
  // eval keep lexical declarations eval-scoped, so the legacy fallback accepts
  // it). Android-compatible sources never take this path; for the rest, retry
  // the same source as a function body with `this === globalThis`, which keeps
  // `const`/`let`/`var`/function declarations visible to the script's closures.
  function evalUserScript(script, sourceName) {
    var result = evalSource(script + '\n//# sourceURL=' + sourceName, sourceName)
    if (!result.ok && /^SyntaxError: redeclaration of 'lx'/.test(result.error)) {
      var wrapped = '(function () {\n' + script + '\n}).call(globalThis)'
      var retry = evalSource(wrapped + '\n//# sourceURL=' + sourceName, sourceName)
      if (retry.ok) return retry
    }
    return result
  }

  function drainJobs() {
    if (disposed || failed) return
    for (var guard = 0; guard < 1000; guard++) {
      var r = runtime.executePendingJobs()
      if (r.error) {
        var msg = errorText(takeError(r.error))
        if (failed || disposed) return
        host.log('error', 'Unhandled promise rejection: ' + truncate(msg, 1024))
        continue
      }
      if (!r.value) return
    }
  }

  // Mirrors sandbox.cjs __lxCallJS / Android QuickJS.callJS: call the
  // preload's __lx_native__(key, action, ...args) and turn thrown errors into
  // log / fatal events. After every call the QuickJS job queue is drained so
  // promise continuations (lx.request callbacks, lx.send().then, ...) run,
  // like V8 microtasks do after a message event in the eval fallback.
  function callJS(action, args) {
    if (failed || disposed) return
    var nativeFn = null
    var isFn = false
    try {
      nativeFn = vm.getProp(global, '__lx_native__')
      isFn = vm.typeof(nativeFn) === 'function'
    } catch (e) { isFn = false }
    if (!isFn) {
      if (nativeFn) { try { nativeFn.dispose() } catch (e1) {} }
      var missing = '__lx_native__ is not available'
      host.log('error', 'Call script error: ' + missing)
      if (!inited) {
        inited = true
        failed = true
        host.fatal(missing)
      }
      return
    }
    var handles = []
    var result = null
    var hostThrew = null
    try {
      handles.push(vm.newString(sessionKey))
      handles.push(vm.newString(action === null || action === undefined ? '' : String(action)))
      if (args && args.length) {
        for (var i = 0; i < args.length; i++) handles.push(vm.newString(String(args[i])))
      }
      // quickjs-emscripten 0.27 takes rest args (`callFunction(fn, this, ...args)`);
      // 0.32 also accepted a single array. apply() works with both.
      result = vm.callFunction.apply(vm, [nativeFn, global].concat(handles))
    } catch (err) {
      hostThrew = hostErrorText(err)
    }
    for (var h = 0; h < handles.length; h++) { try { handles[h].dispose() } catch (e2) {} }
    try { nativeFn.dispose() } catch (e3) {}
    if (hostThrew !== null) {
      var hostMsg = truncate(hostThrew, 1024)
      host.log('error', 'Call script error: ' + hostMsg)
      if (!inited) {
        inited = true
        failed = true
        host.fatal(hostMsg)
      }
      return
    }
    if (result && result.error) {
      var msg = errorText(takeError(result.error))
      host.log('error', 'Call script error: ' + truncate(msg, 1024))
      if (!inited) {
        inited = true
        failed = true
        host.fatal(truncate(msg, 1024))
        return
      }
    } else if (result && result.value) {
      try { result.value.dispose() } catch (e4) {}
    }
    drainJobs()
  }

  function readArg(handle) {
    try {
      var t = vm.typeof(handle)
      if (t === 'string') return vm.getString(handle)
      if (t === 'number') return vm.getNumber(handle)
      if (t === 'undefined') return undefined
      if (t === 'null') return null
      if (t === 'boolean') return vm.dump(handle)
      return vm.dump(handle)
    } catch (e) {
      return undefined
    }
  }

  function argText(handle) {
    try {
      var t = vm.typeof(handle)
      if (t === 'string') return vm.getString(handle)
      if (t === 'number') return String(vm.getNumber(handle))
      if (t === 'undefined' || t === 'null') return null
      if (t === 'boolean') return vm.dump(handle) ? 'true' : 'false'
      var d = vm.dump(handle)
      if (d === undefined || d === null) return null
      return typeof d === 'string' ? d : JSON.stringify(d)
    } catch (e) {
      return null
    }
  }

  function defineHostFn(name, impl) {
    var fnHandle = vm.newFunction(name, impl)
    vm.setProp(global, name, fnHandle)
    fnHandle.dispose()
  }

  // --- native hooks (deleted by the preload's lx_setup) ----------------------
  defineHostFn('__lx_native_call__', function (keyH, actionH, dataH) {
    try {
      var key = argText(keyH)
      if (key !== sessionKey) return undefined
      var name = argText(actionH)
      if (name === null) name = ''
      var data = argText(dataH)
      if (name === 'init') {
        // QuickJS.callNative: duplicate init events are dropped.
        if (inited) return undefined
        inited = true
        if (typeof host.onInit === 'function') host.onInit()
      }
      host.action(name, data)
    } catch (e) {}
    return undefined
  })

  defineHostFn('__lx_native_call__set_timeout', function (idH, msH) {
    try {
      var id = argText(idH)
      var delay = Number(readArg(msH))
      if (!isFinite(delay) || delay < 0) delay = 0
      if (delay > 2147483647) delay = 2147483647
      var key = id === null ? 'null' : id
      var seq = ++timerSeq
      var handle = host.setTimeout(function () {
        delete timers[seq]
        if (failed || disposed) return
        callJS('__set_timeout__', [key])
      }, delay)
      timers[seq] = handle
    } catch (e) {}
    return undefined
  })

  function defineCryptoFn(name, method) {
    defineHostFn(name, function () {
      try {
        var args = []
        for (var i = 0; i < arguments.length; i++) args.push(readArg(arguments[i]))
        var result = host.crypto[method].apply(host.crypto, args)
        if (typeof result === 'string') return vm.newString(result)
        if (result === undefined || result === null) return vm.newString('')
        return vm.newString(String(result))
      } catch (e) {
        try { return vm.newString('') } catch (e2) { return undefined }
      }
    })
  }
  defineCryptoFn('__lx_native_call__utils_str2b64', 'str2b64')
  defineCryptoFn('__lx_native_call__utils_b642buf', 'b642buf')
  defineCryptoFn('__lx_native_call__utils_str2md5', 'str2md5')
  defineCryptoFn('__lx_native_call__utils_aes_encrypt', 'aesEncrypt')
  defineCryptoFn('__lx_native_call__utils_rsa_encrypt', 'rsaEncrypt')

  defineHostFn('__lx_console__', function (typeH, textH) {
    try {
      var type = argText(typeH)
      var text = argText(textH)
      host.log(type === null ? 'log' : type, text === null ? '' : text)
    } catch (e) {}
    return undefined
  })

  // Worker-like `self` alias: the LX preload and community sources use
  // `globalThis` (and occasionally `self`), never `window`.
  vm.setProp(global, 'self', global)
  var consoleBoot = evalSource(CONSOLE_BOOTSTRAP, 'lx-console-bootstrap.js')
  if (!consoleBoot.ok) {
    try { vm.dispose() } catch (e) {}
    try { runtime.dispose() } catch (e2) {}
    throw new Error('QuickJS console bootstrap failed: ' + consoleBoot.error)
  }

  /**
   * Evaluate the preload, call lx_setup(...) and evaluate the user script.
   * Mirrors QuickJS.createJSEnv + QuickJS.loadScript order. Returns true when
   * the sandbox should keep running (including "sent inited then threw").
   */
  function start(info) {
    if (started || failed || disposed) return false
    started = true
    info = info || {}
    var script = typeof info.script === 'string' ? info.script : ''
    var id = info.id === null || info.id === undefined ? '' : String(info.id)
    var name = info.name === null || info.name === undefined ? 'Unknown' : String(info.name)
    var description = info.description === null || info.description === undefined ? '' : String(info.description)
    var version = info.version === null || info.version === undefined ? '' : String(info.version)
    var author = info.author === null || info.author === undefined ? '' : String(info.author)
    var homepage = info.homepage === null || info.homepage === undefined ? '' : String(info.homepage)

    var preloadResult = evalSource(host.preloadSource, 'lx-user-api-preload.js')
    if (!preloadResult.ok) {
      failed = true
      host.fatal('Create JavaScript Env Failed: ' + preloadResult.error)
      return false
    }

    var setupFn = null
    var isSetupFn = false
    try {
      setupFn = vm.getProp(global, 'lx_setup')
      isSetupFn = vm.typeof(setupFn) === 'function'
    } catch (e) { isSetupFn = false }
    if (!isSetupFn) {
      if (setupFn) { try { setupFn.dispose() } catch (e1) {} }
      failed = true
      host.fatal('Create JavaScript Env Failed: lx_setup is not defined')
      return false
    }

    var setupArgs = []
    var setupResult = null
    var setupThrew = null
    try {
      var values = [sessionKey, id, name, description, version, author, homepage, script]
      for (var v = 0; v < values.length; v++) setupArgs.push(vm.newString(values[v]))
      setupResult = vm.callFunction.apply(vm, [setupFn, global].concat(setupArgs))
    } catch (err) {
      setupThrew = hostErrorText(err)
    }
    for (var a = 0; a < setupArgs.length; a++) { try { setupArgs[a].dispose() } catch (e2) {} }
    try { setupFn.dispose() } catch (e3) {}
    if (setupThrew !== null) {
      failed = true
      host.fatal('Create JavaScript Env Failed: ' + setupThrew)
      return false
    }
    if (setupResult && setupResult.error) {
      failed = true
      host.fatal('Create JavaScript Env Failed: ' + errorText(takeError(setupResult.error)))
      return false
    }
    if (setupResult && setupResult.value) { try { setupResult.value.dispose() } catch (e4) {} }
    // lx_setup is synchronous; flush anything it queued before user code runs.
    drainJobs()
    if (failed) return false

    var sourceName = 'lx-user-script-' + encodeURIComponent(name || 'script').replace(/%/g, '_') + '.js'
    var scriptResult = evalUserScript(script, sourceName)
    if (!scriptResult.ok) {
      // QuickJS.loadScript: __run_error__ marks the preload as inited; if the
      // script already emitted init, Android treats the load as successful.
      callJS('__run_error__', [])
      if (failed) return false
      var evalMsg = scriptResult.error
      if (inited) {
        host.log('error', 'Uncaught ' + truncate(evalMsg, 1024))
        drainJobs()
        return !failed
      }
      failed = true
      host.fatal(truncate(evalMsg, 1024))
      return false
    }
    drainJobs()
    return !failed
  }

  /** Deliver an app -> script action (raw JSON string) through callJS. */
  function callAction(action, data) {
    if (failed || disposed || !started) return
    var name = action === null || action === undefined ? '' : String(action)
    if (data === null || data === undefined) callJS(name, [])
    else callJS(name, [String(data)])
  }

  function dispose() {
    if (disposed) return
    disposed = true
    for (var k in timers) {
      if (Object.prototype.hasOwnProperty.call(timers, k)) {
        try { host.clearTimeout(timers[k]) } catch (e) {}
      }
    }
    timers = {}
    try { vm.dispose() } catch (e2) {}
    try { runtime.dispose() } catch (e3) {}
  }

  return {
    start: start,
    callAction: callAction,
    dispose: dispose,
    isInited: function () { return inited },
    isFailed: function () { return failed },
  }
}
