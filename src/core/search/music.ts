import searchMusicState, { type Source } from '@/store/search/music/state'
import searchMusicActions, { type SearchResult } from '@/store/search/music/action'
import musicSdk from '@/utils/musicSdk'

export const setSource: typeof searchMusicActions['setSource'] = (source) => {
  searchMusicActions.setSource(source)
}
export const setSearchText: typeof searchMusicActions['setSearchText'] = (text) => {
  searchMusicActions.setSearchText(text)
}
export const setListInfo: typeof searchMusicActions['setListInfo'] = (result, id, page) => {
  return searchMusicActions.setListInfo(result, id, page)
}

export const clearListInfo: typeof searchMusicActions['clearListInfo'] = (source) => {
  searchMusicActions.clearListInfo(source)
}


// 每个搜索源（含 all）最近一次请求的序号。只有最新一次请求的回包/partial 才允许写入
// store 或返回给调用方，避免慢请求的旧回包覆盖新关键词或新源的结果（F-03）。
const requestSeqMap = new Map<Source, number>()
const nextRequestSeq = (sourceId: Source) => {
  const seq = (requestSeqMap.get(sourceId) ?? 0) + 1
  requestSeqMap.set(sourceId, seq)
  return seq
}
// 搜索页同一时间只展示一个列表：记录最近一次发起的搜索（含切换关键词/音源），
// 其他源（包括之前仍在途的旧源）的回包一律视为过期，不写入 store。
let activeRequest: { sourceId: Source, seq: number } | null = null

/**
 * 搜索歌曲
 * @param text 关键词
 * @param page 页码
 * @param sourceId 音源（含 'all'）
 * @param onPartial “全部”源第一页时，各源结果陆续返回的回调
 * @param isRefresh 是否刷新：刷新时跳过单源 key 缓存，强制重新请求（F-05）
 */
export const search = async(text: string, page: number, sourceId: Source, onPartial?: (list: LX.Music.MusicInfoOnline[]) => void, isRefresh = false): Promise<LX.Music.MusicInfoOnline[]> => {
  if (!text) return []
  const listInfo = searchMusicState.listInfos[sourceId]!
  const key = `${page}__${text}`
  const seq = nextRequestSeq(sourceId)
  activeRequest = { sourceId, seq }
  const isLatest = () => activeRequest?.sourceId === sourceId && activeRequest.seq === seq
  if (sourceId == 'all') {
    listInfo.key = key
    let task: Array<Promise<SearchResult>> = []
    for (const source of searchMusicState.sources) {
      if (source == 'all') continue
      task.push(((musicSdk[source]?.musicSearch.search(text, page, searchMusicState.listInfos.all.limit) as Promise<SearchResult>) ?? Promise.reject(new Error('source not found: ' + source))).catch((error: any) => {
        console.log(error)
        return {
          allPage: 1,
          limit: 30,
          list: [],
          source,
          total: 0,
        }
      }))
    }
    // Show each source's results as soon as it answers instead of waiting for the
    // slowest provider (several sources routinely need 10–15 s or time out on
    // this network). The final Promise still resolves with all sources merged.
    const collected: SearchResult[] = []
    return Promise.all(task.map(async promise => {
      const result = await promise
      collected.push(result)
      if (isLatest() && key == listInfo.key && onPartial && page === 1) {
        try {
          const partial = setListInfo(collected.slice(), page, text)
          onPartial(partial)
        } catch {}
      }
      return result
    })).then((results: SearchResult[]) => {
      if (!isLatest() || key != listInfo.key) return []
      setSearchText(text)
      setSource(sourceId)
      return setListInfo(results, page, text)
    })
  } else {
    // 单源缓存只在“同一关键词、同一页、非刷新”时命中。
    // `listInfo.key` 仅在请求成功写入列表后更新（失败时保持上一页的 key），
    // 这样加载更多失败后重试不会命中失败请求留下的 key 而永远返回旧缓存（F-04）；
    // 刷新（isRefresh）跳过缓存，强制重新请求第一页（F-05）。
    if (!isRefresh && listInfo?.key == key && listInfo?.page == page && listInfo?.list.length) return listInfo?.list
    return (musicSdk[sourceId]?.musicSearch.search(text, page, listInfo.limit).then((data: SearchResult) => {
      if (!isLatest()) return []
      listInfo.key = key
      setSearchText(text)
      setSource(sourceId)
      return setListInfo(data, page, text)
    }) ?? Promise.reject(new Error('source not found: ' + sourceId))).catch((err: any) => {
      if (isLatest() && listInfo.list.length && page == 1) clearListInfo(sourceId)
      throw err
    })
  }
}
