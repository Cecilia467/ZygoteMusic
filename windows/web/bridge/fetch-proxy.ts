// window.fetch replacement for the UWP WebView.
//
// The WebView's fetch/XHR is subject to CORS; music APIs (NetEase, Kuwo, QQ,
// user scripts) do not send Access-Control-Allow-Origin, so direct requests
// from the page fail. When the native bridge is present and advertises the
// 'http' capability, installFetchProxy() routes absolute http(s) requests
// through native HttpClient (`http.fetch` / `http.abort`) and returns a
// fetch-compatible Response object. Everything else (relative URLs, data:
// URLs, browsers without the bridge) falls through to the original fetch.
//
// See PROTOCOL.md § HTTP.

import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode, binaryStringToBytes } from './codec.ts'
import { getBridgeClient } from './client.ts'
import { hasCapability, isUwpHost } from './transport.ts'

type Dict = { [name: string]: string }

function lowerHeaders(headers: any): Dict {
  const out: Dict = {}
  if (!headers) return out
  if (typeof headers.forEach === 'function' && typeof headers.get === 'function') {
    // Headers instance
    headers.forEach((value: any, key: any) => { out[String(key).toLowerCase()] = String(value) })
    return out
  }
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (pair && pair.length >= 2) out[String(pair[0]).toLowerCase()] = String(pair[1])
    }
    return out
  }
  if (typeof headers === 'object') {
    const keys = Object.keys(headers)
    for (const key of keys) {
      const value = headers[key]
      if (value == null) continue
      out[String(key).toLowerCase()] = String(value)
    }
  }
  return out
}

function makeHeaders(raw: any): any {
  const map = lowerHeaders(raw)
  const headers: any = {
    map,
    get(name: string) { const v = map[String(name).toLowerCase()]; return v === undefined ? null : v },
    has(name: string) { return Object.prototype.hasOwnProperty.call(map, String(name).toLowerCase()) },
    forEach(callback: (value: string, key: string, parent: any) => void) {
      Object.keys(map).forEach(key => { callback(map[key], key, headers) })
    },
    entries() { return Object.keys(map).map(key => [key, map[key]]) },
    keys() { return Object.keys(map) },
    values() { return Object.keys(map).map(key => map[key]) },
    raw() { return map },
  }
  return headers
}

function abortError(message?: string): Error {
  const err: any = new Error(message || 'Aborted')
  err.name = 'AbortError'
  return err
}

function readBlobBytes(blob: any): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    try {
      if (typeof blob.arrayBuffer === 'function') {
        blob.arrayBuffer().then((buf: ArrayBuffer) => resolve(new Uint8Array(buf)), reject)
        return
      }
      const reader = new FileReader()
      reader.onerror = () => reject(reader.error || new Error('Failed to read blob'))
      reader.onload = () => {
        const result = String(reader.result || '')
        const index = result.indexOf('base64,')
        resolve(base64ToBytes(index >= 0 ? result.slice(index + 7) : result))
      }
      reader.readAsDataURL(blob)
    } catch (err) {
      reject(err)
    }
  })
}

function readBlobText(blob: any): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      if (typeof blob.text === 'function') { blob.text().then(resolve, reject); return }
      const reader = new FileReader()
      reader.onerror = () => reject(reader.error || new Error('Failed to read blob'))
      reader.onload = () => resolve(String(reader.result || ''))
      reader.readAsText(blob)
    } catch (err) {
      reject(err)
    }
  })
}

interface SerializedBody {
  body?: string
  bodyEncoding: 'utf8' | 'base64' | 'none'
  contentType?: string
}

async function serializeBody(body: any, headers: Dict): Promise<SerializedBody> {
  if (body == null) return { bodyEncoding: 'none' }
  if (typeof body === 'string') return { body, bodyEncoding: 'utf8' }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return { body: body.toString(), bodyEncoding: 'utf8', contentType: headers['content-type'] || 'application/x-www-form-urlencoded;charset=UTF-8' }
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // Build a multipart body as raw bytes so binary parts survive; the whole
    // payload is sent base64-encoded to the native HTTP client.
    const boundary = '----ZygoteBoundary' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
    const chunks: Uint8Array[] = []
    const pushText = (text: string) => { chunks.push(utf8Encode(text)) }
    const parts: Array<[string, any]> = []
    const anyBody: any = body
    if (typeof anyBody.forEach === 'function') {
      anyBody.forEach((value: any, key: any) => { parts.push([String(key), value]) })
    } else if (typeof anyBody.entries === 'function') {
      for (const pair of anyBody.entries()) parts.push([String(pair[0]), pair[1]])
    }
    for (const [name, value] of parts) {
      pushText('--' + boundary + '\r\n')
      const escapedName = name.replace(/"/g, '%22')
      const isBlob = typeof Blob !== 'undefined' && value instanceof Blob
      if (isBlob) {
        const valueAny: any = value
        const filename = typeof valueAny.name === 'string' && valueAny.name ? valueAny.name : 'blob'
        pushText('Content-Disposition: form-data; name="' + escapedName + '"; filename="' + filename.replace(/"/g, '%22') + '"\r\n')
        pushText('Content-Type: ' + (value.type || 'application/octet-stream') + '\r\n\r\n')
        const bytes = await readBlobBytes(value)
        chunks.push(bytes)
        pushText('\r\n')
      } else {
        pushText('Content-Disposition: form-data; name="' + escapedName + '"\r\n\r\n')
        pushText(value == null ? '' : String(value))
        pushText('\r\n')
      }
    }
    pushText('--' + boundary + '--\r\n')
    let total = 0
    for (const chunk of chunks) total += chunk.length
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length }
    return { body: bytesToBase64(merged), bodyEncoding: 'base64', contentType: 'multipart/form-data; boundary=' + boundary }
  }
  if (typeof ArrayBuffer !== 'undefined') {
    if (body instanceof ArrayBuffer) return { body: bytesToBase64(new Uint8Array(body)), bodyEncoding: 'base64' }
    if (ArrayBuffer.isView && ArrayBuffer.isView(body)) {
      const view = body as ArrayBufferView
      return { body: bytesToBase64(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)), bodyEncoding: 'base64' }
    }
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return { body: bytesToBase64(await readBlobBytes(body)), bodyEncoding: 'base64', contentType: body.type || undefined }
  }
  // Unknown body type: fall back to string conversion (RN's fetch does similar).
  return { body: String(body), bodyEncoding: 'utf8' }
}

function makeResponse(res: any, requestUrl: string): any {
  const status = typeof res.status === 'number' ? res.status : 0
  const headers = makeHeaders(res.headers || {})
  let cachedText: string | null = null
  let cachedBytes: Uint8Array | null = null
  const isBase64 = res.bodyEncoding === 'base64'
  const getText = (): string => {
    if (cachedText == null) cachedText = isBase64 ? utf8Decode(base64ToBytes(String(res.body || ''))) : String(res.body == null ? '' : res.body)
    return cachedText
  }
  const getBytes = (): Uint8Array => {
    if (cachedBytes == null) cachedBytes = isBase64 ? base64ToBytes(String(res.body || '')) : utf8Encode(String(res.body == null ? '' : res.body))
    return cachedBytes
  }
  const ok = typeof res.ok === 'boolean' ? res.ok : status >= 200 && status < 300
  const response: any = {
    ok,
    status,
    statusText: res.statusText || '',
    url: res.url || requestUrl,
    headers,
    redirected: false,
    type: 'basic',
    bodyUsed: false,
    text() {
      response.bodyUsed = true
      return Promise.resolve(getText())
    },
    json() {
      response.bodyUsed = true
      return new Promise((resolve, reject) => {
        try { resolve(JSON.parse(getText())) } catch (err) { reject(err) }
      })
    },
    arrayBuffer() {
      response.bodyUsed = true
      const bytes = getBytes()
      return Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    },
    blob() {
      response.bodyUsed = true
      const bytes = getBytes()
      try {
        return Promise.resolve(new Blob([bytes as any], { type: headers.get('content-type') || '' }))
      } catch (err) {
        return Promise.reject(err)
      }
    },
    clone() {
      return makeResponse(res, requestUrl)
    },
  }
  return response
}

let requestSeed = 0

async function proxyFetch(input: any, init?: any): Promise<any> {
  const options: any = init || {}
  let url = ''
  let method = options.method || 'GET'
  let headers: Dict = {}
  let body: any = options.body
  let signal: any = options.signal
  if (typeof input === 'string') {
    url = input
  } else if (input && typeof input.url === 'string') {
    url = input.url
    if (!options.method && input.method) method = input.method
    headers = lowerHeaders(input.headers)
    if (input.signal) signal = signal || input.signal
    if (body === undefined && input.body != null && !/^(GET|HEAD)$/i.test(method)) {
      try {
        if (typeof input.arrayBuffer === 'function') body = new Uint8Array(await input.arrayBuffer())
        else if (typeof input.text === 'function') body = await input.text()
      } catch {}
    }
  } else {
    url = String(input == null ? '' : input)
  }
  method = String(method || 'GET').toUpperCase()
  // Merge init.headers over request headers (case-insensitive).
  const initHeaders = lowerHeaders(options.headers)
  Object.keys(initHeaders).forEach(key => { headers[key] = initHeaders[key] })

  const serialized = /^(GET|HEAD)$/i.test(method) ? { bodyEncoding: 'none' as const } : await serializeBody(body, headers)
  if (serialized.contentType) {
    // FormData: the app sets `Content-Type: multipart/form-data` without a
    // boundary, so the boundary we generated must win. URLSearchParams / Blob
    // only fill in a missing content-type.
    if (!headers['content-type'] || serialized.contentType.indexOf('multipart/form-data; boundary=') === 0) {
      headers['content-type'] = serialized.contentType
    }
  }

  if (signal && signal.aborted) throw abortError('Aborted')

  const requestId = 'http_' + (++requestSeed) + '_' + Math.random().toString(36).slice(2, 8)
  let aborted = false
  // UWP / EdgeHTML: outbound HTTPS from the AppContainer frequently stalls
  // after the first handshake on Windows 10 1904x (HTTP works reliably). For
  // https:// calls, try the plain-HTTP equivalent first without following
  // redirects; only if that fails or redirects back to HTTPS do we use TLS.
  const originalUrl = url
  const useHttpFirst = /^https:\/\//i.test(url)
  let activeRequestId = requestId
  const params: any = {
    requestId,
    url: useHttpFirst ? url.replace(/^https:/i, 'http:') : url,
    method,
    headers,
    responseType: 'auto',
    followRedirects: !useHttpFirst,
  }
  if (serialized.body !== undefined) {
    params.body = serialized.body
    params.bodyEncoding = serialized.bodyEncoding
  }
  if (typeof options.timeoutMs === 'number') params.timeoutMs = options.timeoutMs
  // Opt-in to the Windows system proxy (useful for LAN proxies / users who added a
  // loopback exemption). Default stays direct, matching the bridge's historical behaviour.
  if ((options as any)?.useProxy === true) params.useProxy = true

  let result: any
  const client = getBridgeClient()
  const runFetch = async() => client.request('http.fetch', params, {
    timeoutMs: 0,
    signal,
    onAbort: () => {
      aborted = true
      try { void client.request('http.abort', { requestId: activeRequestId }, { timeoutMs: 3000 }).catch(() => {}) } catch {}
    },
  })
  try {
    result = await runFetch()
    if (useHttpFirst && result && typeof result === 'object' && result.status === 0) {
      if (aborted || (signal && signal.aborted)) throw abortError('Aborted')
      activeRequestId = requestId + '_tls'
      params.requestId = activeRequestId
      params.url = originalUrl
      params.followRedirects = true
      result = await runFetch()
    }
  } catch (err: any) {
    if (aborted || (err && err.code === 'ABORTED')) throw abortError('Aborted')
    if (err && err.code === 'TIMEOUT') throw new Error('request timeout')
    if (err && err.code === 'UNAVAILABLE') throw new TypeError('Network request failed')
    throw new TypeError('Network request failed')
  }
  if (aborted) throw abortError('Aborted')
  if (!result || typeof result !== 'object') throw new TypeError('Network request failed')
  if (result.status === 0 && !result.ok) {
    const message = String(result.body || '')
    if (/abort|cancel/i.test(message)) throw abortError('Aborted')
    // Keep the native reason (timeout / response too large / TLS / DNS) instead
    // of collapsing every failure into "Network request failed".
    const generic = !message || /^network (error|request failed)$/i.test(message)
    const error = new TypeError(generic ? 'Network request failed' : message)
    if (/timed out|timeout/i.test(message)) (error as any).code = 'TIMEOUT'
    throw error
  }
  // Expose the URL the caller requested (https), even when the HTTP-first
  // transport fetched the plain-HTTP equivalent internally.
  return makeResponse({ ...result, url: originalUrl }, originalUrl)
}

/** Install the fetch proxy. Returns true when it was installed. */
export function installFetchProxy(): boolean {
  if (typeof window === 'undefined') return false
  const w: any = window
  if (w.__ZYGOTE_FETCH_PROXY_INSTALLED__) return true
  if (!isUwpHost() || !hasCapability('http')) return false
  const original = typeof w.fetch === 'function' ? w.fetch.bind(w) : null
  w.__ZYGOTE_ORIGINAL_FETCH__ = original
  w.fetch = function zygoteFetch(input: any, init?: any): Promise<any> {
    let url = ''
    if (typeof input === 'string') url = input
    else if (input && typeof input.url === 'string') url = input.url
    else url = String(input == null ? '' : input)
    if (!/^https?:\/\//i.test(url)) {
      if (original) return original(input, init)
      return Promise.reject(new TypeError('Network request failed'))
    }
    return proxyFetch(input, init)
  }
  // Also expose on globalThis for modules that captured `global.fetch`.
  if (typeof globalThis !== 'undefined' && (globalThis as any) !== w) (globalThis as any).fetch = w.fetch
  w.__ZYGOTE_FETCH_PROXY_INSTALLED__ = true
  return true
}

export function uninstallFetchProxy(): void {
  if (typeof window === 'undefined') return
  const w: any = window
  if (!w.__ZYGOTE_FETCH_PROXY_INSTALLED__) return
  if (w.__ZYGOTE_ORIGINAL_FETCH__) w.fetch = w.__ZYGOTE_ORIGINAL_FETCH__
  w.__ZYGOTE_FETCH_PROXY_INSTALLED__ = false
}

export function isFetchProxyInstalled(): boolean {
  return typeof window !== 'undefined' && !!(window as any).__ZYGOTE_FETCH_PROXY_INSTALLED__
}

// Re-exported for tests.
export const __testing = { makeResponse, lowerHeaders, serializeBody, binaryStringToBytes }
