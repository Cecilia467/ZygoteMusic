// Controller for the LX user-script runtime (browser + Node-testable ESM).
//
// Public API (the object returned by createUserApiRuntime):
//   loadScript(info)          start (or replace) the user script sandbox
//   sendAction(action, data)  forward an app->script native call; `data` is the
//                             raw JSON string the preload expects (e.g. the
//                             JSON.stringify'ed response/request payload)
//   destroy()                 terminate the sandbox and ignore late messages
//   getActiveTransport()      'worker' | 'iframe' | null (diagnostics/tests)
//
// `emit(payload)` receives the exact objects Android's JsHandler emits on the
// 'api-action' event (see README.md "Event contract").
//
// The controller is transport-agnostic: `index.ts` (browser entry) injects the
// assembled sandbox source, while Node tests inject a worker_threads adapter
// through `createWorker`. No sandbox is created until loadScript() is called.

var DEFAULT_HANDSHAKE_TIMEOUT_MS = 4000
var INIT_FAILED_DATA = '{ "info": null, "status": false, "errorMessage": "Create JavaScript Env Failed" }'
var MAX_SCRIPT_FIELD = 1024 * 1024 * 4

function errorText(err) {
  if (err === null || err === undefined) return 'Unknown error'
  if (typeof err === 'string') return err
  try {
    if (err.message !== undefined && err.message !== null) return String(err.message)
    return String(err)
  } catch (e) {
    return 'Unknown error'
  }
}

function normalizeScriptInfo(info) {
  info = info || {}
  function text(value, fallback) {
    if (value === null || value === undefined) return fallback
    var s = String(value)
    return s.length > MAX_SCRIPT_FIELD ? s.substring(0, MAX_SCRIPT_FIELD) : s
  }
  return {
    id: text(info.id, ''),
    name: text(info.name, 'Unknown'),
    description: text(info.description, ''),
    version: text(info.version, ''),
    author: text(info.author, ''),
    homepage: text(info.homepage, ''),
    // Scripts can legitimately be larger than the other metadata fields.
    script: info.script === null || info.script === undefined ? '' : String(info.script),
  }
}

/** Build the HTML document for the sandboxed-iframe fallback transport. */
export function buildSandboxHtml(sandboxSource) {
  var source = String(sandboxSource == null ? '' : sandboxSource).replace(/<\/script/gi, '<\\/script')
  // The opaque-origin iframe fallback still owns a throwaway `document`; a
  // restrictive CSP keeps a script from using DOM side channels (img/script/
  // fetch/WebSocket beacons) to reach the network or load remote code. Only
  // the inline sandbox script and its eval/Function calls are allowed; all
  // network/storage access must go through lx.request -> parent bridge.
  var csp = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
  return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '"><title>lx-user-api-sandbox</title></head><body><script>' + source + '<' + '/script></body></html>'
}

/**
 * @param {{
 *   emit: (payload: any) => void,
 *   workerSource?: string,
 *   sandboxSource?: string,
 *   transport?: 'auto' | 'worker' | 'iframe',
 *   createWorker?: (source: string) => any,
 *   handshakeTimeoutMs?: number,
 * }} options
 */
export function createUserApiRuntime(options) {
  options = options || {}
  if (typeof options.emit !== 'function') throw new TypeError('createUserApiRuntime: options.emit must be a function')
  var emit = options.emit
  var workerSource = typeof options.workerSource === 'string' ? options.workerSource : ''
  var sandboxSource = typeof options.sandboxSource === 'string' ? options.sandboxSource : ''
  var handshakeTimeoutMs = typeof options.handshakeTimeoutMs === 'number' && options.handshakeTimeoutMs > 0 ? options.handshakeTimeoutMs : DEFAULT_HANDSHAKE_TIMEOUT_MS
  var preferred = options.transport === 'worker' || options.transport === 'iframe' ? options.transport : 'auto'
  var hasCreateWorker = typeof options.createWorker === 'function'
  var current = null
  var pendingInfo = null

  function canUseWorker() {
    if (!workerSource) return false
    if (hasCreateWorker) return true
    return typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
  }

  function canUseIframe() {
    if (!sandboxSource) return false
    return typeof document !== 'undefined' && typeof window !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function' && typeof window.addEventListener === 'function'
  }

  function emitInitFailed(errorMessage) {
    var message = errorMessage === null || errorMessage === undefined ? 'Unknown error' : String(errorMessage)
    emit({ action: 'init', errorMessage: message, data: INIT_FAILED_DATA })
    emit({ action: 'log', type: 'error', log: message })
  }

  function clearHandshakeTimer(session) {
    if (session.handshakeTimer !== null && session.handshakeTimer !== undefined) {
      clearTimeout(session.handshakeTimer)
      session.handshakeTimer = null
    }
  }

  function cleanupSession(session) {
    if (!session || session.cleaned) return
    session.cleaned = true
    session.dead = true
    clearHandshakeTimer(session)
    if (typeof session.cleanup === 'function') {
      try { session.cleanup() } catch (err) {}
    }
    if (current === session) current = null
  }

  function handleSandboxMessage(session, msg) {
    if (!msg || msg.__lx !== 1) return
    if (!session.ready) {
      if (msg.kind === 'ready' && typeof msg.token === 'string' && msg.token.length >= 16) {
        session.ready = true
        session.token = msg.token
        clearHandshakeTimer(session)
        try {
          session.send({ __lx: 1, kind: 'load', payload: session.info })
        } catch (err) {
          cleanupSession(session)
          emitInitFailed('Failed to start user script: ' + errorText(err))
        }
      }
      return
    }
    if (msg.token !== session.token) return // forged / stale message: ignore
    switch (msg.kind) {
      case 'action': {
        var action = msg.action === null || msg.action === undefined ? '' : String(msg.action)
        emit({ action: action, data: msg.data === undefined ? null : msg.data })
        break
      }
      case 'log': {
        emit({
          action: 'log',
          type: typeof msg.type === 'string' ? msg.type : 'log',
          log: msg.log === undefined || msg.log === null ? '' : String(msg.log),
        })
        break
      }
      case 'fatal': {
        var message = msg.errorMessage === undefined || msg.errorMessage === null ? 'User script failed' : String(msg.errorMessage)
        cleanupSession(session)
        emitInitFailed(message)
        break
      }
      default:
        break
    }
  }

  function handleHandshakeFailure(session, reason) {
    if (!session || session.cleaned) return
    var kind = session.kind
    cleanupSession(session)
    if (kind === 'worker' && preferred === 'auto' && canUseIframe()) {
      // Blob-URL Workers are the primary transport; if the host blocks them
      // (or the worker dies before the handshake) retry once in a sandboxed
      // opaque-origin iframe.
      begin('iframe')
      return
    }
    emitInitFailed(reason)
  }

  function begin(kind) {
    var session = {
      kind: kind,
      info: pendingInfo,
      token: null,
      ready: false,
      dead: false,
      cleaned: false,
      handshakeTimer: null,
      send: null,
      cleanup: null,
    }
    current = session
    try {
      if (kind === 'worker') {
        var worker = null
        var revokeUrl = null
        if (hasCreateWorker) {
          worker = options.createWorker(workerSource)
        } else {
          var blob = new Blob([workerSource], { type: 'text/javascript' })
          var url = URL.createObjectURL(blob)
          revokeUrl = function () { try { URL.revokeObjectURL(url) } catch (e) {} }
          try {
            worker = new Worker(url)
          } catch (err) {
            revokeUrl()
            throw err
          }
        }
        if (!worker || typeof worker.postMessage !== 'function') throw new Error('Worker transport unavailable')
        session.worker = worker
        session.send = function (msg) { worker.postMessage(msg) }
        session.cleanup = function () {
          try { worker.terminate() } catch (e) {}
          if (revokeUrl) revokeUrl()
        }
        var onWorkerMessage = function (ev) {
          if (session.dead || current !== session) return
          handleSandboxMessage(session, ev && ev.data !== undefined ? ev.data : ev)
        }
        var onWorkerError = function (ev) {
          if (session.dead || current !== session) return
          if (!session.ready) {
            handleHandshakeFailure(session, 'User API worker failed: ' + errorText(ev))
            return
          }
          emit({ action: 'log', type: 'error', log: 'User API worker error: ' + errorText(ev) })
        }
        if (typeof worker.addEventListener === 'function') {
          worker.addEventListener('message', onWorkerMessage)
          worker.addEventListener('error', onWorkerError)
        } else if (typeof worker.on === 'function') {
          worker.on('message', function (data) { onWorkerMessage({ data: data }) })
          worker.on('error', onWorkerError)
        } else {
          throw new Error('Worker transport does not support events')
        }
      } else {
        if (typeof document === 'undefined' || typeof window === 'undefined') throw new Error('iframe transport requires a DOM')
        var iframe = document.createElement('iframe')
        iframe.setAttribute('sandbox', 'allow-scripts')
        iframe.setAttribute('aria-hidden', 'true')
        iframe.setAttribute('tabindex', '-1')
        iframe.style.position = 'fixed'
        iframe.style.left = '-10000px'
        iframe.style.top = '0'
        iframe.style.width = '1px'
        iframe.style.height = '1px'
        iframe.style.border = '0'
        iframe.style.opacity = '0'
        iframe.style.pointerEvents = 'none'
        var html = buildSandboxHtml(sandboxSource)
        var htmlUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
        var onWindowMessage = function (ev) {
          if (session.dead || current !== session) return
          if (!iframe.contentWindow || ev.source !== iframe.contentWindow) return
          handleSandboxMessage(session, ev.data)
        }
        window.addEventListener('message', onWindowMessage)
        session.iframe = iframe
        session.send = function (msg) { if (iframe.contentWindow) iframe.contentWindow.postMessage(msg, '*') }
        session.cleanup = function () {
          try { window.removeEventListener('message', onWindowMessage) } catch (e) {}
          try { if (iframe.parentNode) iframe.parentNode.removeChild(iframe) } catch (e2) {}
          try { URL.revokeObjectURL(htmlUrl) } catch (e3) {}
        }
        var parentNode = document.body || document.documentElement
        parentNode.appendChild(iframe)
        iframe.src = htmlUrl
      }
    } catch (err) {
      handleHandshakeFailure(session, 'Unable to start user script sandbox: ' + errorText(err))
      return
    }
    // A synchronous test transport may already have completed the handshake
    // while addEventListener() was being wired up; do not arm a stale timer.
    if (session.ready || session.cleaned) return
    session.handshakeTimer = setTimeout(function () {
      session.handshakeTimer = null
      if (session.dead || current !== session || session.ready) return
      handleHandshakeFailure(session, 'User script sandbox did not start in time (' + kind + ' transport)')
    }, handshakeTimeoutMs)
  }

  function loadScript(info) {
    if (current) cleanupSession(current)
    pendingInfo = normalizeScriptInfo(info)
    var kind = null
    if (preferred === 'worker') kind = canUseWorker() ? 'worker' : null
    else if (preferred === 'iframe') kind = canUseIframe() ? 'iframe' : null
    else if (canUseWorker()) kind = 'worker'
    else if (canUseIframe()) kind = 'iframe'
    if (!kind) {
      var reason
      if (preferred === 'worker' || (preferred === 'auto' && !canUseIframe())) reason = 'Web Worker transport is unavailable'
      else reason = 'sandboxed iframe transport is unavailable'
      emitInitFailed('Unable to start user script sandbox: ' + reason)
      return
    }
    begin(kind)
  }

  function sendAction(action, dataString) {
    var session = current
    if (!session || session.dead || !session.ready) return
    var data = typeof dataString === 'string' ? dataString : (dataString === null || dataString === undefined ? null : String(dataString))
    try {
      session.send({ __lx: 1, kind: 'action', action: String(action), data: data })
    } catch (err) {
      emit({ action: 'log', type: 'error', log: 'Failed to deliver action to user script: ' + errorText(err) })
    }
  }

  function destroy() {
    if (current) cleanupSession(current)
    pendingInfo = null
  }

  function getActiveTransport() {
    return current && !current.dead ? current.kind : null
  }

  return {
    loadScript: loadScript,
    sendAction: sendAction,
    destroy: destroy,
    getActiveTransport: getActiveTransport,
  }
}

export { INIT_FAILED_DATA }
