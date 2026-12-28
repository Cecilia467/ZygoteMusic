import state, { type UpItem } from './state'

export interface SearchResult {
  list: UpItem[]
  allPage: number
  limit: number
  total: number
  source: 'bili'
}

const dedupeByMid = (list: UpItem[]): UpItem[] => {
  const seen = new Set<string>()
  return list.filter(item => {
    if (seen.has(item.mid)) return false
    seen.add(item.mid)
    return true
  })
}

const setList = (datas: SearchResult, page: number, text: string): UpItem[] => {
  const info = state.listInfo
  info.list = dedupeByMid(page === 1 ? datas.list : [...info.list, ...datas.list])
  info.total = datas.total
  info.page = page
  info.limit = datas.limit
  info.maxPage = datas.allPage
  info.key = `${page}__${text}`
  state.searchText = text
  return info.list
}

export default {
  setSearchText(text: string) {
    state.searchText = text
  },
  setListInfo(result: SearchResult, page: number, text: string) {
    return setList(result, page, text)
  },
  clearListInfo() {
    const info = state.listInfo
    info.list = []
    info.total = 0
    info.page = 0
    info.maxPage = 0
    info.key = null
  },
}
