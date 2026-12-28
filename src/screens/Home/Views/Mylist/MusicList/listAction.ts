import { addListMusics, removeListMusics, updateListMusicPosition, updateListMusics } from '@/core/list'
import { playList, playListById, playNext } from '@/core/player/player'
import { addTempPlayList } from '@/core/player/tempPlayList'
import settingState from '@/store/setting/state'
import listState from '@/store/list/state'
import { similar, sortInsert, toOldMusicInfo } from '@/utils'
import { confirmDialog, openUrl, shareMusic, toast } from '@/utils/tools'
import { addDislikeInfo, hasDislike } from '@/core/dislikeList'
import playerState from '@/store/player/state'

import type { SelectInfo } from './ListMenu'
import { type Metadata } from '@/components/MetadataEditModal'
import musicSdk from '@/utils/musicSdk'
import { getListMusicSync } from '@/utils/listManage'
import { clearMusicUrlByMusic } from '@/utils/data'

export const handlePlay = (listId: SelectInfo['listId'], index: SelectInfo['index']) => {
  void playList(listId, index)
}
export const handlePlayLater = (listId: SelectInfo['listId'], musicInfo: SelectInfo['musicInfo'], selectedList: SelectInfo['selectedList'], onCancelSelect: () => void) => {
  if (selectedList.length) {
    addTempPlayList(selectedList.map(s => ({ listId, musicInfo: s })))
    onCancelSelect()
  } else {
    addTempPlayList([{ listId, musicInfo }])
  }
}

export const handleRemove = (listId: SelectInfo['listId'], musicInfo: SelectInfo['musicInfo'], selectedList: SelectInfo['selectedList'], onCancelSelect: () => void, extraIds: string[] = []) => {
  if (selectedList.length) {
    void confirmDialog({
      title: global.i18n.t('dialog_title_remove_songs'),
      message: global.i18n.t('list_remove_music_multi_tip', { num: selectedList.length }),
      confirmButtonText: global.i18n.t('list_remove_tip_button'),
    }).then(isRemove => {
      if (!isRemove) return
      // extraIds 用于“重复歌曲”弹窗：成对重复项被整体从弹窗移除时，需要同步从持久化列表删除。
      const ids = [...new Set([...selectedList.map(s => s.id), ...extraIds])]
      // 等持久化成功后再退出多选/更新 UI；失败时保留界面并提示，避免 UI 与存储不一致。
      void removeListMusics(listId, ids).then(() => {
        onCancelSelect()
      }).catch((err: any) => {
        toast(global.i18n.t('list_remove_cache_fail_tip', { msg: err?.message ?? '' }))
      })
    })
  } else {
    void removeListMusics(listId, [musicInfo.id]).catch((err: any) => {
      toast(global.i18n.t('list_remove_cache_fail_tip', { msg: err?.message ?? '' }))
    })
  }
}

export const handleUpdateMusicPosition = (position: number, listId: SelectInfo['listId'], musicInfo: SelectInfo['musicInfo'], selectedList: SelectInfo['selectedList'], onCancelSelect: () => void) => {
  if (selectedList.length) {
    void updateListMusicPosition(listId, position, selectedList.map(s => s.id))
    onCancelSelect()
  } else {
    void updateListMusicPosition(listId, position, [musicInfo.id])
  }
}

export const handleUpdateMusicInfo = (listId: SelectInfo['listId'], musicInfo: LX.Music.MusicInfoLocal, newInfo: Metadata) => {
  const nextMusicInfo: LX.Music.MusicInfoLocal = {
    ...musicInfo,
    name: newInfo.name,
    singer: newInfo.singer,
    meta: {
      ...musicInfo.meta,
      albumName: newInfo.albumName,
    },
  }
  // 本地歌曲 id 是文件路径，同一首歌可能同时存在于多个列表；只更新当前列表会让其他
  // 列表继续显示旧歌名/歌手/专辑。对所有列表都提交更新，listMusicUpdateInfo 只更新
  // 实际包含该 id 的列表。
  const listIds = new Set<string>([listId, listState.tempList.id, ...listState.allList.map(list => list.id)])
  void updateListMusics([...listIds].map(id => ({ id, musicInfo: nextMusicInfo })))
}


export const handleShare = (musicInfo: SelectInfo['musicInfo']) => {
  shareMusic(settingState.setting['common.shareType'], settingState.setting['download.fileName'], musicInfo)
}


export const searchListMusic = (list: LX.Music.MusicInfo[], text: string) => {
  const fullMathNameResults = new Set<LX.Music.MusicInfo>()
  const fullMathSingerResults = new Set<LX.Music.MusicInfo>()
  const fullMathAlbumResults = new Set<LX.Music.MusicInfo>()
  const textLower = text.toLowerCase()
  for (const mInfo of list) {
    if (mInfo.name?.toLowerCase().includes(textLower)) {
      fullMathNameResults.add(mInfo)
    } else if (mInfo.singer?.toLowerCase().includes(textLower)) {
      fullMathSingerResults.add(mInfo)
    } else if (mInfo.meta.albumName?.toLowerCase().includes(textLower)) {
      fullMathAlbumResults.add(mInfo)
    }
  }
  let result: LX.Music.MusicInfo[] = []
  let rxp = new RegExp(text.split('').map(s => s.replace(/[.*+?^${}()|[\]\\]/, '\\$&')).join('.*') + '.*', 'i')
  for (const mInfo of list) {
    if (fullMathNameResults.has(mInfo) || fullMathSingerResults.has(mInfo) || fullMathAlbumResults.has(mInfo)) continue

    const str = `${mInfo.name}${mInfo.singer}${mInfo.meta.albumName ? mInfo.meta.albumName : ''}`
    if (rxp.test(str)) result.push(mInfo)
  }

  const sortedList: Array<{ num: number, data: LX.Music.MusicInfo }> = []

  for (const mInfo of result) {
    sortInsert(sortedList, {
      num: similar(text, `${mInfo.name}${mInfo.singer}${mInfo.meta.albumName ? mInfo.meta.albumName : ''}`),
      data: mInfo,
    })
  }
  return [
    ...fullMathNameResults.values(),
    ...fullMathSingerResults.values(),
    ...fullMathAlbumResults.values(),
    ...sortedList.map(item => item.data).reverse(),
  ]
}

export const handleShowMusicSourceDetail = async(minfo: SelectInfo['musicInfo']) => {
  const sdk = musicSdk[minfo.source as LX.OnlineSource]
  const url = typeof sdk?.getMusicDetailPageUrl === 'function' ? sdk.getMusicDetailPageUrl(toOldMusicInfo(minfo)) as string | undefined : undefined
  if (!url) return
  void openUrl(url)
}

export const clearMusicUrl = async(musicInfo: SelectInfo['musicInfo']) => {
  try {
    await clearMusicUrlByMusic(musicInfo)
  } catch (error) {
    toast(global.i18n.t('list_remove_cache_fail_tip', { msg: (error as Error).message }))
    return
  }
  toast(global.i18n.t('list_remove_cache_success_tip'))
}


export const handleDislikeMusic = async(musicInfo: SelectInfo['musicInfo']) => {
  const confirm = await confirmDialog({
    title: global.i18n.t('dialog_title_dislike_music'),
    message: musicInfo.singer ? global.i18n.t('lists_dislike_music_singer_tip', { name: musicInfo.name, singer: musicInfo.singer }) : global.i18n.t('lists_dislike_music_tip', { name: musicInfo.name }),
    cancelButtonText: global.i18n.t('cancel_button_text_2'),
    confirmButtonText: global.i18n.t('confirm_button_text'),
    bgClose: false,
  })
  if (!confirm) return
  await addDislikeInfo([{ name: musicInfo.name, singer: musicInfo.singer }])
  toast(global.i18n.t('lists_dislike_music_add_tip'))
  if (hasDislike(playerState.playMusicInfo.musicInfo)) {
    void playNext(true)
  }
}

export const handleToggleSource = async(listId: string, musicInfo: LX.Music.MusicInfo, toggleMusicInfo: LX.Music.MusicInfoOnline) => {
  const oldId = musicInfo.id
  try {
    let list = getListMusicSync(listId)
    let oldIdx = list.findIndex(m => m.id == oldId)
    if (oldIdx < 0) {
      await addListMusics(listId, [toggleMusicInfo], settingState.setting['list.addMusicLocationType'])
      return true
    }
    const id = toggleMusicInfo.id
    let index = list.findIndex(m => m.id == id)
    const removeIds = [oldId]
    if (index > -1) {
      if (!await confirmDialog({
        title: global.i18n.t('dialog_title_duplicate_song'),
        message: global.i18n.t('music_toggle__duplicate_tip'),
        cancelButtonText: global.i18n.t('dialog_cancel'),
        confirmButtonText: global.i18n.t('dialog_confirm'),
      })) return false
      removeIds.push(id)
    }
    // 确认弹窗/异步操作期间列表可能被同步、导入或其他操作改动，重新按 id 定位，不能沿用旧下标。
    list = getListMusicSync(listId)
    oldIdx = list.findIndex(m => m.id == oldId)
    if (oldIdx < 0) {
      await addListMusics(listId, [toggleMusicInfo], settingState.setting['list.addMusicLocationType'])
      return true
    }
    index = list.findIndex(m => m.id == id)
    await removeListMusics(listId, removeIds)
    await addListMusics(listId, [toggleMusicInfo], 'bottom')
    let targetPosition = oldIdx
    if (index != -1 && index < oldIdx) targetPosition--
    await updateListMusicPosition(listId, Math.max(0, targetPosition), [id])
    if (playerState.playMusicInfo.listId == listId && playerState.playMusicInfo.musicInfo?.id == oldId) {
      void playListById(listId, toggleMusicInfo.id)
    }
    return true
  } catch (err) {
    console.error('toggle source failed', err)
    toast(global.i18n.t('toggle_source_failed'))
    // 失败时保持弹窗打开，让用户可以重试/取消，而不是误以为换源成功。
    return false
  }
}
