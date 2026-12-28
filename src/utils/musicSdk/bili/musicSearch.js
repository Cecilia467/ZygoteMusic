import { fetchJson, refreshBuvidCookie } from './request'
import { getView } from './musicInfo'
import { stripHtml, normalizeImageUrl, parseDuration, formatDuration } from './util'

const normalizeText = (value) => stripHtml(value).replace(/\s+/g, ' ').trim()
const normalizeKey = (value) => normalizeText(value).toLowerCase().replace(/[\s\-_.·•,，。!！?？'"“”‘’()（）【】]/g, '')

const matchScore = (value, keyword, weights) => {
  const text = normalizeKey(value)
  if (!text || !keyword) return 0
  if (text === keyword) return weights.exact
  if (text.startsWith(keyword)) return weights.prefix
  if (text.includes(keyword)) return weights.includes
  return 0
}

/**
 * Bilibili's relevance order mixes title matches between videos from a matching
 * UP. Promote UP-name matches first, then title matches, then description/tag
 * matches; the API order remains the tie-breaker.
 */
export const rankSearchResults = (list, keyword) => {
  const key = normalizeKey(keyword)
  if (!key) return list
  return list
    .map((item, index) => ({
      item,
      index,
      score: Math.max(
        matchScore(item.singer, key, { exact: 5000, prefix: 3000, includes: 1800 }),
        matchScore(item.name, key, { exact: 2500, prefix: 1500, includes: 800 }),
        matchScore(item.desc, key, { exact: 500, prefix: 300, includes: 100 }),
      ),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(entry => entry.item)
}

const toMusicInfo = (item, view) => {
  // An empty `bvid` string must fall back to the detail response; `??` would
  // keep `''` and drop an otherwise valid video.
  const bvid = String(item?.bvid || view?.bvid || '').trim()
  if (!bvid) return null
  const title = normalizeText(view?.title || item?.title)
  const author = normalizeText(view?.owner?.name || item?.author)
  const rawDesc = normalizeText(view?.desc || item?.description || item?.desc)
  const desc = rawDesc === '-' ? '' : rawDesc
  // The video description can be hundreds of characters; using all of it as the
  // album name leaks into notifications/list rows/download metadata. Keep a
  // short album label while `desc` still carries the full description.
  const albumName = desc ? (desc.length > 60 ? desc.slice(0, 60) : desc) : '哔哩哔哩'
  const cover = normalizeImageUrl(view?.pic || item?.pic)
  const seconds = view?.duration ?? parseDuration(item?.duration)
  const interval = formatDuration(seconds)
  const types = [{ type: '128k', size: null }]
  const _types = { '128k': { size: null } }
  return {
    name: title,
    singer: author,
    source: 'bili',
    songmid: bvid,
    bvid,
    cid: view?.cid ? String(view.cid) : (item?.cid ? String(item.cid) : ''),
    aid: view?.aid ? String(view.aid) : (item?.aid ? String(item.aid) : ''),
    desc,
    albumName,
    albumId: '',
    interval,
    img: cover,
    lrc: null,
    otherSource: null,
    types,
    _types,
    typeUrl: {},
  }
}

const ENRICH_TOTAL_TIMEOUT = 6000
const ENRICH_ITEM_TIMEOUT = 2500

/** Resolve `null` when `promise` does not settle within `ms` (and clear the timer once it does). */
const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
  let settled = false
  const timer = setTimeout(() => {
    if (settled) return
    settled = true
    resolve(null)
  }, ms)
  promise.then((value) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    resolve(value)
  }, (err) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    reject(err)
  })
})

const enrichWithViews = async(items) => {
  const list = items.slice()
  // A rate-limited view API can retry for a long time per item; bound the whole
  // enrichment pass so a search returns partial results instead of hanging the
  // search page for minutes.
  const deadline = Date.now() + ENRICH_TOTAL_TIMEOUT
  let cursor = 0
  const worker = async() => {
    while (cursor < list.length) {
      const index = cursor++
      const item = list[index]
      const bvid = String(item?.bvid ?? '').trim()
      if (!bvid) continue
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      try {
        const view = await withTimeout(getView(bvid), Math.min(ENRICH_ITEM_TIMEOUT, remaining))
        if (view) list[index] = { ...item, view }
      } catch {
        // Keep search data when a detail request is rate-limited or the video is unavailable.
      }
    }
  }
  // Keep detail enrichment gentle: Bilibili starts answering 412 when many
  // view requests are fired at once. Search data is still returned if one fails.
  await Promise.all(Array.from({ length: Math.min(2, list.length) }, worker))
  return list
}

const MAX_SEARCH_RETRY = 3

export default {
  limit: 30,
  rankSearchResults,
  async search(str, page = 1, limit = 30, retryNum = 0) {
    const keyword = String(str ?? '').trim()
    if (!keyword) return { list: [], allPage: 0, limit, total: 0, source: 'bili' }
    const size = Math.max(1, Math.min(50, Number(limit) || 30))
    const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}&page=${page}&page_size=${size}`
    try {
      const body = await fetchJson(url)
      if (body?.code === -412 && retryNum < MAX_SEARCH_RETRY) {
        await refreshBuvidCookie().catch(() => {})
        await new Promise(resolve => setTimeout(resolve, 700 * (retryNum + 1)))
        return this.search(str, page, limit, retryNum + 1)
      }
      if (body?.code !== 0 || !body.data) {
        // Deterministic API errors (bad keyword/params, removed content) will not
        // recover by refreshing buvid; do not burn five requests and ~7s on them.
        const err = new Error(body?.message || 'bilibili search failed')
        err.noRetry = true
        throw err
      }
      const rawList = Array.isArray(body.data.result) ? body.data.result : []
      const enriched = await enrichWithViews(rawList)
      const list = rankSearchResults(enriched.map(item => toMusicInfo(item, item.view)).filter(Boolean), keyword)
      const total = Number(body.data.numResults) || list.length
      // Compute pages from the requested `size` first: the API's `numPages` may
      // be based on its own default page size and disagree with `page_size`.
      const allPage = total > 0 ? Math.ceil(total / size) : (Number(body.data.numPages) || 0)
      return {
        list,
        allPage,
        limit: size,
        total,
        source: 'bili',
      }
    } catch (err) {
      if (!err?.noRetry && retryNum < MAX_SEARCH_RETRY) {
        await refreshBuvidCookie().catch(() => {})
        await new Promise(resolve => setTimeout(resolve, 700 * (retryNum + 1)))
        return this.search(str, page, limit, retryNum + 1)
      }
      throw err
    }
  },
}
