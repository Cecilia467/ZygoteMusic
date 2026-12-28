import { httpFetch } from '../../request'
import settingState from '@/store/setting/state'
import { BILI_REQUEST_HEADERS } from './headers'

export const BILI_HEADERS = {
  ...BILI_REQUEST_HEADERS,
  Accept: 'application/json, text/plain, */*',
}

/** Users may paste either a bare SESSDATA value or a complete Cookie header. */
export const getBiliCookie = () => {
  const raw = String(settingState.setting?.['bili.cookie'] ?? '').trim()
  if (!raw) return ''
  // A full Cookie header has a `name=value` pair (possibly several separated by
  // `;`). A bare SESSDATA value may itself contain `=` (base64 padding or a
  // pasted decoded value), so checking `includes('=')` alone misclassified it as
  // a header and sent it without the `SESSDATA=` prefix, silently dropping the
  // login state (CC subtitles then looked unavailable).
  const looksLikeCookieHeader = /(?:^|;\s*)(?:SESSDATA|bili_jct|buvid3|buvid4|DedeUserID|DedeUserID__ckMd5|sid)=/i.test(raw)
  if (looksLikeCookieHeader) return raw
  return `SESSDATA=${raw}`
}

let buvidPromise = null
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const BUVID_FETCH_TIMEOUT = 6000
// The anonymous fingerprint is optional for Bilibili's public endpoints. Cap
// the whole fingerprint acquisition (3 attempts included) so a blocked/slow
// fingerprint endpoint cannot delay every search/view/playurl request by ~30s.
const BUVID_TOTAL_TIMEOUT = 3000
const BUVID_FETCH_ATTEMPTS = 3

const fetchBuvid = async(attempt = 0, deadline = Date.now() + BUVID_TOTAL_TIMEOUT) => {
  const remaining = deadline - Date.now()
  if (remaining <= 0) return ''
  try {
    const { body } = await httpFetch('https://api.bilibili.com/x/frontend/finger/spi', {
      method: 'get',
      headers: BILI_HEADERS,
      timeout: Math.max(500, Math.min(BUVID_FETCH_TIMEOUT, remaining)),
    }).promise
    const data = typeof body === 'string' ? JSON.parse(body)?.data : body?.data
    if (data?.b_3) return `buvid3=${data.b_3}${data.b_4 ? `; buvid4=${encodeURIComponent(data.b_4)}` : ''}`
  } catch {}
  if (attempt < BUVID_FETCH_ATTEMPTS - 1 && Date.now() < deadline) {
    const delay = 300 * (attempt + 1)
    if (Date.now() + delay >= deadline) return ''
    await wait(delay)
    return fetchBuvid(attempt + 1, deadline)
  }
  return ''
}

const getBuvidCookie = () => {
  if (!buvidPromise) {
    const promise = fetchBuvid().then((value) => {
      // Don't cache a failed (empty) fingerprint forever; the next request
      // should be allowed to try again.
      if (!value && buvidPromise === promise) buvidPromise = null
      return value
    }).catch(() => {
      if (buvidPromise === promise) buvidPromise = null
      return ''
    })
    buvidPromise = promise
  }
  return buvidPromise
}

/** Drop a cached anonymous fingerprint after a 412 so the next retry gets a fresh one. */
export const refreshBuvidCookie = () => {
  buvidPromise = null
  return getBuvidCookie()
}

const buildCookie = async(withCookie) => {
  const parts = []
  const buvid = await getBuvidCookie()
  if (buvid) parts.push(buvid)
  if (withCookie) {
    const cookie = getBiliCookie()
    if (cookie) parts.push(cookie)
  }
  return parts.join('; ')
}

export const fetchJson = async(url, { withCookie = false, timeout = 15000, extraCookie = '', headers: extraHeaders } = {}) => {
  const headers = { ...BILI_HEADERS, ...extraHeaders }
  const cookie = await buildCookie(withCookie)
  const cookieParts = []
  if (cookie) cookieParts.push(cookie)
  if (extraCookie) cookieParts.push(extraCookie)
  if (cookieParts.length) headers.Cookie = cookieParts.join('; ')
  const { body } = await httpFetch(url, { method: 'get', headers, timeout }).promise
  if (typeof body === 'string') {
    if (/^\s*<(!doctype|html)/i.test(body)) throw new Error('bilibili request blocked (412)')
    try {
      return JSON.parse(body)
    } catch {
      throw new Error('bilibili returned invalid json')
    }
  }
  return body
}

export const fetchText = async(url, { timeout = 15000 } = {}) => {
  const headers = { ...BILI_HEADERS }
  const cookie = await buildCookie(false)
  if (cookie) headers.Cookie = cookie
  const { body } = await httpFetch(url, { method: 'get', headers, timeout }).promise
  return body
}
