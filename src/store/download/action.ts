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
  // 并发创建/重复点击可能把相同 id 的任务同时送进来；写入前按当前列表再过滤一次，
  // 避免 downloadList 出现重复 id（FlatList key 冲突、runningTasks 映射错乱、启动循环）。
  const idSet = new Set(state.downloadList.map(task => task.id))
  const newTasks = tasks.filter(task => {
    if (idSet.has(task.id)) return false
    idSet.add(task.id)
    return true
  })
  if (!newTasks.length) return
  if (addMusicLocationType == 'top') arrUnshift(state.downloadList, newTasks)
  else arrPush(state.downloadList, newTasks)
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
