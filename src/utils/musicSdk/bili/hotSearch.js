import { fetchJson } from './request'

export default {
  async getList() {
    const body = await fetchJson('https://s.search.bilibili.com/main/hotword')
    const list = (Array.isArray(body?.list) ? body.list : [])
      .map(item => String(item?.keyword ?? item?.show_name ?? '').trim())
      .filter(Boolean)
    return { source: 'bili', list: list.slice(0, 20) }
  },
}
