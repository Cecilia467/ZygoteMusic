import { arrPush, arrUnshift } from '@/utils/common'
import { saveDownloadList } from '@/utils/data'
import state from './state'

/**
 * 下载列表数据发生变化，保存并通知界面更新
 */
export const emitUpdate = () => {
  saveDownloadList(state.downloadList)
  global.app_event.downloadListUpdate()
}

export const setDownloadList = (list: LX.Download.ListItem[]) => {
  state.downloadList = list
  emitUpdate()
}

export const addTasks = (tasks: LX.Download.ListItem[], addMusicLocationType: LX.AddMusicLocationType) => {
  if (addMusicLocationType == 'top') arrUnshift(state.downloadList, tasks)
  else arrPush(state.downloadList, tasks)
  emitUpdate()
}

export const removeTasks = (ids: string[]) => {
  const idSet = new Set(ids)
  state.downloadList = state.downloadList.filter(task => !idSet.has(task.id))
  emitUpdate()
}

export const updateTask = () => {
  emitUpdate()
}
