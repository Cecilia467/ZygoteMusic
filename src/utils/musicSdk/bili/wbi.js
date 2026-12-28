import MD5 from 'crypto-js/md5'
import { fetchJson, refreshBuvidCookie } from './request'

// Bilibili's space API requires WBI signing. The mixin table and key derivation
// are the public web client algorithm; only a single #RRGGBB-free signed query
// is produced here, so no extra network dependency is needed beyond `nav`.
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const randomHex = length => Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join('')

let wbiKeysPromise = null
let wbiKeysTime = 0
const WBI_KEYS_TTL = 6 * 60 * 60 * 1000

export const resetWbiKeys = () => {
  wbiKeysPromise = null
  wbiKeysTime = 0
}

const getWbiKeys = async() => {
  if (wbiKeysPromise && Date.now() - wbiKeysTime < WBI_KEYS_TTL) return wbiKeysPromise
  wbiKeysPromise = fetchJson('https://api.bilibili.com/x/web-interface/nav', { timeout: 8000 })
    .then(body => {
      const imgUrl = String(body?.data?.wbi_img?.img_url ?? '')
      const subUrl = String(body?.data?.wbi_img?.sub_url ?? '')
      const imgKey = imgUrl.split('/').pop().split('.')[0]
      const subKey = subUrl.split('/').pop().split('.')[0]
      if (!imgKey || !subKey) throw new Error('bilibili wbi keys missing')
      wbiKeysTime = Date.now()
      return { imgKey, subKey }
    })
    .catch(err => {
      resetWbiKeys()
      throw err
    })
  return wbiKeysPromise
}

const mixinKey = ({ imgKey, subKey }) => {
  const raw = `${imgKey}${subKey}`
  return MIXIN_KEY_ENC_TAB.map(index => raw[index] ?? '').join('').slice(0, 32)
}

/**
 * Sign a query with Bilibili's WBI scheme. `now` is injectable so the signature
 * can be verified deterministically in tests.
 */
export const signWbi = (params, keys, now = Date.now()) => {
  const wts = Math.round(now / 1000)
  const query = Object.keys({ ...params, wts })
    .sort()
    .map(key => {
      const value = String({ ...params, wts }[key]).replace(/[!'()*]/g, '')
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`
    })
    .join('&')
  const wRid = MD5(`${query}${mixinKey(keys)}`).toString()
  return `${query}&w_rid=${wRid}`
}

let spaceIdentity = null
const buildSpaceCookie = () => {
  const now = Math.floor(Date.now() / 1000)
  if (!spaceIdentity) {
    spaceIdentity = {
      uuid: `${randomHex(32)}infoc`,
      lsid: `${randomHex(8).toUpperCase()}_${randomHex(8).toUpperCase()}`,
      // A stable-looking fingerprint is enough for the public space endpoint
      // and avoids the -352 risk-control response returned without buvid_fp.
      fp: randomHex(32),
    }
  }
  return [
    `b_nut=${now}`,
    `_uuid=${spaceIdentity.uuid}`,
    `b_lsid=${spaceIdentity.lsid}`,
    `buvid_fp=${spaceIdentity.fp}`,
  ].join('; ')
}

/**
 * Fetch one page of an UP's public uploads (newest first). Returns the raw
 * `vlist` entries plus the total upload count when the API provides it.
 */
export const fetchUpUploads = async(mid, page, size) => {
  const id = String(mid ?? '').trim()
  if (!id) throw new Error('bilibili up mid missing')
  const pn = Math.max(1, Number(page) || 1)
  const ps = Math.max(1, Number(size) || 30)
  const referer = `https://space.bilibili.com/${id}/video`
  const parseBody = body => {
    const items = Array.isArray(body.data.list?.vlist) ? body.data.list.vlist : []
    const count = Number(body.data.page?.count)
    return {
      items,
      total: Number.isFinite(count) && count >= 0 ? count : items.length,
    }
  }
  let lastError = null
  for (let attempt = 0; attempt < 2; attempt++) {
    // The legacy arc endpoint with `jsonp=jsonp` is currently the least
    // risk-sensitive way to read an UP's uploads. Try it first, then fall back
    // to the WBI-signed endpoint.
    try {
      const body = await fetchJson(`https://api.bilibili.com/x/space/arc/search?mid=${encodeURIComponent(id)}&pn=${pn}&ps=${ps}&order=pubdate&jsonp=jsonp`, {
        withCookie: true,
        extraCookie: buildSpaceCookie(),
        headers: { Referer: referer },
        timeout: 12000,
      })
      if (body?.code === 0 && body.data) return parseBody(body)
      if (body?.code === -412 && attempt === 0) {
        resetWbiKeys()
        await refreshBuvidCookie().catch(() => {})
        await wait(500)
        continue
      }
      lastError = new Error(body?.message || 'bilibili up uploads failed')
    } catch (err) {
      lastError = err
    }

    try {
      const keys = await getWbiKeys()
      const query = signWbi({
        mid: id,
        pn,
        ps,
        order: 'pubdate',
        platform: 'web',
        web_location: 1550101,
      }, keys)
      const body = await fetchJson(`https://api.bilibili.com/x/space/wbi/arc/search?${query}`, {
        withCookie: true,
        extraCookie: buildSpaceCookie(),
        // The space endpoint's risk check is stricter than the public search
        // endpoint: a space Referer (and no cross-site Origin) is required.
        headers: { Referer: referer },
        timeout: 12000,
      })
      if (body?.code === 0 && body.data) return parseBody(body)
      lastError = new Error(body?.message || 'bilibili up uploads failed')
      if (body?.code === -412 && attempt === 0) {
        resetWbiKeys()
        await refreshBuvidCookie().catch(() => {})
        await wait(500)
        continue
      }
    } catch (err) {
      lastError = err
    }
    if (attempt === 0) {
      await wait(400)
      continue
    }
  }
  throw lastError ?? new Error('bilibili up uploads failed')
}
