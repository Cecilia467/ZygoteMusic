import { createList, overwriteListMusics, setTrialListIsPlaylistClone } from '@/core/list'
import { playList } from '@/core/player/player'
import { getListDetail, getListDetailAll } from '@/core/leaderboard'
import { LIST_IDS } from '@/config/constant'
import listState from '@/store/list/state'
import syncSourceList from '@/core/syncSourceList'
import { getListMusicSync } from '@/utils/listManage'
import { confirmDialog, toMD5, toast } from '@/utils/tools'


const getListId = (id: string) => `board__${id}`

export const handlePlay = async(id: string, list?: LX.Music.MusicInfoOnline[], index = 0) => {
  try {
    let targetList = list?.length ? list : (await getListDetail(id, 1)).list
    if (!targetList.length) return
    const targetMusic = targetList[index] ?? targetList[0]
    if (!targetMusic) return

    // 排行榜不再使用临时列表排队播放：先把整个排行榜克隆到试听列表，
    // 再从所点击歌曲的位置开始从试听列表播放。
    let fullList = targetList
    try {
      const all = await getListDetailAll(id)
      if (all.length) fullList = all
    } catch (err) {
      console.warn('get full leaderboard failed', err)
    }
    // 每次从榜单开始新的试听时，试听列表只保留本次克隆的榜单歌曲
    await overwriteListMusics(LIST_IDS.DEFAULT, fullList)
    setTrialListIsPlaylistClone(true)

    const playIndex = getListMusicSync(LIST_IDS.DEFAULT).findIndex(m => m.id == targetMusic.id)
    void playList(LIST_IDS.DEFAULT, playIndex < 0 ? 0 : playIndex)
  } catch (err) {
    console.warn('play leaderboard failed', err)
    toast(global.i18n.t('load_failed'))
  }
}

export const handleCollect = async(id: string, name: string, source: LX.OnlineSource) => {
  const listId = getListId(id)
  const targetList = listState.userList.find(l => l.sourceListId == listId)
  if (targetList) {
    const confirm = await confirmDialog({
      title: global.i18n.t('dialog_title_collect_songlist'),
      message: global.i18n.t('duplicate_list_tip', { name: targetList.name }),
      cancelButtonText: global.i18n.t('list_import_part_button_cancel'),
      confirmButtonText: global.i18n.t('confirm_button_text'),
    })
    if (!confirm) return
    void syncSourceList(targetList).catch(() => {
      toast(global.i18n.t('list_update_error', { name: targetList.name }))
    })
    return
  }

  try {
    const list = await getListDetailAll(id)
    await createList({
      name,
      id: `${source}_${toMD5(listId)}`,
      list,
      source,
      sourceListId: listId,
    })
    toast(global.i18n.t('collect_success'))
  } catch (err) {
    console.warn('collect leaderboard failed', err)
    toast(global.i18n.t('list_update_error', { name }))
  }
}
