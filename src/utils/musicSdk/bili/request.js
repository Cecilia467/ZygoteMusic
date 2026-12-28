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
  if (raw.includes('=')) return raw
  return `SESSDATA=${raw}`
}

let buvidPromise = null
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

const fetchBuvid = async(attempt = 0) => {
  try {
    const { body } = await httpFetch('https://api.bilibili.com/x/frontend/finger/spi', { method: 'get', headers: BILI_HEADERS, timeout: 10000 }).promise
    const data = typeof body === 'string' ? JSON.parse(body)?.data : body?.data
    if (data?.b_3) return `buvid3=${data.b_3}${data.b_4 ? `; buvid4=${encodeURIComponent(data.b_4)}` : ''}`
  } catch {}
  if (attempt < 2) {
    await wait(500 * (attempt + 1))
    return fetchBuvid(attempt + 1)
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

export const fetchJson = async(url, { withCookie = false, timeout = 15000 } = {}) => {
  const headers = { ...BILI_HEADERS }
  const cookie = await buildCookie(withCookie)
  if (cookie) headers.Cookie = cookie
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
