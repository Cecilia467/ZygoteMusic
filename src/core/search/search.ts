import searchState from '@/store/search/state'
import searchActions from '@/store/search/action'
import { getSearchHistory as getSearchHistoryFromStore, saveSearchHistory } from '@/utils/data'


// 搜索历史是否已经从持久化存储加载进内存。
// 不能用 historyList.length 判断：用户清空/删完历史后长度为 0，但此时内存里的“空列表”才是最新状态，
// 若再当作“未加载”去读磁盘，会在节流写入落盘前把旧历史重新读回来。
let isHistoryLoaded = false
// 并发调用（如连续搜索/同时进入搜索页）共享同一次磁盘读取，避免后到的加载结果覆盖先到的修改
let historyLoadPromise: Promise<string[]> | null = null
// 清空历史时递增，让仍在途的磁盘读取结果失效，避免已删除的历史被重新写回。
let historyLoadVersion = 0

const loadSearchHistory = async(): Promise<string[]> => {
  historyLoadPromise ??= (async() => {
    const version = historyLoadVersion
    try {
      const list = await getSearchHistoryFromStore()
      if (version !== historyLoadVersion) return [...searchState.historyList]
      isHistoryLoaded = true
      searchActions.setHistoryWord([...list])
      return [...list]
    } finally {
      historyLoadPromise = null
    }
  })()
  return historyLoadPromise
}

export const setSearchType: typeof searchActions['setSearchType'] = (type) => {
  searchActions.setSearchType(type)
}
export const setTempSource: typeof searchActions['setTempSource'] = (source) => {
  searchActions.setTempSource(source)
}
export const setSearchText: typeof searchActions['setSearchText'] = (text) => {
  searchActions.setSearchText(text)
}
export const setTipListInfo: typeof searchActions['setTipListInfo'] = (text, source) => {
  searchActions.setTipListInfo(text, source)
}
export const setTipList: typeof searchActions['setTipList'] = (list) => {
  searchActions.setTipList(list)
}

export const getSearchHistory = async() => {
  if (!isHistoryLoaded) return loadSearchHistory()
  return [...searchState.historyList]
}
export const addHistoryWord = async(word: string) => {
  // 是否记录历史与“搜索页是否展示历史区域”的开关无关，开关只控制 HistorySearch 是否渲染
  if (!word) return
  if (!isHistoryLoaded) await loadSearchHistory()
  const list = searchActions.addHistoryWord(word)
  if (!list) return
  void saveSearchHistory(list)
}
export const removeHistoryWord = (index: number) => {
  if (!Number.isInteger(index) || index < 0 || index >= searchState.historyList.length) return
  const list = searchActions.removeHistoryWord(index)
  void saveSearchHistory(list)
}
export const clearHistoryList = () => {
  // 空列表也是有效状态，标记为已加载，避免短时间内重新进入搜索页时又从磁盘读回旧历史
  historyLoadVersion += 1
  isHistoryLoaded = true
  const list = searchActions.clearHistoryList()
  void saveSearchHistory(list)
}
