import { fetchJson, refreshBuvidCookie } from './request'
import { stripHtml, normalizeImageUrl } from './util'

const normalizeText = value => stripHtml(value).replace(/\s+/g, ' ').trim()
const normalizeKey = value => normalizeText(value).toLowerCase().replace(/[\s\-_.·•,，。!！?？'"“”‘’()（）【】]/g, '')

const matchScore = (value, keyword, weights) => {
  const text = normalizeKey(value)
  if (!text || !keyword) return 0
  if (text === keyword) return weights.exact
  if (text.startsWith(keyword)) return weights.prefix
  if (text.includes(keyword)) return weights.includes
  return 0
}

/**
 * Bilibili user search mixes accounts with similar names. Put exact UP names
 * first, then prefix/includes matches; within the same relevance bucket more
 * followed accounts come first, and the API order remains the final tie-breaker.
 */
export const rankUpResults = (list, keyword) => {
  const key = normalizeKey(keyword)
  if (!key) return list
  return list
    .map((item, index) => ({
      item,
      index,
      score: matchScore(item.name, key, { exact: 5000, prefix: 3000, includes: 1800 }),
    }))
    .sort((a, b) => b.score - a.score || (b.item.fans || 0) - (a.item.fans || 0) || a.index - b.index)
    .map(entry => entry.item)
}

export const toUpItem = (item) => {
  const mid = String(item?.mid ?? '').trim()
  const name = normalizeText(item?.uname)
  if (!mid || !name) return null
  const verifyType = Number(item?.official_verify?.type)
  return {
    mid,
    name,
    sign: normalizeText(item?.usign),
    fans: Math.max(0, Number(item?.fans) || 0),
    videos: Math.max(0, Number(item?.videos) || 0),
    face: normalizeImageUrl(item?.upic),
    verified: verifyType === 1 || verifyType === 2,
    verifyDesc: normalizeText(item?.official_verify?.desc),
    level: Math.max(0, Number(item?.level) || 0),
  }
}

const MAX_SEARCH_RETRY = 3

const fetchUpSearchBody = async(keyword, pageNum, size, retryNum = 0) => {
  const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=bili_user&keyword=${encodeURIComponent(keyword)}&page=${pageNum}&page_size=${size}`
  try {
    const body = await fetchJson(url)
    if (body?.code === -412 && retryNum < MAX_SEARCH_RETRY) {
      await refreshBuvidCookie().catch(() => {})
      await new Promise(resolve => setTimeout(resolve, 700 * (retryNum + 1)))
      return fetchUpSearchBody(keyword, pageNum, size, retryNum + 1)
    }
    if (body?.code !== 0 || !body.data) {
      const err = new Error(body?.message || 'bilibili up search failed')
      err.noRetry = true
      throw err
    }
    return body
  } catch (err) {
    if (!err?.noRetry && retryNum < MAX_SEARCH_RETRY) {
      await refreshBuvidCookie().catch(() => {})
      await new Promise(resolve => setTimeout(resolve, 700 * (retryNum + 1)))
      return fetchUpSearchBody(keyword, pageNum, size, retryNum + 1)
    }
    throw err
  }
}

export default {
  limit: 20,
  rankUpResults,
  async search(str, page = 1, limit = 20, retryNum = 0) {
    const keyword = String(str ?? '').trim()
    if (!keyword) return { list: [], allPage: 0, limit, total: 0, source: 'bili' }
    const size = Math.max(1, Math.min(50, Number(limit) || 20))
    const body = await fetchUpSearchBody(keyword, page, size, retryNum)
    const rawList = Array.isArray(body.data.result) ? body.data.result : []
    const list = rankUpResults(rawList.map(toUpItem).filter(Boolean), keyword)
    const total = Number(body.data.numResults) || list.length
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
