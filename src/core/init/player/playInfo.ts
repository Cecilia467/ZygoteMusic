import { getPlayInfo } from '@/utils/data'
import { getListMusics } from '@/core/list'
import { playList, play } from '@/core/player/player'
import { getList } from '@/core/player/playInfo'
import { LIST_IDS } from '@/config/constant'


export default async(setting: LX.AppSetting) => {
  const info = await getPlayInfo()
  global.lx.restorePlayInfo = null
  if (!info?.listId || info.index < 0) return

  const list = info.listId == LIST_IDS.DOWNLOAD ? getList(info.listId) : await getListMusics(info.listId)
  const track = list[info.index]
  if (!track || (setting['player.isAutoCleanPlayedList'] && info.completedQueueIds?.includes(track.id))) return
  global.lx.restorePlayInfo = info

  await playList(info.listId, info.index)

  if (setting['player.startupAutoPlay']) setTimeout(play)
}
