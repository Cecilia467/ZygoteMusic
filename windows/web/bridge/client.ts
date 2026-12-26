// Request/response RPC client on top of a BridgeTransport.
// See PROTOCOL.md. Kept DOM-free so it can be tested with a mock transport.

import {
  BridgeError,
  normalizeErrorCode,
  serializeRequest,
  type BridgeEvent,
  type BridgeRequest,
  type BridgeResponse,
} from './protocol.ts'
import { getTransport, type BridgeTransport } from './transport.ts'

export interface AbortSignalLike {
  aborted?: boolean
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
}

export interface RequestOptions {
  /** Milliseconds before the request rejects with TIMEOUT. 0 disables the timer (e.g. file pickers). Default 30000. */
  timeoutMs?: number
  /** Abort the pending request; the native side is not cancelled unless onAbort is supplied. */
  signal?: AbortSignalLike
  /** Called when `signal` aborts, before the promise rejects (used to send http.abort). */
  onAbort?: () => void
}

interface Pending {
  resolve: (value: any) => void
  reject: (err: BridgeError) => void
  timer: any
  cleanup: () => void
}

export type EventListener = (payload: any, event: string) => void

export class BridgeClient {
  readonly transport: BridgeTransport
  private nextId = 1
  private pending: { [id: number]: Pending } = {}
  private listeners: { [event: string]: EventListener[] } = {}
  private anyListeners: EventListener[] = []

  constructor(transport?: BridgeTransport) {
    this.transport = transport || getTransport()
    this.transport.onMessage((message) => { this.handleMessage(message) })
  }

  get available(): boolean {
    return this.transport.available
  }

  get kind(): string {
    return this.transport.kind
  }

  /**
   * Send one RPC request. Resolves with the native `result` value.
   * Rejects with BridgeError (code UNAVAILABLE/TIMEOUT/ABORTED or the native error code).
   */
  request<T = any>(method: string, params?: Record<string, unknown>, options?: RequestOptions): Promise<T> {
    if (!this.transport.available) {
      return Promise.reject(new BridgeError('UNAVAILABLE', 'Native bridge host is not available (running in a browser?)'))
    }
    const opts = options || {}
    const timeoutMs = opts.timeoutMs === undefined ? 30000 : opts.timeoutMs
    if (opts.signal && opts.signal.aborted) {
      return Promise.reject(new BridgeError('ABORTED', 'Request aborted before it was sent'))
    }
    const id = this.nextId++
    const request: BridgeRequest = { id, method, params: params || {} }
    let json: string
    try {
      json = serializeRequest(request)
    } catch (err) {
      return Promise.reject(err)
    }
    return new Promise<T>((resolve, reject) => {
      let timer: any = null
      let signal = opts.signal
      const onAbort = () => {
        const entry = this.pending[id]
        if (!entry) return
        delete this.pending[id]
        entry.cleanup()
        try { if (opts.onAbort) opts.onAbort() } catch {}
        entry.reject(new BridgeError('ABORTED', 'Request aborted'))
      }
      const cleanup = () => {
        if (timer != null) { clearTimeout(timer); timer = null }
        if (signal && signal.removeEventListener) {
          try { signal.removeEventListener('abort', onAbort) } catch {}
        }
        signal = undefined
      }
      const entry: Pending = {
        resolve: (value: any) => { cleanup(); resolve(value as T) },
        reject: (err: BridgeError) => { cleanup(); reject(err) },
        timer: null,
        cleanup,
      }
      this.pending[id] = entry
      if (signal && signal.addEventListener) {
        try { signal.addEventListener('abort', onAbort) } catch {}
      }
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          const current = this.pending[id]
          if (!current) return
          delete this.pending[id]
          current.cleanup()
          current.reject(new BridgeError('TIMEOUT', 'Bridge request timed out: ' + method + ' (' + timeoutMs + 'ms)'))
        }, timeoutMs)
        entry.timer = timer
      }
      try {
        this.transport.send(json)
      } catch (err) {
        const current = this.pending[id]
        if (current) {
          delete this.pending[id]
          current.cleanup()
          current.reject(new BridgeError('UNAVAILABLE', 'Failed to send bridge request: ' + String((err as Error)?.message ?? err)))
        }
      }
    })
  }

  /** Subscribe to a native event. Returns an unsubscribe function. */
  on(event: string, listener: EventListener): () => void {
    let list = this.listeners[event]
    if (!list) { list = []; this.listeners[event] = list }
    list.push(listener)
    return () => {
      const current = this.listeners[event]
      if (!current) return
      const index = current.indexOf(listener)
      if (index >= 0) current.splice(index, 1)
    }
  }

  /** Subscribe to every native event. */
  onAny(listener: EventListener): () => void {
    this.anyListeners.push(listener)
    return () => {
      const index = this.anyListeners.indexOf(listener)
      if (index >= 0) this.anyListeners.splice(index, 1)
    }
  }

  private handleMessage(message: BridgeResponse | BridgeEvent): void {
    if ((message as BridgeEvent).event !== undefined && (message as BridgeResponse).id === undefined) {
      const event = message as BridgeEvent
      this.emit(event.event, event.payload)
      return
    }
    const response = message as BridgeResponse
    const entry = this.pending[response.id]
    if (!entry) return
    delete this.pending[response.id]
    entry.cleanup()
    if (response.ok) {
      entry.resolve(response.result)
    } else {
      const error = (response as any).error || {}
      entry.reject(new BridgeError(normalizeErrorCode(error.code), error.message || 'Native bridge request failed', error.data))
    }
  }

  private emit(event: string, payload: unknown): void {
    const list = this.listeners[event]
    if (list) {
      for (const listener of list.slice()) {
        try { listener(payload, event) } catch (err) { setTimeout(() => { throw err }, 0) }
      }
    }
    for (const listener of this.anyListeners.slice()) {
      try { listener(payload, event) } catch (err) { setTimeout(() => { throw err }, 0) }
    }
  }
}

let client: BridgeClient | null = null

/** Shared client for the page. Re-created if the transport was swapped via setTransport(). */
export function getBridgeClient(): BridgeClient {
  const transport = getTransport()
  if (!client || client.transport !== transport) client = new BridgeClient(transport)
  return client
}
