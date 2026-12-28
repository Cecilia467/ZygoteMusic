import leaderboardState, { type Board, type ListDetailInfo } from '@/store/leaderboard/state'
import leaderboardActions from '@/store/leaderboard/action'
import { deduplicationList, toNewMusicInfo } from '@/utils'
import musicSdk from '@/utils/musicSdk'

/**
 * 获取排行榜内单页歌曲
 * @param id 排行榜id  {souce}__{bangId}
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const setListDetailInfo = (id: string) => {
  clearListDetail()
  const [source] = id.split('__') as [LX.OnlineSource, string]
  leaderboardActions.setListDetailInfo(source, id)
}
export const setListDetail = (result: ListDetailInfo, id: string, page: number) => {
  return leaderboardActions.setListDetail(result, id, page)
}

export const clearListDetail = () => {
  leaderboardActions.clearListDetail()
}

const setBoard = (board: Board, source: LX.OnlineSource) => {
  leaderboardActions.setBoard(board, source)
}

interface PageCache {
  data: ListDetailInfo
  /** 已消费到的源站页号（下一次从 sourcePage + 1 继续取） */
  sourcePage: number
  /** 已从源站取回、但还没凑满当前本地页的剩余歌曲 */
  pending: LX.Music.MusicInfoOnline[]
  /** 源站总页数；total/limit 缺失时用 Infinity 表示未知，直到遇到空页 */
  sourceTotalPage: number
}
type CacheValue = Map<string, PageCache>

const cache = new Map<string, CacheValue>()
const LIST_LOAD_LIMIT = 30

export const getBoardsList = async(source: LX.OnlineSource) => {
  // const source = (await getLeaderboardSetting()).source as LX.OnlineSource
  if (leaderboardState.boards[source]) return leaderboardState.boards[source].list
  const board = await (musicSdk[source]?.leaderboard.getBoards() as Promise<Board>)
  setBoard(board, source)
  return leaderboardState.boards[source]!.list
}

const getPageKey = (source: LX.OnlineSource, bangId: string, page: number) => `${source}__${bangId}__${page}`

/**
 * 生成本地第 page 页（每页 30 首）。不足 30 首的源页会继续向后取，直到凑满当前页或源站耗尽；
 * 这样 bd 排行榜（源页每页 20 首）不会出现本地页数大于 total/30 导致的尾页不可达。
 */
const getListLimit = async(source: LX.OnlineSource, bangId: string, page: number): Promise<ListDetailInfo> => {
  const listKey = `${source}__${bangId}`
  let listCache = cache.get(listKey)!
  if (!listCache) cache.set(listKey, listCache = new Map<string, PageCache>())

  let startPage = 1
  while (startPage < page && listCache.has(getPageKey(source, bangId, startPage))) startPage++

  for (let p = startPage; p <= page; p++) {
    const pageKey = getPageKey(source, bangId, p)
    if (listCache.has(pageKey)) continue

    const prev = p > 1 ? listCache.get(getPageKey(source, bangId, p - 1)) : undefined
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
      const result = await (musicSdk[source]?.leaderboard.getList(bangId, nextSourcePage) as Promise<ListDetailInfo> | undefined)
      if (listCache !== cache.get(listKey)) throw new Error('leaderboard cache refreshed')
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

    const list = pending.splice(0, LIST_LOAD_LIMIT)
    const base = baseResult ?? prev?.data
    if (!base) throw new Error('leaderboard page base missing')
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

  const pageCache = listCache.get(getPageKey(source, bangId, page))
  if (pageCache) return pageCache.data
  throw new Error('leaderboard page cache missing')
}

/**
 * 获取排行榜内单页歌曲
 * @param id 排行榜id  {souce}__{bangId}
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getListDetail = async(id: string, page: number, isRefresh = false): Promise<ListDetailInfo> => {
  const [source, bangId] = id.split('__') as [LX.OnlineSource, string]
  const listKey = `${source}__${bangId}`
  const pageKey = getPageKey(source, bangId, page)

  let listCache = cache.get(listKey)
  if (!listCache || isRefresh) {
    cache.set(listKey, listCache = new Map<string, PageCache>())
  }

  const pageCache = listCache.get(pageKey)
  if (pageCache) return pageCache.data

  return getListLimit(source, bangId, page)
}

/**
 * 获取排行榜内全部歌曲
 * @param id 排行榜id  {souce}__{id}
 * @param isRefresh 是否跳过缓存
 * @returns
 */
export const getListDetailAll = async(id: string, isRefresh = false): Promise<LX.Music.MusicInfoOnline[]> => {
  const [source, bangId] = id.split('__') as [LX.OnlineSource, string]
  const listKey = `${source}__${bangId}`
  let listCache = cache.get(listKey)!
  if (!listCache || isRefresh) {
    cache.set(listKey, listCache = new Map<string, PageCache>())
  }

  const loadData = async(page: number): Promise<ListDetailInfo> => {
    // 刷新会替换整个 Map；旧 Map 里已缓存的页不能继续返回，避免新旧页混在一起。
    if (listCache !== cache.get(listKey)) throw new Error('leaderboard cache refreshed')
    const pageKey = getPageKey(source, bangId, page)
    const pageCache = listCache.get(pageKey)
    if (pageCache) return pageCache.data
    return getListLimit(source, bangId, page)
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
