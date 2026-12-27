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

// ---------------------------------------------------------------------------
// HTTPS transport policy (audit S-02 / S-07 / S-29)
// ---------------------------------------------------------------------------
// The UWP AppContainer's TLS stack can stall after the first handshake, so for
// a narrow class of requests we probe the plain-HTTP equivalent first. Plain
// HTTP is only ever used for requests that cannot leak credentials or trigger
// side effects:
//   - method GET or HEAD (safe, idempotent),
//   - no credential-like headers (Authorization, Cookie, X-Api-Key, X-Token, …),
//   - no userinfo (`user:pass@host`) and no credential-like query parameter
//     (token, key, sign, ck, session, …) in the URL.
// Everything else (POST/PUT/PATCH/DELETE, requests with auth headers, tokens or
// signatures in the URL) goes straight to HTTPS and is never downgraded.
//
// A redirect / 4xx / 5xx answer from the HTTP probe is not trusted as final:
// HTTPS-only sites commonly answer port 80 with `301 → https` or 403/404. We
// make one short, bounded TLS attempt and only keep the plain-HTTP answer when
// TLS is unreachable (so HTTPS-only sites work when TLS is healthy without
// making every missing resource wait for a full timeout). Timeouts never
// trigger a second attempt, and any TLS retry shares the caller's overall
// timeout budget instead of doubling it.
const TLS_FALLBACK_TIMEOUT_MS = 2000
const DEFAULT_TIMEOUT_MS = 30000
// The native `http.fetch` guard fires at `timeoutMs + 2500ms`.
const NATIVE_GUARD_EXTRA_MS = 2500

const SENSITIVE_HEADER_NAMES: { [name: string]: true } = {
  authorization: true,
  'proxy-authorization': true,
  cookie: true,
  cookie2: true,
  'set-cookie': true,
  'www-authenticate': true,
  'proxy-authenticate': true,
  'x-api-key': true,
  'api-key': true,
  apikey: true,
  'x-auth-token': true,
  'x-access-token': true,
  'x-token': true,
  'x-csrf-token': true,
  'x-xsrf-token': true,
  'x-session-token': true,
  'x-amz-security-token': true,
  'x-client-secret': true,
  'x-signature': true,
  'x-sign': true,
  'x-cookie': true,
  'x-credential': true,
}
// `x-api-key` / `x-auth-token` style names, plus any name ending in a secret
// word. Deliberately does not match ordinary request headers (Accept, Referer,
// User-Agent, X-Requested-With, `lx`, `channel`, `g_tk`, …).
const SENSITIVE_HEADER_PATTERN = /(?:^|[-_])(?:auth|authorization|token|secret|password|passwd|passphrase|cookie|session|credential|signature|sign|apikey|api-key|api_key|access-key|access_key|private-key|private_key)(?:$|[-_])|(?:token|secret|password|signature|cookie|credential)$/

const SENSITIVE_QUERY_NAMES: { [name: string]: true } = {
  token: true,
  access_token: true,
  refresh_token: true,
  id_token: true,
  auth_token: true,
  authtoken: true,
  tokenid: true,
  auth: true,
  authorization: true,
  auth_key: true,
  authkey: true,
  key: true,
  api_key: true,
  apikey: true,
  access_key: true,
  accesskey: true,
  secret: true,
  secret_key: true,
  client_secret: true,
  app_secret: true,
  password: true,
  passwd: true,
  pwd: true,
  cookie: true,
  cookies: true,
  ck: true,
  session: true,
  sessionid: true,
  session_id: true,
  jsessionid: true,
  phpsessid: true,
  sid: true,
  credential: true,
  credentials: true,
  signature: true,
  sign: true,
  sig: true,
  ticket: true,
  sso: true,
  sso_token: true,
  csrf: true,
  csrf_token: true,
  xsrf: true,
  xsrf_token: true,
  _xsrf: true,
  skey: true,
  p_skey: true,
  pskey: true,
}

function isSensitiveHeaderName(name: string): boolean {
  const lower = String(name || '').toLowerCase()
  if (!lower) return false
  if (SENSITIVE_HEADER_NAMES[lower]) return true
  return SENSITIVE_HEADER_PATTERN.test(lower)
}

function hasSensitiveHeaders(headers: Dict): boolean {
  const names = Object.keys(headers || {})
  for (const name of names) {
    if (isSensitiveHeaderName(name)) return true
  }
  return false
}

function isSensitiveQueryName(rawName: string): boolean {
  let name = String(rawName || '').toLowerCase()
  try { name = decodeURIComponent(name.replace(/\+/g, ' ')) } catch {}
  if (SENSITIVE_QUERY_NAMES[name]) return true
  // Compound names such as `user_token`, `access-token`, `clientSecret`.
  return /(?:^|[-_])(?:token|secret|password|passwd|signature|credential)(?:$|[-_])/.test(name) ||
    /(?:token|secret|password|signature)$/.test(name)
}

/**
 * True when the URL carries credentials: `user:pass@host` userinfo, or a
 * credential-like query parameter (token / key / sign / ck / session / …).
 * Implemented without the URL/URLSearchParams API so it also works on
 * EdgeHTML 15, where URLSearchParams is missing.
 */
function urlHasCredentials(url: string): boolean {
  const authorityMatch = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(String(url || ''))
  if (authorityMatch && authorityMatch[1].indexOf('@') >= 0) return true
  const queryIndex = url.indexOf('?')
  if (queryIndex < 0) return false
  const hashIndex = url.indexOf('#', queryIndex)
  const query = url.slice(queryIndex + 1, hashIndex >= 0 ? hashIndex : url.length)
  if (!query) return false
  const pairs = query.split('&')
  for (const pair of pairs) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    const rawName = eq >= 0 ? pair.slice(0, eq) : pair
    if (isSensitiveQueryName(rawName)) return true
  }
  return false
}

/**
 * Whether an https URL may be probed over plain HTTP first. Only safe,
 * credential-free GET/HEAD requests qualify; anything else goes straight to
 * TLS (audit S-02).
 */
function canUseHttpFirst(url: string, method: string, headers: Dict): boolean {
  if (!/^https:\/\//i.test(url)) return false
  if (method !== 'GET' && method !== 'HEAD') return false
  if (hasSensitiveHeaders(headers)) return false
  if (urlHasCredentials(url)) return false
  return true
}

function isTimeoutFailure(result: any): boolean {
  if (!result || typeof result !== 'object' || result.status !== 0) return false
  return /timed out|timeout/i.test(String(result.body == null ? '' : result.body))
}

function isAbortFailure(result: any): boolean {
  if (!result || typeof result !== 'object' || result.status !== 0) return false
  return /abort|cancel/i.test(String(result.body == null ? '' : result.body))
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
    if (cachedText == null) {
      cachedText = isBase64 ? utf8Decode(base64ToBytes(String(res.body || ''))) : String(res.body == null ? '' : res.body)
      // The native side decodes UTF-8 without stripping a leading BOM; browser
      // Response.text()/json() do strip it. Match that so JSON.parse works on
      // BOM-prefixed API/source responses (audit S-15). Raw bytes are untouched.
      if (cachedText.charCodeAt(0) === 0xFEFF) cachedText = cachedText.slice(1)
    }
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
  // after the first handshake on Windows 10 1904x (HTTP works reliably). Only
  // safe, credential-free GET/HEAD requests may probe the plain-HTTP equivalent
  // first; see the HTTPS transport policy above (audit S-02/S-07/S-29).
  const originalUrl = url
  const useHttpFirst = canUseHttpFirst(url, method, headers)
  const callerTimeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_TIMEOUT_MS
  const startedAt = Date.now()
  // The native guard fires at timeoutMs + 2.5s; share one overall budget
  // between the HTTP probe and the TLS fallback so a retry can never double the
  // caller's wait (audit S-29).
  const totalBudgetMs = callerTimeoutMs + NATIVE_GUARD_EXTRA_MS
  const remainingTimeoutMs = () => Math.max(500, totalBudgetMs - (Date.now() - startedAt) - NATIVE_GUARD_EXTRA_MS)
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
  if (useHttpFirst) params.timeoutMs = callerTimeoutMs
  else if (typeof options.timeoutMs === 'number') params.timeoutMs = options.timeoutMs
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
      if (aborted || (signal && signal.aborted) || isAbortFailure(result)) throw abortError('Aborted')
      // A native timeout is a real timeout: retrying over TLS would double the
      // wait for a host that is simply slow or unreachable (audit S-29).
      if (!isTimeoutFailure(result)) {
        // The plain-HTTP endpoint could not be reached at all (connection
        // refused, DNS failure, TLS-only listener). Try the real HTTPS URL once
        // with whatever is left of the overall timeout budget.
        activeRequestId = requestId + '_tls'
        params.requestId = activeRequestId
        params.url = originalUrl
        params.followRedirects = true
        params.timeoutMs = remainingTimeoutMs()
        result = await runFetch()
      }
    } else if (useHttpFirst && result && typeof result === 'object' && result.status >= 400) {
      // HTTP answered with an error status (403/404/5xx). HTTPS-only sites
      // commonly answer port 80 with 403/404, so the plain answer is not
      // trustworthy on its own: make one short, bounded TLS attempt and keep it
      // only when TLS actually produced an HTTP response; if TLS is unreachable
      // (AppContainer stall) keep the HTTP answer instead of hanging.
      // 3xx redirects are NOT retried here: they are valid answers that callers
      // can handle (e.g. the npm registry version check), and retrying TLS on
      // every redirect made QuickJS source init wait several seconds for the
      // stalled AppContainer handshake.
      const httpResult = result
      if (aborted || (signal && signal.aborted)) throw abortError('Aborted')
      activeRequestId = requestId + '_tls'
      params.requestId = activeRequestId
      params.url = originalUrl
      params.followRedirects = true
      params.timeoutMs = Math.min(TLS_FALLBACK_TIMEOUT_MS, remainingTimeoutMs())
      try {
        const tlsResult = await runFetch()
        if (tlsResult && typeof tlsResult === 'object' && typeof tlsResult.status === 'number' && tlsResult.status > 0) {
          result = tlsResult
        } else if (aborted || (signal && signal.aborted) || isAbortFailure(tlsResult)) {
          throw abortError('Aborted')
        } else {
          // TLS timed out or had no response: the HTTP answer is all we have.
          result = httpResult
        }
      } catch (err: any) {
        if (aborted || (signal && signal.aborted) || (err && err.code === 'ABORTED')) throw abortError('Aborted')
        result = httpResult
      }
    }
  } catch (err: any) {
    if (aborted || (err && err.code === 'ABORTED')) throw abortError('Aborted')
    if (err && err.name === 'AbortError') throw err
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

export interface HttpFirstBytesResult {
  ok: boolean
  status: number
  contentType: string
  url: string
  bytes: Uint8Array
}

/**
 * Fetch a remote resource as raw bytes through the same transport policy as
 * `window.fetch` (HTTP-first only for safe credential-free GETs, bounded TLS
 * fallback, shared timeout budget). Used by the image shim so remote artwork
 * gets the HTTP-first path instead of hitting the TLS-only `http.fetch`
 * branch directly (audit S-04).
 */
export async function fetchBytesHttpFirst(url: string, options?: { headers?: Dict; timeoutMs?: number; signal?: any }): Promise<HttpFirstBytesResult> {
  const opts = options || {}
  const response = await proxyFetch(url, {
    method: 'GET',
    headers: opts.headers,
    timeoutMs: opts.timeoutMs,
    signal: opts.signal,
  })
  const buffer = await response.arrayBuffer()
  return {
    ok: !!response.ok,
    status: response.status,
    contentType: response.headers.get('content-type') || '',
    url: response.url || url,
    bytes: new Uint8Array(buffer),
  }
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
export const __testing = {
  makeResponse,
  lowerHeaders,
  serializeBody,
  binaryStringToBytes,
  canUseHttpFirst,
  hasSensitiveHeaders,
  isSensitiveHeaderName,
  urlHasCredentials,
  isSensitiveQueryName,
  TLS_FALLBACK_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
}
