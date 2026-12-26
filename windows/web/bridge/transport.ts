// Transport layer: detects the UWP WebView host and moves JSON strings
// between JS and C#. See PROTOCOL.md.
//
// UWP (Windows 10 Mobile 1703 / desktop EdgeHTML WebView):
//   JS -> native : window.external.notify(jsonString)
//   native -> JS : window.__ZYGOTE_UWP_DISPATCH__(json)
// WebView2 (if the shell is ever hosted there):
//   JS -> native : window.chrome.webview.postMessage(jsonString)
//   native -> JS : window.chrome.webview.addEventListener('message', e => e.data)
//
// Nothing here touches the network or storage; a mock host can be installed in
// tests via createMockTransport().

import { parseIncoming, type BridgeEvent, type BridgeResponse, type UwpHostInfo } from './protocol.ts'

export type IncomingHandler = (message: BridgeResponse | BridgeEvent) => void

/**
 * Build the function the C# shell calls as window.__ZYGOTE_UWP_DISPATCH__.
 *
 * Handles both single messages and the shell's outbound chunking: responses
 * larger than ~480 KB are split by MainPage.InvokeDispatchAsync into
 * `{__zygoteChunk:{transfer, seq, total, data}}` envelopes (data = a substring
 * of the original JSON). Chunks are buffered per transfer id and parsed once
 * the final one arrives. `raw` may be a JSON string or an already-decoded
 * object (the shell injects object literals via InvokeScriptAsync).
 */
export function createDispatchHandler(onMessage: IncomingHandler): (raw: unknown) => void {
  const transfers: { [transfer: string]: { total: number, parts: string[], received: number } } = {}
  return function dispatch(raw: unknown): void {
    let value: unknown = raw
    if (typeof raw === 'string') {
      try {
        value = JSON.parse(raw)
      } catch {
        return
      }
    }
    if (value && typeof value === 'object' && (value as any).__zygoteChunk) {
      const chunk = (value as any).__zygoteChunk
      const transfer = String(chunk.transfer == null ? '' : chunk.transfer)
      const total = Number(chunk.total) || 0
      const seq = Number(chunk.seq) || 0
      if (!transfer || total <= 0 || seq < 0 || seq >= total) return
      let entry = transfers[transfer]
      if (!entry) {
        entry = { total, parts: new Array<string>(total), received: 0 }
        transfers[transfer] = entry
      }
      if (entry.parts[seq] === undefined) {
        entry.parts[seq] = typeof chunk.data === 'string' ? chunk.data : ''
        entry.received++
      }
      if (entry.received >= entry.total) {
        const joined = entry.parts.join('')
        delete transfers[transfer]
        let parsedValue: unknown
        try {
          parsedValue = JSON.parse(joined)
        } catch {
          return
        }
        const parsed = parseIncoming(parsedValue)
        if (parsed) onMessage(parsed)
      }
      return
    }
    const parsed = parseIncoming(value)
    if (parsed) onMessage(parsed)
  }
}

export interface BridgeTransport {
  /** Human readable kind, used in diagnostics. */
  readonly kind: 'uwp' | 'webview2' | 'none'
  /** True when a native host is present. */
  readonly available: boolean
  /** Send one already-serialised request envelope. */
  send(json: string): void
  /** Register the single incoming-message handler. Returns an unsubscribe fn. */
  onMessage(handler: IncomingHandler): () => void
}

function getWindow(): any {
  return typeof window !== 'undefined' ? window : undefined
}

/** Read the host marker injected by the C# shell. */
export function getHostInfo(): UwpHostInfo | null {
  const w = getWindow()
  if (!w) return null
  const info = w.__ZYGOTE_UWP__
  if (info && typeof info === 'object') return info as UwpHostInfo
  // Fallback: some early shells only expose window.external.notify. Only treat
  // that as UWP when the explicit marker or a capability flag is present, so a
  // plain browser (where window.external may exist as an empty object) is not
  // mistaken for the host.
  return null
}

export function isUwpHost(): boolean {
  const w = getWindow()
  if (!w) return false
  const info = getHostInfo()
  if (info && (info.platform === 'uwp' || info.host === 'ZygoteUwp' || info.version != null)) return true
  return false
}

export function isWebView2Host(): boolean {
  const w = getWindow()
  if (!w) return false
  const info = getHostInfo()
  if (info && info.platform === 'webview2') return true
  return !!(w.chrome && w.chrome.webview && typeof w.chrome.webview.postMessage === 'function' && w.__ZYGOTE_UWP__)
}

/** Host capabilities advertised by the shell. Unknown => assume core set. */
export function getCapabilities(): string[] {
  const info = getHostInfo()
  if (info && Array.isArray(info.capabilities) && info.capabilities.length) return info.capabilities
  return ['app', 'window', 'device', 'locale', 'clipboard', 'share', 'notifications', 'storage', 'files', 'http']
}

export function hasCapability(name: string): boolean {
  return getCapabilities().indexOf(name) !== -1
}

class NoopTransport implements BridgeTransport {
  readonly kind = 'none' as const
  readonly available = false
  send(): void {
    throw new Error('No native bridge host is available')
  }
  onMessage(): () => void {
    return () => {}
  }
}

class ExternalNotifyTransport implements BridgeTransport {
  readonly kind = 'uwp' as const
  readonly available = true
  private handler: IncomingHandler | null = null
  private listening = false

  send(json: string): void {
    const w = getWindow()
    if (!w) throw new Error('window is not available')
    // Direct path: window.external.notify (ScriptNotify). On some EdgeHTML
    // WebViews (notably Windows 10 Mobile 1703, and desktop when
    // IsScriptNotifyAllowed is not set) window.external exists but has no
    // notify method, or the call throws. Then fall back to the outbox: the
    // envelope is queued in window.__ZYGOTE_UWP_OUTBOX__ and the shell drains
    // it via window.__ZYGOTE_DRAIN_OUTBOX__() from InvokeScriptAsync (see
    // PROTOCOL.md § Transport fallback). The host can also force the outbox by
    // setting __ZYGOTE_UWP__.useOutbox = true.
    const info = getHostInfo()
    const forceOutbox = !!(info && (info as any).useOutbox === true)
    const external = w.external
    if (!forceOutbox && external && typeof external.notify === 'function') {
      try {
        external.notify(json)
        return
      } catch (err) {
        // Fall through to the outbox.
      }
    }
    this.enqueue(w, json)
  }

  /** Queue one envelope for the shell to drain. */
  enqueue(w: any, json: string): void {
    let queue: string[] = w.__ZYGOTE_UWP_OUTBOX__
    if (!queue || typeof queue.push !== 'function') {
      queue = []
      w.__ZYGOTE_UWP_OUTBOX__ = queue
    }
    queue.push(json)
  }

  onMessage(handler: IncomingHandler): () => void {
    this.handler = handler
    this.install()
    return () => {
      if (this.handler === handler) this.handler = null
    }
  }

  /** Install (idempotently) the global dispatch hook the native shell calls. */
  install(): void {
    if (this.listening) return
    const w = getWindow()
    if (!w) return
    this.listening = true
    const self = this
    const dispatch = createDispatchHandler((message) => {
      if (self.handler) self.handler(message)
    })
    w.__ZYGOTE_UWP_DISPATCH__ = dispatch
    // Convenience alias for hosts/tests that use the lower-case name.
    w.__zygoteBridgeReceive = dispatch
    // Outbox fallback: the shell drains one envelope per call (empty string
    // when idle). Responses/events still travel through the dispatch hook.
    if (!Array.isArray(w.__ZYGOTE_UWP_OUTBOX__)) w.__ZYGOTE_UWP_OUTBOX__ = []
    w.__ZYGOTE_DRAIN_OUTBOX__ = function (): string {
      const queue: string[] = w.__ZYGOTE_UWP_OUTBOX__
      if (!queue || !queue.length) return ''
      return queue.shift() as string
    }
    // Alias with a more explicit name for shell code.
    w.__ZYGOTE_UWP_DRAIN_OUTBOX__ = w.__ZYGOTE_DRAIN_OUTBOX__
    // Batched drain: one InvokeScriptAsync round-trip returns up to 64 queued envelopes as a JSON
    // array. The shell dispatches them concurrently, removing the per-RPC WebView round-trip that
    // made bursts of storage/http calls take hundreds of milliseconds.
    w.__ZYGOTE_DRAIN_OUTBOX_BATCH__ = function (): string {
      const queue: string[] = w.__ZYGOTE_UWP_OUTBOX__
      if (!queue || !queue.length) return '[]'
      return JSON.stringify(queue.splice(0, Math.min(queue.length, 64)))
    }
  }
}

class WebView2Transport implements BridgeTransport {
  readonly kind = 'webview2' as const
  readonly available = true
  private handler: IncomingHandler | null = null
  private listening = false

  send(json: string): void {
    const w = getWindow()
    if (!w || !w.chrome || !w.chrome.webview) throw new Error('window.chrome.webview is not available')
    w.chrome.webview.postMessage(json)
  }

  onMessage(handler: IncomingHandler): () => void {
    this.handler = handler
    this.install()
    return () => {
      if (this.handler === handler) this.handler = null
    }
  }

  install(): void {
    if (this.listening) return
    const w = getWindow()
    if (!w || !w.chrome || !w.chrome.webview) return
    this.listening = true
    const self = this
    const dispatch = createDispatchHandler((message) => {
      if (self.handler) self.handler(message)
    })
    w.chrome.webview.addEventListener('message', function (event: any) {
      dispatch(event && event.data)
    })
    // WebView2 hosts may still call the UWP-style global dispatch.
    w.__ZYGOTE_UWP_DISPATCH__ = dispatch
  }
}

let cached: BridgeTransport | null = null

/** Detect (and cache) the transport for this page. */
export function getTransport(): BridgeTransport {
  if (cached) return cached
  if (typeof window === 'undefined') {
    cached = new NoopTransport()
    return cached
  }
  if (isWebView2Host()) cached = new WebView2Transport()
  else if (isUwpHost()) cached = new ExternalNotifyTransport()
  else cached = new NoopTransport()
  return cached
}

/** Test seam: install a custom transport (pass null to reset detection). */
export function setTransport(transport: BridgeTransport | null): void {
  cached = transport
}

/**
 * In-memory transport pair for tests: `clientTransport` is handed to the
 * BridgeClient, `host` receives outgoing requests and can push responses or
 * events back. No browser APIs involved.
 */
export function createMockTransport(): {
  clientTransport: BridgeTransport
  host: {
    onRequest: (fn: (request: { id: number, method: string, params?: Record<string, unknown> }) => void) => void
    respond: (id: number, result?: unknown) => void
    fail: (id: number, error: { code?: string, message?: string }) => void
    emit: (event: string, payload?: unknown) => void
    sent: string[]
  }
} {
  let handler: IncomingHandler | null = null
  let requestHandler: ((request: { id: number, method: string, params?: Record<string, unknown> }) => void) | null = null
  const sent: string[] = []
  const deliver = (message: BridgeResponse | BridgeEvent): void => {
    if (handler) handler(message)
  }
  const clientTransport: BridgeTransport = {
    kind: 'uwp',
    available: true,
    send(json: string) {
      sent.push(json)
      let request: { id: number, method: string, params?: Record<string, unknown> }
      try {
        request = JSON.parse(json)
      } catch {
        return
      }
      if (requestHandler) requestHandler(request)
    },
    onMessage(fn: IncomingHandler) {
      handler = fn
      return () => {
        if (handler === fn) handler = null
      }
    },
  }
  return {
    clientTransport,
    host: {
      onRequest(fn) { requestHandler = fn },
      respond(id, result) { deliver({ id, ok: true, result }) },
      fail(id, error) { deliver({ id, ok: false, error }) },
      emit(event, payload) { deliver({ event, payload }) },
      sent,
    },
  }
}

export { ExternalNotifyTransport }
