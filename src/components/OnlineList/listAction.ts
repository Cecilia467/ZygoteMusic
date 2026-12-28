import { LIST_IDS } from '@/config/constant'
import { addListMusics, isTrialListPlaylistClone, overwriteListMusics, setTrialListIsPlaylistClone } from '@/core/list'
import { playList, playNext } from '@/core/player/player'
import { addTempPlayList } from '@/core/player/tempPlayList'
import settingState from '@/store/setting/state'
import { getListMusicSync } from '@/utils/listManage'
import { confirmDialog, openUrl, shareMusic, toast } from '@/utils/tools'
import { addDislikeInfo, hasDislike } from '@/core/dislikeList'
import playerState from '@/store/player/state'
import musicSdk from '@/utils/musicSdk'
import { toOldMusicInfo } from '@/utils'
import { clearMusicUrlByMusic } from '@/utils/data'

interface HandlePlayOptions {
  /** 是否先清空试听列表，只保留本次播放的歌曲 */
  resetTrialList?: boolean
}

export const handlePlay = (musicInfo: LX.Music.MusicInfoOnline, options?: HandlePlayOptions) => {
  const shouldResetTrialList = options?.resetTrialList === true || isTrialListPlaylistClone()
  if (shouldResetTrialList) {
    // 榜单/歌单的播放，或之前播放的是整张歌单/榜单（试听列表为克隆内容）时，
    // 把试听列表重置为本次播放的这一首歌
    void overwriteListMusics(LIST_IDS.DEFAULT, [musicInfo]).then(() => {
      setTrialListIsPlaylistClone(false)
      const index = getListMusicSync(LIST_IDS.DEFAULT).findIndex(m => m.id == musicInfo.id)
      void playList(LIST_IDS.DEFAULT, index < 0 ? 0 : index)
    })
    return
  }
  void addListMusics(LIST_IDS.DEFAULT, [musicInfo], settingState.setting['list.addMusicLocationType']).then(() => {
    const index = getListMusicSync(LIST_IDS.DEFAULT).findIndex(m => m.id == musicInfo.id)
    if (index < 0) return
    void playList(LIST_IDS.DEFAULT, index)
  })
}
export const handlePlayLater = (musicInfo: LX.Music.MusicInfoOnline, selectedList: LX.Music.MusicInfoOnline[], onCancelSelect: () => void) => {
  if (selectedList.length) {
    addTempPlayList(selectedList.map(s => ({ listId: '', musicInfo: s })))
    onCancelSelect()
  } else {
    addTempPlayList([{ listId: '', musicInfo }])
  }
}


export const handleShare = (musicInfo: LX.Music.MusicInfoOnline) => {
  shareMusic(settingState.setting['common.shareType'], settingState.setting['download.fileName'], musicInfo)
}

export const handleShowMusicSourceDetail = (minfo: LX.Music.MusicInfoOnline) => {
  const sdk = musicSdk[minfo.source as LX.OnlineSource]
  const url = typeof sdk?.getMusicDetailPageUrl === 'function' ? sdk.getMusicDetailPageUrl(toOldMusicInfo(minfo)) as string | undefined : undefined
  if (!url) return
  void openUrl(url)
}

export const clearMusicUrl = async(musicInfo: LX.Music.MusicInfoOnline) => {
  try {
    await clearMusicUrlByMusic(musicInfo)
  } catch (error) {
    toast(global.i18n.t('list_remove_cache_fail_tip', { msg: (error as Error).message }))
    return
  }
  toast(global.i18n.t('list_remove_cache_success_tip'))
}

export const handleDislikeMusic = async(musicInfo: LX.Music.MusicInfoOnline) => {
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
