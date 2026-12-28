import searchMusicState, { type Source } from '@/store/search/music/state'
import searchMusicActions, { type SearchResult } from '@/store/search/music/action'
import musicSdk from '@/utils/musicSdk'

export const setSource: typeof searchMusicActions['setSource'] = (source) => {
  searchMusicActions.setSource(source)
}
export const setSearchText: typeof searchMusicActions['setSearchText'] = (text) => {
  searchMusicActions.setSearchText(text)
}
export const setListInfo: typeof searchMusicActions['setListInfo'] = (result, page) => {
  return searchMusicActions.setListInfo(result, page)
}

export const clearListInfo: typeof searchMusicActions['clearListInfo'] = (source) => {
  searchMusicActions.clearListInfo(source)
}

// 每个搜索源最近一次请求的序号。只有最新一次请求的回包才允许写入 store 或返回给调用方，
// 避免慢请求的旧回包覆盖新关键词或新源的结果。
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
 * 作废当前所有在途搜索请求。
 * 搜索页命中 UI 缓存时不会真正调用 `search()`，但此时可能仍有同一来源/旧来源的
 * 请求在途；若不通知 core，迟到的回包仍会被视为“最新”并写入 store，导致界面显示
 * 缓存关键词的结果而 store 被另一个关键词覆盖，后续加载更多会把两个关键词的结果
 * 拼在一起。
 */
export const cancelPendingSearch = () => {
  activeRequest = null
}

/**
 * 搜索歌曲（单源）
 * @param text 关键词
 * @param page 页码
 * @param sourceId 音源
 * @param isRefresh 是否刷新：刷新时跳过单源 key 缓存，强制重新请求
 */
export const search = async(text: string, page: number, sourceId: Source, isRefresh = false): Promise<LX.Music.MusicInfoOnline[]> => {
  if (!text) return []
  const listInfo = searchMusicState.listInfos[sourceId]!
  const key = `${page}__${text}`
  const seq = nextRequestSeq(sourceId)
  activeRequest = { sourceId, seq }
  const isLatest = () => activeRequest?.sourceId === sourceId && activeRequest.seq === seq
  // 单源缓存只在“同一关键词、同一页、非刷新”时命中。
  // `listInfo.key` 仅在请求成功写入列表后更新（失败时保持上一页的 key），
  // 这样加载更多失败后重试不会命中失败请求留下的 key 而永远返回旧缓存；
  // 刷新（isRefresh）跳过缓存，强制重新请求第一页。
  if (!isRefresh && listInfo?.key == key && listInfo?.page == page && listInfo?.list.length) return listInfo?.list
  return (musicSdk[sourceId]?.musicSearch.search(text, page, listInfo.limit).then((data: SearchResult) => {
    if (!isLatest()) return []
    listInfo.key = key
    setSearchText(text)
    setSource(sourceId)
    return setListInfo(data, page)
  }) ?? Promise.reject(new Error('source not found: ' + sourceId))).catch((err: any) => {
    if (isLatest() && listInfo.list.length && page == 1) clearListInfo(sourceId)
    throw err
  })
}
