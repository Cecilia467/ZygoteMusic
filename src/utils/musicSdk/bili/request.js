import { httpFetch } from '../../request'
import settingState from '@/store/setting/state'

export const BILI_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Referer: 'https://www.bilibili.com/',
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
const getBuvidCookie = () => {
  if (!buvidPromise) {
    buvidPromise = httpFetch('https://api.bilibili.com/x/frontend/finger/spi', { method: 'get', headers: BILI_HEADERS, timeout: 10000 }).promise
      .then(({ body }) => {
        const data = typeof body === 'string' ? JSON.parse(body)?.data : body?.data
        if (!data?.b_3) return ''
        return `buvid3=${data.b_3}${data.b_4 ? `; buvid4=${encodeURIComponent(data.b_4)}` : ''}`
      })
      .catch(() => {
        buvidPromise = null
        return ''
      })
  }
  return buvidPromise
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
