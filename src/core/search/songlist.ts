import searchSonglistState, { type Source, type ListInfoItem } from '@/store/search/songlist/state'
import searchSonglistActions, { type SearchResult } from '@/store/search/songlist/action'
import musicSdk from '@/utils/musicSdk'

export const setSource: typeof searchSonglistActions['setSource'] = (source) => {
  searchSonglistActions.setSource(source)
}
export const setSearchText: typeof searchSonglistActions['setSearchText'] = (text) => {
  searchSonglistActions.setSearchText(text)
}
const setListInfo: typeof searchSonglistActions['setListInfo'] = (result, page) => {
  return searchSonglistActions.setListInfo(result, page)
}

export const clearListInfo: typeof searchSonglistActions['clearListInfo'] = (source) => {
  searchSonglistActions.clearListInfo(source)
}

// 每个搜索源最近一次请求的序号，只有最新一次请求的回包才能写入 store。
const requestSeqMap = new Map<Source, number>()
const nextRequestSeq = (sourceId: Source) => {
  const seq = (requestSeqMap.get(sourceId) ?? 0) + 1
  requestSeqMap.set(sourceId, seq)
  return seq
}
// 搜索页同一时间只展示一个列表：记录最近一次发起的搜索（含切换关键词/源），
// 其他源（包括之前仍在途的旧源）的回包一律视为过期，不写入 store。
let activeRequest: { sourceId: Source, seq: number } | null = null

/**
 * 作废当前所有在途歌单搜索请求。
 * 与歌曲搜索相同：UI 命中缓存时不会调用 `search()`，必须显式作废在途回包，
 * 否则迟到的旧关键词/旧来源结果会覆盖 store，造成缓存结果与 store 不一致。
 */
export const cancelPendingSearch = () => {
  activeRequest = null
}

// 单源搜索结果的总结页数：total/limit 可用时按接口返回计算；缺失时按当前页是否满页估算。
const getMaxPage = (data: SearchResult, page: number) => {
  if (data.total > 0 && data.limit > 0) return Math.max(1, Math.ceil(data.total / data.limit))
  return data.list.length >= (data.limit || 1) ? page + 1 : page
}

/**
 * 搜索歌单（单源）
 * @param text 关键词
 * @param page 页码
 * @param sourceId 音源
 * @param isRefresh 是否刷新：刷新时跳过单源 key 缓存，强制重新请求
 */
export const search = async(text: string, page: number, sourceId: Source, isRefresh = false): Promise<ListInfoItem[]> => {
  const listInfo = searchSonglistState.listInfos[sourceId]!
  const key = `${page}__${sourceId}__${text}`
  const seq = nextRequestSeq(sourceId)
  activeRequest = { sourceId, seq }
  const isLatest = () => activeRequest?.sourceId === sourceId && activeRequest.seq === seq
  // 单源缓存只在“同一关键词、同一页、非刷新”时命中；key 仅在成功后更新，
  // 失败不会留下失败页的 key，刷新跳过缓存。
  if (!isRefresh && listInfo?.key == key && listInfo?.page == page && listInfo?.list.length) return listInfo?.list
  return ((musicSdk[sourceId]?.songList.search(text, page, listInfo.limit) as Promise<SearchResult>).then((data: SearchResult) => {
    if (!isLatest()) return []
    listInfo.key = key
    setSearchText(text)
    setSource(sourceId)
    const list = setListInfo(data, page)
    searchSonglistState.maxPages[sourceId] = getMaxPage(data, page)
    return list
  }) ?? Promise.reject(new Error('source not found: ' + sourceId))).catch((err: any) => {
    if (isLatest() && listInfo.list.length && page == 1) clearListInfo(sourceId)
    throw err
  })
}
