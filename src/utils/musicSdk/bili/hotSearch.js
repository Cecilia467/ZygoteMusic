import { fetchJson, refreshBuvidCookie } from './request'

const HOT_URL = 'https://s.search.bilibili.com/main/hotword'
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

export default {
  async getList() {
    let body = null
    let lastError = null
    // Hot search had no 412 handling: a rate-limited/blocked response silently
    // emptied the Bilibili hot-search card. Mirror the search retry policy here.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetchJson(HOT_URL)
        if (response?.code === -412) {
          lastError = new Error(response?.message || 'bilibili hot search rate limited (412)')
          if (attempt < 2) {
            await refreshBuvidCookie().catch(() => {})
            await wait(600 * (attempt + 1))
            continue
          }
          break
        }
        if (response?.code != null && response.code !== 0) {
          const err = new Error(response?.message || 'bilibili hot search failed')
          err.noRetry = true
          throw err
        }
        body = response
        break
      } catch (err) {
        lastError = err
        if (err?.noRetry || attempt >= 2) break
        await refreshBuvidCookie().catch(() => {})
        await wait(600 * (attempt + 1))
      }
    }
    if (!body) throw lastError ?? new Error('bilibili hot search failed')
    const list = (Array.isArray(body?.list) ? body.list : [])
      .map(item => String(item?.keyword ?? item?.show_name ?? '').trim())
      .filter(Boolean)
    return { source: 'bili', list: list.slice(0, 20) }
  },
}
