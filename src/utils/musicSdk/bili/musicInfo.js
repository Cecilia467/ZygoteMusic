import { fetchJson, refreshBuvidCookie } from './request'

const viewCache = new Map()
const VIEW_TTL = 5 * 60 * 1000

export const getView = async(bvid, { isRefresh = false } = {}) => {
  const id = String(bvid ?? '').trim()
  if (!id) throw new Error('bilibili bvid missing')
  const cached = viewCache.get(id)
  if (!isRefresh && cached && Date.now() - cached.time < VIEW_TTL) return cached.data
  let lastError = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const body = await fetchJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(id)}`)
      if (body?.code === -412) {
        lastError = new Error(body?.message || 'bilibili rate limited (412)')
        if (attempt < 2) {
          await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)))
          await refreshBuvidCookie().catch(() => {})
          continue
        }
        break
      }
      if (body?.code !== 0 || !body.data) {
        // A deterministic API error (deleted/private/invalid video) will not
        // become valid by refreshing buvid or waiting; fail fast instead of
        // tripling every search-enrichment lookup.
        lastError = new Error(body?.message || 'bilibili video info failed')
        lastError.noRetry = true
        break
      }
      viewCache.set(id, { time: Date.now(), data: body.data })
      if (viewCache.size > 80) {
        const oldest = [...viewCache.entries()].sort((a, b) => a[1].time - b[1].time)[0]
        if (oldest) viewCache.delete(oldest[0])
      }
      return body.data
    } catch (err) {
      lastError = err
      if (!err?.noRetry && attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)))
        await refreshBuvidCookie().catch(() => {})
      }
      if (err?.noRetry) break
    }
  }
  // A stale view still carries a usable cid/aid/cover; prefer it over failing
  // playback/lyric entirely when every refresh attempt was rate-limited.
  // Only use it when it actually has a cid: returning a stale record without a
  // cid makes playurl fail with a misleading "cid missing" error.
  if (cached?.data?.cid) return cached.data
  throw lastError ?? new Error('bilibili video info failed')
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
