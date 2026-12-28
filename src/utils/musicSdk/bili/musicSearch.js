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
  const bvid = String(item?.bvid ?? view?.bvid ?? '').trim()
  if (!bvid) return null
  const title = normalizeText(view?.title || item?.title)
  const author = normalizeText(view?.owner?.name || item?.author)
  const rawDesc = normalizeText(view?.desc || item?.description || item?.desc)
  const desc = rawDesc === '-' ? '' : rawDesc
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
    cid: view?.cid ? String(view.cid) : '',
    aid: view?.aid ? String(view.aid) : '',
    desc,
    albumName: desc || '哔哩哔哩',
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

const enrichWithViews = async(items) => {
  const list = items.slice()
  let cursor = 0
  const worker = async() => {
    while (cursor < list.length) {
      const index = cursor++
      const item = list[index]
      const bvid = String(item?.bvid ?? '').trim()
      if (!bvid) continue
      try {
        const view = await getView(bvid)
        list[index] = { ...item, view }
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
      if (body?.code === -412 && retryNum < 4) {
        await refreshBuvidCookie().catch(() => {})
        await new Promise(resolve => setTimeout(resolve, 700 * (retryNum + 1)))
        return this.search(str, page, limit, retryNum + 1)
      }
      if (body?.code !== 0 || !body.data) throw new Error(body?.message || 'bilibili search failed')
      const rawList = Array.isArray(body.data.result) ? body.data.result : []
      const enriched = await enrichWithViews(rawList)
      const list = rankSearchResults(enriched.map(item => toMusicInfo(item, item.view)).filter(Boolean), keyword)
      const total = Number(body.data.numResults) || list.length
      const allPage = Number(body.data.numPages) || Math.ceil(total / size) || 0
      return {
        list,
        allPage,
        limit: size,
        total,
        source: 'bili',
      }
    } catch (err) {
      if (retryNum < 4) {
        await refreshBuvidCookie().catch(() => {})
        await new Promise(resolve => setTimeout(resolve, 700 * (retryNum + 1)))
        return this.search(str, page, limit, retryNum + 1)
      }
      throw err
    }
  },
}
