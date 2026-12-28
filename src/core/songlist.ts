import songlistState, { type TagInfo, type ListDetailInfo, type ListInfo } from '@/store/songlist/state'
import songlistActions from '@/store/songlist/action'
import { deduplicationList, toNewMusicInfo } from '@/utils'
import musicSdk from '@/utils/musicSdk'


interface DetailPageCache {
  data: ListDetailInfo
  /** 已消费到的源站页号（下一次从 sourcePage + 1 继续取） */
  sourcePage: number
  /** 已从源站取回、但还没凑满当前本地页的剩余歌曲 */
  pending: LX.Music.MusicInfoOnline[]
  /** 源站总页数；total/limit 缺失时用 Infinity 表示未知，直到遇到空页 */
  sourceTotalPage: number
}
type LimitDetailCache = Map<string, DetailPageCache>
type CacheValue = LimitDetailCache | ListInfo

const cache = new Map<string, CacheValue>()
const LIST_LOAD_LIMIT = 30


/**
 * 获取排序列表
 * @param source
 * @returns
 */
export const getSortList = (source: LX.OnlineSource) => {
  return songlistState.sortList[source]!
}

/**
 * 获取标签列表
 * @param source
 * @returns
 */
export const getTags = async<T extends LX.OnlineSource>(source: T) => {
  if (songlistState.tags[source]) return songlistState.tags[source] as TagInfo<T>
  const songList = musicSdk[source]?.songList
  if (!songList?.getTags) throw new Error('source not found: ' + source)
  const info = await (songList.getTags() as Promise<TagInfo<T>>)
  if (!info) throw new Error('empty tag info: ' + source)
  songlistActions.setTags(info, source)
  return info
}

/**
 * 设置列表加载加载前的基本信息（用于加载失败后的重新加载）
 * @param source
 * @param tagId
 * @param sortId
 */
export const setListInfo: typeof songlistActions.setListInfo = (source, tagId, sortId) => {
  clearList()
  songlistActions.setListInfo(source, tagId, sortId)
}
/**
 * 设置列表信息
 * @param result
 * @param tagId
 * @param sortId
 * @param page
 * @returns
 */
export const setList: typeof songlistActions.setList = (result, tagId, sortId, page) => {
  return songlistActions.setList(result, tagId, sortId, page)
}

export const clearList = () => {
  songlistActions.clearList()
}

/**
 * 获取歌单列表
 * @param source 歌单源
 * @param tabId 类型id
 * @param sortId 排序
 * @param page 页数
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getList = async(source: LX.OnlineSource, tabId: string, sortId: string, page: number, isRefresh = false): Promise<ListInfo> => {
  const keyPrefix = `slist__${source}__${sortId}__${tabId}__`
  const pageKey = `${keyPrefix}${page}`

  if (isRefresh) {
    // 刷新第 1 页后，后续“加载更多”不能继续命中刷新前的第 2..N 页旧缓存。
    for (const key of [...cache.keys()]) {
      if (key.startsWith(keyPrefix)) cache.delete(key)
    }
  } else {
    const listCache = cache.get(pageKey) as ListInfo | undefined
    if (listCache) return listCache
  }

  return musicSdk[source]?.songList.getList(sortId, tabId, page).then((result: ListInfo) => {
    cache.set(pageKey, result)
    return result
    // if (pageKey != listInfo.key) return
    // setList(result, tabId, sortId, page)
  })
}


/**
 * 获取歌单详情内单页分页歌曲（用于在本地控制每页大小）
 * @param source 源
 * @param id 歌单id
 * @param page 页数
 * @returns
 */
const getPageKey = (source: LX.OnlineSource, id: string, page: number) => `sdetail__${source}__${id}__${page}`

/**
 * 生成本地第 page 页（每页 30 首）。本地分页不再假设源站每页恰好 30 首：
 * 不足 30 首的源页会继续向后取，直到凑满当前页或源站耗尽；多出的歌曲留给下一页。
 * 这样 bd 排行榜（每源页 20 首）等源站页大小小于 30 的场景不会出现尾页不可达/全量截断。
 */
const getListDetailLimit = async(source: LX.OnlineSource, id: string, page: number): Promise<ListDetailInfo> => {
  const listKey = `sdetail__${source}__${id}`
  let listCache = cache.get(listKey) as LimitDetailCache
  if (!listCache) cache.set(listKey, listCache = new Map())

  // 如果前面缺页（例如直接请求第 2 页），先按顺序补齐，保证 sourcePage/pending 连续。
  let startPage = 1
  while (startPage < page && listCache.has(getPageKey(source, id, startPage))) startPage++

  for (let p = startPage; p <= page; p++) {
    const pageKey = getPageKey(source, id, p)
    if (listCache.has(pageKey)) continue

    const prev = p > 1 ? listCache.get(getPageKey(source, id, p - 1)) : undefined
    let sourcePage = prev?.sourcePage ?? 0
    let sourceTotalPage = prev?.sourceTotalPage ?? Infinity
    const pending = prev?.pending ? [...prev.pending] : []
    let baseResult: ListDetailInfo | null = null
    let exhausted = false

    while (pending.length < LIST_LOAD_LIMIT && !exhausted) {
      if (sourcePage >= sourceTotalPage) {
        exhausted = true
        break
      }
      const nextSourcePage = sourcePage + 1
      const result = await (musicSdk[source]?.songList.getListDetail(id, nextSourcePage) as Promise<ListDetailInfo> | undefined)
      if (listCache !== cache.get(listKey)) throw new Error('songlist cache refreshed')
      if (!result) throw new Error('source not found')
      sourcePage = nextSourcePage
      baseResult = result
      if (result.total > 0 && result.limit > 0) {
        sourceTotalPage = Math.ceil(result.total / result.limit)
      }
      const mapped = deduplicationList(result.list.map(m => toNewMusicInfo(m)) as LX.Music.MusicInfoOnline[])
      if (!mapped.length) {
        // 源站声称还有页但返回空页，视为已耗尽，避免无限请求。
        sourceTotalPage = sourcePage
        exhausted = true
        break
      }
      pending.push(...mapped)
    }

    // 只有整页凑满 30 首才允许从“后面还有数据”推断下一页；否则按 total 计算。
    const list = pending.splice(0, LIST_LOAD_LIMIT)
    const fallback = prev?.data
    const base = baseResult ?? fallback
    if (!base) throw new Error('songlist page base missing')
    const total = base.total ?? 0
    const maxPage = total > 0
      ? Math.max(1, Math.ceil(total / LIST_LOAD_LIMIT))
      : p + (list.length >= LIST_LOAD_LIMIT ? 1 : 0)
    const data: ListDetailInfo = {
      ...base,
      list,
      page: p,
      limit: LIST_LOAD_LIMIT,
      maxPage,
      total,
      key: null,
    }
    listCache.set(pageKey, {
      data,
      sourcePage,
      pending,
      sourceTotalPage,
    })
  }

  const pageCache = listCache.get(getPageKey(source, id, page))
  if (pageCache) return pageCache.data
  throw new Error('songlist page cache missing')
}

/**
 * 设置列表加载加载前的基本信息（用于加载失败后的重新加载）
 * @param source
 * @param tagId
 * @param sortId
 */
export const setListDetailInfo: typeof songlistActions.setListDetailInfo = (source, id) => {
  clearListDetail()
  songlistActions.setListDetailInfo(source, id)
}
export const setListDetail: typeof songlistActions.setListDetail = (result, id, page) => {
  return songlistActions.setListDetail(result, id, page)
}

export const clearListDetail = () => {
  songlistActions.clearListDetail()
}

/**
 * 获取歌单内单页歌曲
 * @param id 歌单id
 * @param source 歌单源
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getListDetail = async(id: string, source: LX.OnlineSource, page: number, isRefresh = false): Promise<ListDetailInfo> => {
  const listKey = `sdetail__${source}__${id}`
  const pageKey = `sdetail__${source}__${id}__${page}`

  let listCache = cache.get(listKey) as LimitDetailCache
  if (!listCache || isRefresh) {
    cache.set(listKey, listCache = new Map())
  }

  const pageCache = listCache.get(pageKey)
  if (pageCache) return pageCache.data

  return getListDetailLimit(source, id, page)
}

/**
 * 获取歌单内全部歌曲
 * @param id 歌单id
 * @param source 歌单源
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getListDetailAll = async(source: LX.OnlineSource, id: string, isRefresh = false): Promise<LX.Music.MusicInfoOnline[]> => {
  // console.log(tabId)
  const listKey = `sdetail__${source}__${id}`
  let listCache = cache.get(listKey) as LimitDetailCache
  if (!listCache || isRefresh) {
    cache.set(listKey, listCache = new Map())
  }

  const loadData = async(page: number): Promise<ListDetailInfo> => {
    // 刷新（isRefresh）会替换整个 Map；旧 Map 里已缓存的页不能再返回，否则会与
    // 刷新后的新页混在一起。发现缓存被替换就放弃本次全量读取，由调用方重试。
    if (listCache !== cache.get(listKey)) throw new Error('songlist cache refreshed')
    const pageKey = getPageKey(source, id, page)
    const pageCache = listCache.get(pageKey)
    if (pageCache) return pageCache.data
    return getListDetailLimit(source, id, page)
  }
  const first = await loadData(1)
  const pages: ListDetailInfo[] = [first]
  let maxPage = Math.max(1, first.maxPage || 1)
  let page = 1
  while (page < maxPage) {
    page++
    const result = await loadData(page)
    if (!result.list.length) break
    pages.push(result)
    // total 未知时，当前页满页会由 core 返回 page + 1，循环继续直到短页/空页。
    if (result.maxPage > maxPage) maxPage = result.maxPage
  }
  return deduplicationList(pages.flatMap(result => result.list))
}
