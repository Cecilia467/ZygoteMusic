// import { dateFormat } from '@/utils/common'
import { setListUpdateTime } from '@/utils/data'
import { overwriteListMusics, setFetchingListStatus } from './list'
import { getListDetailAll } from '@/core/songlist'
import { getListDetailAll as getBoardListAll } from '@/core/leaderboard'
import listState from '@/store/list/state'

const hasUserList = (id: string) => listState.userList.some(list => list.id == id)

const fetchList = async(id: string, source: LX.OnlineSource, sourceListId: string) => {
  setFetchingListStatus(id, true)

  let promise
  if (/^board__/.test(sourceListId)) {
    const id = sourceListId.replace(/^board__/, '')
    promise = id ? getBoardListAll(id, true) : Promise.reject(new Error('id not defined: ' + sourceListId))
  } else {
    promise = getListDetailAll(source, sourceListId, true)
  }
  return promise.finally(() => {
    setFetchingListStatus(id, false)
  })
}

export default async(targetListInfo: LX.List.UserListInfo) => {
  // console.log(targetListInfo)
  // Silently resolving made the caller show "sync success" without doing
  // anything. Missing source data must be reported as a failure.
  if (!targetListInfo.source || !targetListInfo.sourceListId) throw new Error('sync source info missing: ' + targetListInfo.id)
  if (!hasUserList(targetListInfo.id)) throw new Error('sync target list not found: ' + targetListInfo.id)
  const list = await fetchList(targetListInfo.id, targetListInfo.source, targetListInfo.sourceListId)
  // console.log(list)
  // 拉取期间列表可能被用户删除；此时不能再把歌曲写回已删除的列表，否则会产生孤儿存储。
  if (!hasUserList(targetListInfo.id)) throw new Error('sync target list removed: ' + targetListInfo.id)
  // 必须等待落盘完成后再让调用方提示成功，写入失败也要向上抛出。
  await overwriteListMusics(targetListInfo.id, list)
  const now = Date.now()
  await setListUpdateTime(targetListInfo.id, now)
  // TODO
  // setUpdateTime(targetListInfo.id, dateFormat(now))
}
