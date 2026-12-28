import { deduplicationList } from '@/utils'
import state, { type Source, type Board, type ListDetailInfo } from './state'

export default {
  setBoard(board: Board, source: LX.OnlineSource) {
    state.boards[source] = board
  },
  setListDetailInfo(source: Source, id: string) {
    state.listDetailInfo.source = source
    state.listDetailInfo.id = id
  },
  setListDetail(result: ListDetailInfo, id: string, page: number) {
    const info = state.listDetailInfo
    const prevLength = info.list.length
    // 同一条目在不同音源页里可能重复出现，合并时按 id 去重，
    // 避免列表出现重复项与重复的 key（会导致 FlatList 渲染异常、大段空白）
    const mergedList = page == 1 ? [...result.list] : [...info.list, ...result.list]
    info.list = deduplicationList(mergedList)
    info.id = id
    info.source = result.source
    if (page == 1 || (result.total && result.list.length)) info.total = result.total
    else info.total = result.limit * page
    info.limit = result.limit || info.limit
    info.page = page
    // core 的本地分页已按实际本地页数返回 maxPage；优先使用它，避免按 total/30 反推导致尾页不可达。
    info.maxPage = result.maxPage && result.maxPage > 0
      ? result.maxPage
      : Math.max(1, Math.ceil(info.total / (info.limit || 1)))
    // 本次没有拉到任何新歌曲，说明音源已经没有更多数据，直接结束分页
    if (page > 1 && info.list.length == prevLength) info.maxPage = Math.min(info.maxPage, page)

    return info
  },
  clearListDetail() {
    state.listDetailInfo.list = []
    state.listDetailInfo.id = ''
    state.listDetailInfo.source = null
    state.listDetailInfo.total = 0
    state.listDetailInfo.limit = 30
    state.listDetailInfo.page = 1
    state.listDetailInfo.maxPage = 1
    state.listDetailInfo.key = null
  },
}
