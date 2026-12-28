import { fetchJson, refreshBuvidCookie } from './request'
import { getView } from './musicInfo'
import { fetchUpUploads } from './wbi'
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

const UP_SESSION_LIMIT = 6
const upSessions = new Map()
const PINNED_UP_TTL = 2 * 60 * 60 * 1000
let pinnedUp = null
const getUpSessionKey = (keyword, size) => `${normalizeKey(keyword)}__${size}`
const rememberUpSession = (key, session) => {
  upSessions.delete(key)
  upSessions.set(key, session)
  while (upSessions.size > UP_SESSION_LIMIT) {
    upSessions.delete(upSessions.keys().next().value)
  }
}

const findExactUp = (rawList, keyword) => {
  const key = normalizeKey(keyword)
  if (!key) return null
  if (pinnedUp && pinnedUp.nameKey === key && Date.now() - pinnedUp.time < PINNED_UP_TTL) {
    return {
      mid: pinnedUp.mid,
      author: pinnedUp.name,
      count: 1,
      exclusive: pinnedUp.exclusive,
      videos: pinnedUp.videos,
    }
  }
  const counts = new Map()
  for (const item of rawList) {
    const mid = String(item?.mid ?? '').trim()
    if (!mid || normalizeKey(item?.author) !== key) continue
    const previous = counts.get(mid)
    counts.set(mid, {
      mid,
      author: normalizeText(item?.author),
      count: (previous?.count ?? 0) + 1,
    })
  }
  if (!counts.size) return null
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]
}

const isExactUpItem = (item, exactUp, keyword) => {
  const mid = String(item?.mid ?? '').trim()
  if (exactUp?.mid && mid) return mid === String(exactUp.mid)
  return normalizeKey(item?.view?.owner?.name || item?.author) === normalizeKey(keyword)
}

const toUpMusicList = items => items.map(item => toMusicInfo(item)).filter(Boolean)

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
  // Space uploads expose the duration as `length` (e.g. "02:48"), while search
  // results use `duration`. Support both without an extra detail request.
  const seconds = view?.duration ?? (item?.duration != null ? parseDuration(item.duration) : parseDuration(item?.length))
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

const fetchSearchBody = async(keyword, pageNum, size, retryNum = 0, order = '') => {
  const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}&page=${pageNum}&page_size=${size}${order ? `&order=${order}` : ''}`
  try {
    const body = await fetchJson(url)
    if (body?.code === -412 && retryNum < MAX_SEARCH_RETRY) {
      await refreshBuvidCookie().catch(() => {})
      await new Promise(resolve => setTimeout(resolve, 700 * (retryNum + 1)))
      return fetchSearchBody(keyword, pageNum, size, retryNum + 1, order)
    }
    if (body?.code !== 0 || !body.data) {
      // Deterministic API errors (bad keyword/params, removed content) will not
      // recover by refreshing buvid; do not burn five requests and ~7s on them.
      const err = new Error(body?.message || 'bilibili search failed')
      err.noRetry = true
      throw err
    }
    return body
  } catch (err) {
    if (!err?.noRetry && retryNum < MAX_SEARCH_RETRY) {
      await refreshBuvidCookie().catch(() => {})
      await new Promise(resolve => setTimeout(resolve, 700 * (retryNum + 1)))
      return fetchSearchBody(keyword, pageNum, size, retryNum + 1, order)
    }
    throw err
  }
}

export default {
  limit: 30,
  rankSearchResults,
  setPinnedUp(mid, name, options = {}) {
    const id = String(mid ?? '').trim()
    const nameKey = normalizeKey(name)
    pinnedUp = id && nameKey
      ? {
          mid: id,
          name: normalizeText(name),
          nameKey,
          time: Date.now(),
          exclusive: options?.exclusive === true,
          videos: Math.max(0, Number(options?.videos) || 0),
        }
      : null
  },
  clearPinnedUp() {
    const hadPinnedUp = pinnedUp != null
    pinnedUp = null
    upSessions.clear()
    return hadPinnedUp
  },
  async search(str, page = 1, limit = 30, retryNum = 0) {
    const keyword = String(str ?? '').trim()
    if (!keyword) return { list: [], allPage: 0, limit, total: 0, source: 'bili' }
    const size = Math.max(1, Math.min(50, Number(limit) || 30))
    const sessionKey = getUpSessionKey(keyword, size)
    // Page 1 always starts a fresh pagination scope; an old exact-UP session
    // must not be reused by a later manual search for the same keyword.
    if (page <= 1) upSessions.delete(sessionKey)
    const upSession = page > 1 ? upSessions.get(sessionKey) : null

    if (upSession) {
      if (upSession.mode === 'pubdate') {
        if (page <= upSession.totalPages) {
          try {
            const body = await fetchSearchBody(keyword, page, size, retryNum, 'pubdate')
            const rawList = Array.isArray(body.data.result) ? body.data.result : []
            const enriched = await enrichWithViews(rawList)
            const list = rankSearchResults(
              enriched
                .filter(item => isExactUpItem(item, { mid: upSession.mid }, keyword))
                .map(item => toMusicInfo(item, item.view))
                .filter(Boolean),
              keyword,
            )
            if (list.length) {
              return {
                list,
                allPage: upSession.totalPages,
                limit: size,
                total: upSession.total,
                source: 'bili',
              }
            }
            if (upSession.exclusive) {
              return { list: [], allPage: Math.min(page, upSession.totalPages), limit: size, total: upSession.total, source: 'bili' }
            }
          } catch (err) {
            if (upSession.exclusive) throw err
          }
        } else if (upSession.exclusive) {
          return { list: [], allPage: upSession.totalPages, limit: size, total: upSession.total, source: 'bili' }
        }
        if (upSession.exclusive) {
          return { list: [], allPage: Math.min(page, upSession.totalPages), limit: size, total: upSession.total, source: 'bili' }
        }
        // The pubdate search no longer returns this UP's uploads (or failed):
        // fall through to the normal search for this page.
        upSessions.delete(sessionKey)
      } else if (page <= upSession.totalPages) {
        try {
          const up = await fetchUpUploads(upSession.mid, page, size)
          const list = toUpMusicList(up.items)
          if (list.length) {
            return {
              list,
              allPage: upSession.totalPages + upSession.searchPages,
              limit: size,
              total: upSession.total + upSession.searchTotal,
              source: 'bili',
            }
          }
          if (upSession.exclusive) {
            return { list: [], allPage: Math.min(page, upSession.totalPages), limit: size, total: upSession.total, source: 'bili' }
          }
        } catch (err) {
          if (upSession.exclusive) throw err
        }
        // Space API failed or ran out early: drop the exact-UP session so the
        // rest of the pages fall back to normal search instead of hanging.
        upSessions.delete(sessionKey)
      } else if (upSession.exclusive) {
        return { list: [], allPage: upSession.totalPages, limit: size, total: upSession.total, source: 'bili' }
      } else {
        const searchPage = page - upSession.totalPages
        const body = await fetchSearchBody(keyword, searchPage, size, retryNum)
        const rawList = Array.isArray(body.data.result) ? body.data.result : []
        const enriched = await enrichWithViews(rawList)
        const list = rankSearchResults(
          enriched
            .filter(item => !isExactUpItem(item, { mid: upSession.mid }, keyword))
            .map(item => toMusicInfo(item, item.view))
            .filter(Boolean),
          keyword,
        )
        return {
          list,
          allPage: upSession.totalPages + upSession.searchPages,
          limit: size,
          total: upSession.total + upSession.searchTotal,
          source: 'bili',
        }
      }
    }

    const body = await fetchSearchBody(keyword, page, size, retryNum)
    const rawList = Array.isArray(body.data.result) ? body.data.result : []

    // If the keyword is exactly an UP name, show that UP's uploads first instead
    // of only the handful of their videos that Bilibili's keyword search mixed
    // into this page. Later pages continue through the upload list, then fall
    // back to normal search results with the UP's own videos removed.
    if (page === 1) {
      const exactUp = findExactUp(rawList, keyword)
      if (exactUp) {
        const exclusive = exactUp.exclusive === true
        let upError = null
        try {
          const up = await fetchUpUploads(exactUp.mid, 1, size)
          const list = toUpMusicList(up.items)
          if (list.length) {
            const upTotal = up.total > 0 ? up.total : (exclusive && exactUp.videos > 0 ? exactUp.videos : list.length)
            const totalPages = Math.max(1, Math.ceil(upTotal / size))
            const searchTotal = exclusive ? 0 : (Number(body.data.numResults) || rawList.length)
            const searchPages = exclusive ? 0 : (searchTotal > 0 ? Math.ceil(searchTotal / size) : (Number(body.data.numPages) || 0))
            rememberUpSession(sessionKey, {
              mode: 'space',
              exclusive,
              mid: exactUp.mid,
              total: upTotal,
              totalPages,
              searchTotal,
              searchPages,
            })
            return {
              list,
              allPage: totalPages + searchPages,
              limit: size,
              total: upTotal + searchTotal,
              source: 'bili',
            }
          }
          if (exclusive) {
            // The upload endpoint answered successfully with no videos: the
            // creator genuinely has no uploads to show. End the list instead of
            // falling back to a keyword search that could contain other UPs.
            return {
              list: [],
              allPage: 1,
              limit: size,
              total: exactUp.videos > 0 ? exactUp.videos : 0,
              source: 'bili',
            }
          }
        } catch (err) {
          upError = err
        }
        // Space API is often risk-controlled. Bilibili's normal search with
        // `order=pubdate` puts the UP's own uploads at the top for an exact
        // UP-name query, so use that as a reliable fallback before giving up
        // on exact-UP mode.
        try {
          const pubBody = await fetchSearchBody(keyword, 1, size, 0, 'pubdate')
          const pubRaw = Array.isArray(pubBody.data.result) ? pubBody.data.result : []
          const enrichedPub = await enrichWithViews(pubRaw)
          const list = rankSearchResults(
            enrichedPub
              .filter(item => isExactUpItem(item, exactUp, keyword))
              .map(item => toMusicInfo(item, item.view))
              .filter(Boolean),
            keyword,
          )
          if (list.length) {
            let total = Number(pubBody.data.numResults) || list.length
            if (exclusive) total = exactUp.videos > 0 ? exactUp.videos : list.length
            const totalPages = total > 0 ? Math.ceil(total / size) : 1
            rememberUpSession(sessionKey, {
              mode: 'pubdate',
              exclusive,
              mid: exactUp.mid,
              total,
              totalPages,
              searchTotal: 0,
              searchPages: 0,
            })
            return {
              list,
              allPage: totalPages,
              limit: size,
              total,
              source: 'bili',
            }
          }
        } catch (err) {
          if (!upError) upError = err
        }
        if (exclusive) {
          // Entering from the UP主 page is an exclusive scope: never fall back
          // to mixed keyword-search results from other uploaders.
          throw upError ?? new Error('bilibili up uploads unavailable')
        }
      }
    }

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
  },
}
