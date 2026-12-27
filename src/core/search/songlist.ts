import searchSonglistState, { type Source, type ListInfoItem } from '@/store/search/songlist/state'
import searchSonglistActions, { type SearchResult } from '@/store/search/songlist/action'
import musicSdk from '@/utils/musicSdk'

export const setSource: typeof searchSonglistActions['setSource'] = (source) => {
  searchSonglistActions.setSource(source)
}
export const setSearchText: typeof searchSonglistActions['setSearchText'] = (text) => {
  searchSonglistActions.setSearchText(text)
}
const setListInfo: typeof searchSonglistActions['setListInfo'] = (result, page, text) => {
  return searchSonglistActions.setListInfo(result, page, text)
}

export const clearListInfo: typeof searchSonglistActions['clearListInfo'] = (source) => {
  searchSonglistActions.clearListInfo(source)
}


// 每个搜索源（含 all）最近一次请求的序号，只有最新请求的回包才能写入 store（F-03）。
const requestSeqMap = new Map<Source, number>()
const nextRequestSeq = (sourceId: Source) => {
  const seq = (requestSeqMap.get(sourceId) ?? 0) + 1
  requestSeqMap.set(sourceId, seq)
  return seq
}
// 搜索页同一时间只展示一个列表：记录最近一次发起的搜索（含切换关键词/音源），
// 其他源（包括之前仍在途的旧源）的回包一律视为过期，不写入 store。
let activeRequest: { sourceId: Source, seq: number } | null = null

// 单源搜索结果的总页数：total/limit 可用时按接口返回计算；缺失时按当前页是否满页估算。
const getMaxPage = (data: SearchResult, page: number) => {
  if (data.total > 0 && data.limit > 0) return Math.max(1, Math.ceil(data.total / data.limit))
  return data.list.length >= (data.limit || 1) ? page + 1 : page
}

// “全部”源搜索的结束页 = 各源最大页数的最大值，供组件判断 end 状态。
const updateAllMaxPage = () => {
  let maxPage = 1
  for (const source of searchSonglistState.sources) {
    if (source == 'all') continue
    const sourceMaxPage = searchSonglistState.maxPages[source]
    if (typeof sourceMaxPage == 'number' && sourceMaxPage > maxPage) maxPage = sourceMaxPage
  }
  searchSonglistState.maxPages.all = maxPage
}

/**
 * 搜索歌单
 * @param text 关键词
 * @param page 页码
 * @param sourceId 音源（含 'all'）
 * @param isRefresh 是否刷新：刷新时跳过单源 key 缓存，强制重新请求（F-05）
 */
export const search = async(text: string, page: number, sourceId: Source, isRefresh = false): Promise<ListInfoItem[]> => {
  const listInfo = searchSonglistState.listInfos[sourceId]!
  // if (!text) return []
  const key = `${page}__${sourceId}__${text}`
  const seq = nextRequestSeq(sourceId)
  activeRequest = { sourceId, seq }
  const isLatest = () => activeRequest?.sourceId === sourceId && activeRequest.seq === seq
  if (sourceId == 'all') {
    listInfo.key = key
    let task = []
    for (const source of searchSonglistState.sources) {
      if (source == 'all' || (page > 1 && page > (searchSonglistState.maxPages[source]!))) continue
      task.push(((musicSdk[source]?.songList.search(text, page, searchSonglistState.listInfos.all.limit) as Promise<SearchResult>) ?? Promise.reject(new Error('source not found: ' + source))).catch((error: any) => {
        console.log(error)
        return {
          list: [],
          total: 0,
          limit: searchSonglistState.listInfos.all.limit,
          source,
        }
      }))
    }
    return Promise.all(task).then((results: SearchResult[]) => {
      if (!isLatest() || key != listInfo.key) return []
      setSearchText(text)
      setSource(sourceId)
      const list = setListInfo(results, page, text)
      updateAllMaxPage()
      return list
    })
  } else {
    // 单源缓存只在“同一关键词、同一页、非刷新”时命中；key 仅在成功后更新，
    // 失败不会留下失败页的 key（F-04），刷新跳过缓存（F-05）。
    if (!isRefresh && listInfo?.key == key && listInfo?.page == page && listInfo?.list.length) return listInfo?.list
    return ((musicSdk[sourceId]?.songList.search(text, page, listInfo.limit) as Promise<SearchResult>).then((data: SearchResult) => {
      if (!isLatest()) return []
      listInfo.key = key
      setSearchText(text)
      setSource(sourceId)
      const list = setListInfo(data, page, text)
      searchSonglistState.maxPages[sourceId] = getMaxPage(data, page)
      return list
    }) ?? Promise.reject(new Error('source not found: ' + sourceId))).catch((err: any) => {
      if (isLatest() && listInfo.list.length && page == 1) clearListInfo(sourceId)
      throw err
    })
  }
}
