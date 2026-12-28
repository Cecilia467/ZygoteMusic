import type { TagInfo, ListDetailInfo, ListInfo, Source } from './state'
import state from './state'

const dedupById = <T extends { id: string }>(list: T[]): T[] => {
  const seen = new Set<string>()
  return list.filter(item => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

export default {
  setTags(tagInfo: TagInfo, source: LX.OnlineSource) {
    state.tags[source] = tagInfo
  },
  setListInfo(source: Source, tagId: string, sortId: string) {
    state.listInfo.source = source
    state.listInfo.tagId = tagId
    state.listInfo.sortId = sortId
  },
  setList(result: ListInfo, tagId: string, sortId: string, page: number) {
    state.listInfo.list = dedupById(page == 1 ? [...result.list] : [...state.listInfo.list, ...result.list])
    if (page == 1 || (result.total && result.list.length)) state.listInfo.total = result.total
    else state.listInfo.total = result.limit * page
    state.listInfo.limit = result.limit
    state.listInfo.page = page
    state.listInfo.source = result.source
    state.listInfo.tagId = tagId
    state.listInfo.sortId = sortId
    const coreMaxPage = (result as ListInfo & { maxPage?: number }).maxPage
    state.listInfo.maxPage = coreMaxPage && coreMaxPage > 0
      ? coreMaxPage
      : Math.max(1, Math.ceil(state.listInfo.total / (result.limit || 1)))

    return state.listInfo
  },
  clearList() {
    state.listInfo.list = []
    state.listInfo.total = 0
    state.listInfo.page = 1
    state.listInfo.key = ''
    state.listInfo.maxPage = 1
  },
  setListDetailInfo(source: Source, id: string) {
    state.listDetailInfo.source = source
    state.listDetailInfo.id = id
  },
  setListDetail(result: ListDetailInfo, id: string, page: number) {
    state.listDetailInfo.list = dedupById(page == 1 ? [...result.list] : [...state.listDetailInfo.list, ...result.list])
    state.listDetailInfo.id = id
    state.listDetailInfo.source = result.source
    if (page == 1 || (result.total && result.list.length)) state.listDetailInfo.total = result.total
    else state.listDetailInfo.total = result.limit * page
    state.listDetailInfo.limit = result.limit
    state.listDetailInfo.page = page
    state.listDetailInfo.info = { ...result.info }
    // core 的本地分页已经按实际本地页数返回 maxPage；优先使用它，避免按 total/30 反推导致尾页不可达。
    state.listDetailInfo.maxPage = result.maxPage && result.maxPage > 0
      ? result.maxPage
      : Math.max(1, Math.ceil(state.listDetailInfo.total / (result.limit || 1)))

    return state.listDetailInfo
  },
  clearListDetail() {
    state.listDetailInfo.list = []
    state.listDetailInfo.id = ''
    state.listDetailInfo.source = 'kw'
    state.listDetailInfo.total = 0
    state.listDetailInfo.limit = 30
    state.listDetailInfo.page = 1
    state.listDetailInfo.key = null
    state.listDetailInfo.info = {}
    state.listDetailInfo.maxPage = 1
  },
}
