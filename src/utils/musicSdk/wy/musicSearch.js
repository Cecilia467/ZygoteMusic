import musicDetail from './musicDetail'
import { eapiRequest } from './utils/index'

// 单曲接口每页最多返回 20 条，聚合搜索传入的 30 不能直接用来计算 offset。
const PAGE_LIMIT = 20

export default {
  limit: PAGE_LIMIT,
  async search(keyword, page = 1, requestedLimit) {
    const limit = Math.min(requestedLimit ?? PAGE_LIMIT, PAGE_LIMIT)
    const offset = limit * (page - 1)
    const { body } = await eapiRequest('/api/search/song/page', {
      keyword,
      needCorrect: '1',
      channel: 'typing',
      offset,
      scene: 'normal',
      total: page === 1,
      limit,
    }).promise
    if (body?.code !== 200 || !body.data) throw new Error(`网易云单曲搜索失败：${body?.code ?? '无效响应'}`)
    const { resources, totalCount, hasMore } = body.data
    const entries = resources ?? (totalCount === 0 ? [] : null)
    if (!Array.isArray(entries)) throw new Error('网易云单曲搜索结果格式错误')

    const songs = []
    const privileges = []
    for (const resource of entries) {
      const base = resource?.baseInfo
      const song = base?.simpleSongData ?? base
      if (!song?.id || !song.name) continue
      songs.push(song)
      privileges.push({ ...song.privilege, id: song.id })
    }
    const list = musicDetail.filterList({ songs, privileges })
    const total = totalCount ?? (offset + entries.length + (hasMore ? 1 : 0))
    return { list, allPage: Math.ceil(total / limit), limit, total, source: 'wy' }
  },
}
