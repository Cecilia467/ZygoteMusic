import state from '@/store/search/up/state'
import actions, { type SearchResult } from '@/store/search/up/action'
import musicSdk from '@/utils/musicSdk'
import { type UpItem } from '@/store/search/up/state'

let activeRequest = 0

export const cancelPendingUpSearch = () => {
  activeRequest += 1
}

export const searchUp = async(text: string, page = 1, isRefresh = false): Promise<UpItem[]> => {
  if (!text) return []
  const info = state.listInfo
  const key = `${page}__${text}`
  const seq = ++activeRequest
  if (!isRefresh && info.key === key && info.page === page && info.list.length) return info.list
  return musicSdk.bili.userSearch.search(text, page, info.limit).then((data: SearchResult) => {
    if (seq !== activeRequest) return []
    return actions.setListInfo(data, page, text)
  }).catch((err: any) => {
    if (seq === activeRequest && info.list.length && page === 1) actions.clearListInfo()
    throw err
  })
}
