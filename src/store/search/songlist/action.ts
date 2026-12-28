import type { InitState, ListInfoItem, Source } from './state'
import state from './state'

export interface SearchResult {
  list: ListInfoItem[]
  limit: number
  total: number
  source: LX.OnlineSource
}

const dedupById = <T extends { id: string }>(list: T[]): T[] => {
  const seen = new Set<string>()
  return list.filter(item => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

const setList = (datas: SearchResult, page: number): ListInfoItem[] => {
  const listInfo = state.listInfos[datas.source]!
  // 源站分页可能返回重复歌单，按 id 去重，避免 FlatList key 冲突与重复条目。
  listInfo.list = dedupById(page == 1 ? datas.list : [...listInfo.list, ...datas.list])
  if (page == 1 || (datas.total && datas.list.length)) listInfo.total = datas.total
  else listInfo.total = datas.limit * page
  listInfo.page = page
  listInfo.limit = datas.limit
  state.source = datas.source
  return listInfo.list
}

export default {
  setSource(source: InitState['source']) {
    state.source = source
  },
  setSearchText(searchText: InitState['searchText']) {
    state.searchText = searchText
  },
  setListInfo(result: SearchResult, page: number) {
    return setList(result, page)
  },
  clearListInfo(sourceId: Source) {
    const listInfo = state.listInfos[sourceId]!
    listInfo.page = 1
    // 与初始 state 及正常搜索返回的每页大小保持一致；清空/失败不应改变后续请求的分页大小。
    listInfo.limit = 18
    listInfo.total = 0
    listInfo.list = []
    listInfo.key = null
    listInfo.tagId = ''
    listInfo.sortId = ''
    state.maxPages[sourceId] = 0
  },
}
