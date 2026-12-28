import { fetchJson } from './request'

const viewCache = new Map()
const VIEW_TTL = 5 * 60 * 1000

export const getView = async(bvid, { isRefresh = false } = {}) => {
  const id = String(bvid ?? '').trim()
  if (!id) throw new Error('bilibili bvid missing')
  const cached = viewCache.get(id)
  if (!isRefresh && cached && Date.now() - cached.time < VIEW_TTL) return cached.data
  const body = await fetchJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(id)}`)
  if (body?.code !== 0 || !body.data) throw new Error(body?.message || 'bilibili video info failed')
  viewCache.set(id, { time: Date.now(), data: body.data })
  if (viewCache.size > 80) {
    const oldest = [...viewCache.entries()].sort((a, b) => a[1].time - b[1].time)[0]
    if (oldest) viewCache.delete(oldest[0])
  }
  return body.data
}

export const getPlayerInfo = async({ bvid, cid, aid }) => {
  const params = [`bvid=${encodeURIComponent(bvid)}`, `cid=${encodeURIComponent(cid)}`]
  if (aid) params.push(`aid=${encodeURIComponent(aid)}`)
  const body = await fetchJson(`https://api.bilibili.com/x/player/v2?${params.join('&')}`, { withCookie: true })
  if (body?.code !== 0 || !body.data) throw new Error(body?.message || 'bilibili player info failed')
  return body.data
}

export const clearViewCache = () => viewCache.clear()

export const getMusicInfo = async(bvid) => getView(bvid)
