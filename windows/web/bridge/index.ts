// Typed facade over the UWP native bridge.
//
// Every method maps 1:1 to a method implemented by windows/ZygoteUwp and
// documented in PROTOCOL.md. When no native host is present (plain browser
// dev), `bridge.available` is false and requests reject with BridgeError
// code UNAVAILABLE; the shims in windows/web/shims/native decide which
// browser fallback to use instead.

import { BridgeError, NATIVE_EVENTS, PROTOCOL_VERSION } from './protocol.ts'
import { getBridgeClient, type RequestOptions } from './client.ts'
import { getCapabilities, getHostInfo, hasCapability, isUwpHost, type BridgeTransport } from './transport.ts'

export { BridgeError, NATIVE_EVENTS, PROTOCOL_VERSION }
export { getBridgeClient, BridgeClient } from './client.ts'
export type { RequestOptions, AbortSignalLike } from './client.ts'
export { getHostInfo, isUwpHost, getCapabilities, hasCapability, getTransport, setTransport, createMockTransport } from './transport.ts'
export type { BridgeTransport, IncomingHandler } from './transport.ts'
export { installFetchProxy, uninstallFetchProxy, isFetchProxyInstalled } from './fetch-proxy.ts'

export interface BridgeFileInfo {
  /** Opaque id for picked/saved files (accepted wherever `path` is accepted). */
  id?: string
  name: string
  path: string
  size?: number
  lastModified?: number
  mime?: string
  /** Present on files.pickFile results when `toPath` was supplied. */
  data?: string
}

export interface BridgeDownloadProgress {
  jobId: string | number
  bytesWritten: number
  contentLength: number
}

export interface BridgeDownloadResult {
  statusCode: number
  bytesWritten: number
  path: string | null
  name?: string
  jobId?: string | number
  cancelled?: boolean
  error?: string
}

export interface BridgeHttpResponse {
  ok: boolean
  status: number
  statusText: string
  url: string
  headers: { [name: string]: string }
  body: string
  bodyEncoding: 'utf8' | 'base64'
  size?: number
  contentType?: string
}

export interface BridgeHttpRequest {
  url: string
  method?: string
  headers?: { [name: string]: string }
  body?: string
  bodyEncoding?: 'utf8' | 'base64' | 'none'
  responseType?: 'auto' | 'text' | 'base64'
  timeoutMs?: number
  followRedirects?: boolean
  requestId?: string
}

export interface BridgeWindowInfo {
  width: number
  height: number
  scale: number
  insets: { top: number, right: number, bottom: number, left: number }
  fullscreen?: boolean
  isMobile?: boolean
}

function call<T>(method: string, params?: Record<string, unknown>, options?: RequestOptions): Promise<T> {
  return getBridgeClient().request<T>(method, params, options)
}

export const bridge = {
  get available(): boolean {
    return isUwpHost() && getBridgeClient().available
  },

  get kind(): string {
    return getBridgeClient().kind
  },

  /** Low-level escape hatch for methods not wrapped below. */
  request: call,

  on(event: string, listener: (payload: any) => void): () => void {
    return getBridgeClient().on(event, listener)
  },

  onAny(listener: (payload: any, event: string) => void): () => void {
    return getBridgeClient().onAny(listener)
  },

  app: {
    info: () => call<Record<string, any>>('app.info'),
    exit: () => call<boolean>('app.exit'),
    setKeepAwake: (enabled: boolean) => call<{ enabled: boolean }>('app.setKeepAwake', { enabled }),
    setStatusBar: (options: { visible?: boolean, color?: string, foreground?: string }) => call<{ supported: boolean, visible?: boolean, height?: number }>('app.setStatusBar', options),
  },

  window: {
    getInfo: () => call<BridgeWindowInfo>('window.getInfo'),
    setFullscreen: (fullscreen: boolean) => call<{ fullscreen: boolean }>('window.setFullscreen', { fullscreen }),
    setSize: (width: number, height: number) => call<{ width: number, height: number, applied: boolean }>('window.setSize', { width, height }),
    setTitle: (title: string) => call<{ title: string }>('window.setTitle', { title }),
  },

  device: {
    info: () => call<Record<string, any>>('device.info'),
  },

  locale: {
    get: () => call<{ language: string, languages: string[], region?: string, calendar?: string, clock?: string, timeZone?: string }>('locale.get'),
  },

  clipboard: {
    getText: () => call<{ text: string }>('clipboard.getText').then(r => r.text),
    setText: (text: string) => call<{ ok: boolean }>('clipboard.setText', { text }),
  },

  share: {
    text: (payload: { title?: string, text?: string, url?: string }) => call<{ shown: boolean }>('share.text', payload),
  },

  notifications: {
    show: (payload: { id?: string, title: string, body?: string, silent?: boolean }) => call<{ shown: boolean, id?: string }>('notifications.show', payload),
    cancel: (id?: string) => call<{ cancelled: boolean }>('notifications.cancel', { id }),
    clear: () => call<{ cleared: boolean }>('notifications.clear'),
    schedule: (payload: { id: string, title: string, body?: string, deliverAt: number }) => call<{ scheduled: boolean }>('notifications.schedule', payload),
    cancelScheduled: (id: string) => call<boolean>('notifications.cancelScheduled', { id }),
  },

  storage: {
    get: (key: string) => call<{ value: string | null }>('storage.get', { key }).then(r => (r && r.value != null ? r.value : null)),
    set: (key: string, value: string) => call<boolean>('storage.set', { key, value }),
    remove: (key: string) => call<boolean>('storage.remove', { key }),
    keys: () => call<{ keys: string[] }>('storage.keys').then(r => (r && r.keys) || []),
    clear: () => call<boolean>('storage.clear'),
  },

  secure: {
    get: (key: string) => call<{ value: string | null }>('secure.get', { key }).then(r => (r && r.value != null ? r.value : null)),
    set: (key: string, value: string) => call<boolean>('secure.set', { key, value }),
    remove: (key: string) => call<boolean>('secure.remove', { key }),
    keys: () => call<{ keys: string[] }>('secure.keys').then(r => (r && r.keys) || []),
    clear: () => call<boolean>('secure.clear'),
  },

  files: {
    pickFile: (options?: { multiple?: boolean, types?: string[], startIn?: string }) => call<{ files: BridgeFileInfo[], cancelled?: boolean }>('files.pickFile', options || {}, { timeoutMs: 0 }),
    pickFolder: () => call<{ folder: { id: string, name: string, path: string } | null }>('files.pickFolder', {}, { timeoutMs: 0 }),
    saveFile: (options: { suggestedName: string, types?: string[], data?: string, encoding?: 'utf8' | 'base64', folderId?: string }) => call<BridgeFileInfo & { cancelled?: boolean }>('files.saveFile', options, { timeoutMs: 0 }),
    read: (params: { id?: string, path?: string, offset?: number, length?: number, encoding?: 'base64' | 'utf8' }) => call<{ data: string, encoding: string, size: number, offset: number, bytesRead: number, eof: boolean }>('files.read', params),
    write: (params: { id?: string, path?: string, data: string, encoding?: 'base64' | 'utf8', offset?: number, append?: boolean, folderId?: string }) => call<{ id?: string, path: string, size: number }>('files.write', params),
    download: (params: { url: string, path?: string, folderId?: string, suggestedName?: string, headers?: { [name: string]: string }, timeoutMs?: number, jobId?: string | number }, options?: RequestOptions) => call<BridgeDownloadResult>('files.download', params, options || { timeoutMs: 0 }),
    cancelDownload: (jobId: string | number) => call<{ cancelled: boolean, jobId?: string }>('files.cancelDownload', { jobId }),
    stat: (params: { id?: string, path?: string }) => call<{ name: string, path: string, size: number, isFolder: boolean, lastModified: number, mime?: string, id?: string }>('files.stat', params),
    list: (params: { id?: string, path?: string }) => call<{ entries: Array<{ name: string, path: string, size: number, isFolder: boolean, lastModified: number, mime?: string, id?: string }> }>('files.list', params),
    delete: (params: { id?: string, path?: string }) => call<boolean>('files.delete', params),
    mkdir: (path: string) => call<{ path: string }>('files.mkdir', { path }),
    exists: (path: string) => call<{ exists: boolean }>('files.exists', { path }).then(r => !!(r && r.exists)),
    move: (from: string, to: string) => call<{ path: string }>('files.move', { from, to }),
    copy: (from: string, to: string) => call<{ path: string }>('files.copy', { from, to }),
  },

  http: {
    fetch: (params: BridgeHttpRequest, options?: RequestOptions) => call<BridgeHttpResponse>('http.fetch', params as unknown as Record<string, unknown>, options || { timeoutMs: 0 }),
    abort: (requestId: string) => call<boolean>('http.abort', { requestId }),
  },

  system: {
    openUrl: (url: string) => call<{ opened: boolean }>('system.openUrl', { url }),
  },

  log: {
    write: (message: string, level = 'info') => call<boolean>('log.write', { level, message }),
  },
}

export type BridgeApi = typeof bridge
export default bridge
