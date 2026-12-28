import { getPlayInfo } from '@/utils/data'
import { getListMusics } from '@/core/list'
import { playList, play } from '@/core/player/player'
import { getList } from '@/core/player/playInfo'
import { LIST_IDS } from '@/config/constant'


export default async(setting: LX.AppSetting) => {
  global.lx.restorePlayInfo = null
  let info: LX.Player.SavedPlayInfo | null
  try {
    info = await getPlayInfo()
  } catch (err) {
    console.warn('get play info failed', err)
    return
  }
  if (!info?.listId || info.index < 0) return

  let list: Array<LX.Music.MusicInfo | LX.Download.ListItem>
  try {
    list = info.listId == LIST_IDS.DOWNLOAD ? getList(info.listId) : await getListMusics(info.listId)
  } catch (err) {
    // 存档对应列表读取失败时放弃本次恢复，不能让启动初始化链因此中断
    console.warn('get restore list failed', err)
    return
  }
  const track = list[info.index]
  if (!track || (setting['player.isAutoCleanPlayedList'] && info.completedQueueIds?.includes(track.id))) return
  global.lx.restorePlayInfo = info

  await playList(info.listId, info.index)

  if (setting['player.startupAutoPlay']) setTimeout(play)
}
