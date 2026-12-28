import { createList, overwriteListMusics, setTrialListIsPlaylistClone } from '@/core/list'
import { playList } from '@/core/player/player'
import { getListDetail, getListDetailAll } from '@/core/songlist'
import { LIST_IDS } from '@/config/constant'
import listState from '@/store/list/state'
import syncSourceList from '@/core/syncSourceList'
import { getListMusicSync } from '@/utils/listManage'
import { confirmDialog, toMD5, toast } from '@/utils/tools'
import { type Source } from '@/store/songlist/state'

const getListId = (id: string, source: LX.OnlineSource) => `${source}__${id}`

export const handlePlay = async(id: string, source: Source, list?: LX.Music.MusicInfoOnline[], index = 0) => {
  try {
    let targetList = list?.length ? list : (await getListDetail(id, source, 1)).list
    if (!targetList.length) return
    const targetMusic = targetList[index] ?? targetList[0]
    if (!targetMusic) return

    // 歌单播放统一克隆到试听列表并从试听列表播放：
    // 点击单曲只克隆该单曲（由 OnlineList 通用逻辑处理），播放全部则克隆整个歌单。
    let fullList = targetList
    try {
      const all = await getListDetailAll(source, id)
      if (all.length) fullList = all
    } catch (err) {
      console.warn('get full songlist failed', err)
    }
    // 每次从歌单开始新的试听时，试听列表只保留本次克隆的歌单歌曲
    await overwriteListMusics(LIST_IDS.DEFAULT, fullList)
    setTrialListIsPlaylistClone(true)

    const playIndex = getListMusicSync(LIST_IDS.DEFAULT).findIndex(m => m.id == targetMusic.id)
    void playList(LIST_IDS.DEFAULT, playIndex < 0 ? 0 : playIndex)
  } catch (err) {
    console.warn('play songlist failed', err)
    toast(global.i18n.t('load_failed'))
  }
}

export const handleCollect = async(id: string, source: Source, name: string) => {
  try {
    // 收藏列表写入/同步（syncSourceList → getListDetailAll(source, sourceListId)）使用的都是裸歌单 id，
    // 查重必须与写入方保持一致（按 source + 裸 id 匹配），否则永远不命中、可反复“收藏”（F-12）。
    const targetList = listState.userList.find(l => l.source == source && l.sourceListId == id)
    if (targetList) {
      const confirm = await confirmDialog({
        title: global.i18n.t('dialog_title_collect_songlist'),
        message: global.i18n.t('duplicate_list_tip', { name: targetList.name }),
        cancelButtonText: global.i18n.t('list_import_part_button_cancel'),
        confirmButtonText: global.i18n.t('confirm_button_text'),
      })
      if (!confirm) return
      await syncSourceList(targetList)
      return
    }

    const list = await getListDetailAll(source, id)
    await createList({
      name,
      id: `${source}_${toMD5(getListId(id, source))}`,
      list,
      source,
      sourceListId: id,
    })
    toast(global.i18n.t('collect_success'))
  } catch (err) {
    console.warn('collect songlist failed', err)
    toast(global.i18n.t('list_update_error', { name }))
  }
}
