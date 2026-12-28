import playerActions from '@/store/player/action'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import { addPlayedList } from './playedList'

import { getListMusicSync } from '@/utils/listManage'
import { setProgress } from '@/core/player/progress'
import { LIST_IDS } from '@/config/constant'
import downloadState from '@/store/download/state'


export const setMusicInfo = (musicInfo: Partial<LX.Player.MusicInfo>) => {
  playerActions.setMusicInfo(musicInfo)
}

export const setLoadErrorPicUrl = (url: string) => {
  playerActions.setLoadErrorPicUrl(url)
}

export const setLastLyric = (lrc?: string) => {
  playerActions.setLastLyric(lrc)
}

export const setPlayListId = (listId: string | null) => {
  playerActions.setPlayListId(listId)
}


/**
 * 更新播放位置
 * @returns 播放位置
 */
export const updatePlayIndex = (removedQueueIndex = -1) => {
  const { listId, musicInfo, isTempPlay } = playerState.playMusicInfo
  const indexInfo = getPlayIndex(listId, musicInfo, isTempPlay)
  // A temporary song resolves its anchor by id inside getPlayIndex; only an empty selection
  // still needs the removed-entry adjustment.
  if (!musicInfo && removedQueueIndex >= 0 && removedQueueIndex <= playerState.playInfo.playerPlayIndex) {
    indexInfo.playerPlayIndex = Math.max(-1, playerState.playInfo.playerPlayIndex - 1)
  }
  playerActions.updatePlayIndex(indexInfo.playIndex, indexInfo.playerPlayIndex)
  return indexInfo
}

// 临时播放（稍后播放）时记录锚点歌曲 id：锚点歌单在播放期间增删歌曲后仍能重新定位
let tempPlayAnchorId: string | null = null


export const getPlayIndex = (listId: string | null, musicInfo: LX.Download.ListItem | LX.Music.MusicInfo | null, isTempPlay: boolean): {
  playIndex: number
  playerPlayIndex: number
} => {
  const { playInfo } = playerState
  const playerList = getList(playInfo.playerListId)

  let playIndex = -1
  let playerPlayIndex = -1
  if (playerList.length) {
    playerPlayIndex = Math.min(playInfo.playerPlayIndex, playerList.length - 1)
  }
  if (isTempPlay) {
    if (tempPlayAnchorId != null) {
      const anchorIndex = playerList.findIndex(m => m.id == tempPlayAnchorId)
      if (anchorIndex > -1) playerPlayIndex = anchorIndex
      else {
        // 锚点歌曲已从歌单删除：把它视为在被删位置消失，下一首应从它原来的后继开始
        tempPlayAnchorId = null
        playerPlayIndex = Math.max(-1, Math.min(playInfo.playerPlayIndex, playerList.length) - 1)
      }
    }
  }

  const list = getList(listId)
  if (list.length && musicInfo) {
    const currentId = musicInfo.id
    playIndex = list.findIndex(m => m.id == currentId)
    if (!isTempPlay) {
      if (playIndex < 0) {
        playerPlayIndex = playerPlayIndex < 1 ? (list.length - 1) : (playerPlayIndex - 1)
      } else {
        playerPlayIndex = playIndex
      }
    }
  }

  return {
    playIndex,
    playerPlayIndex,
  }
}

export const resetPlayerMusicInfo = () => {
  setMusicInfo({
    id: null,
    pic: null,
    lrc: null,
    tlrc: null,
    rlrc: null,
    rawlrc: null,
    name: '',
    singer: '',
    album: '',
  })
}

const setPlayerMusicInfo = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem | null) => {
  if (musicInfo) {
    setMusicInfo('progress' in musicInfo ? {
      id: musicInfo.id,
      pic: musicInfo.metadata.musicInfo.meta.picUrl ?? null,
      name: musicInfo.metadata.musicInfo.name,
      singer: musicInfo.metadata.musicInfo.singer,
      album: musicInfo.metadata.musicInfo.meta.albumName ?? '',
      lrc: null,
      tlrc: null,
      rlrc: null,
      rawlrc: null,
    } : {
      id: musicInfo.id,
      pic: musicInfo.meta.picUrl ?? null,
      name: musicInfo.name,
      singer: musicInfo.singer,
      album: musicInfo.meta.albumName ?? '',
      lrc: null,
      tlrc: null,
      rlrc: null,
      rawlrc: null,
    })
  } else resetPlayerMusicInfo()
}

/**
 * 设置当前播放歌曲的信息
 * @param listId 歌曲所属的列表id
 * @param musicInfo 歌曲信息
 * @param isTempPlay 是否临时播放
 */
export const setPlayMusicInfo = (listId: string | null, musicInfo: LX.Download.ListItem | LX.Music.MusicInfo | null, isTempPlay = false, keepQueuePosition = false) => {
  if (isTempPlay && musicInfo) {
    if (tempPlayAnchorId == null) {
      // 临时歌曲开始播放时，当前 playerPlayIndex 指向被它打断的锚点歌曲
      const anchorList = getList(playerState.playInfo.playerListId)
      const anchor = anchorList[playerState.playInfo.playerPlayIndex]
      if (anchor) tempPlayAnchorId = anchor.id
    }
  } else {
    tempPlayAnchorId = null
  }
  playerActions.setPlayMusicInfo(listId, musicInfo, isTempPlay)
  // 之前歌曲加载失败的封面地址只应对当时那首歌生效，切歌后允许重新尝试
  playerActions.setLoadErrorPicUrl('')
  if (musicInfo && listId && !isTempPlay && settingState.setting['player.togglePlayMethod'] == 'random') {
    addPlayedList({ listId, musicInfo, isTempPlay })
  }
  setPlayerMusicInfo(musicInfo)

  setProgress(0, 0)

  if (musicInfo == null) {
    playerActions.updatePlayIndex(-1, keepQueuePosition ? playerState.playInfo.playerPlayIndex : -1)
    if (!keepQueuePosition) setPlayListId(null)
  } else {
    const { playIndex, playerPlayIndex } = getPlayIndex(listId, musicInfo, isTempPlay)

    playerActions.updatePlayIndex(playIndex, playerPlayIndex)
    global.app_event.musicToggled()
  }
}

export const getList = (listId: string | null): LX.Music.MusicInfo[] | LX.Download.ListItem[] => {
  return listId == LIST_IDS.DOWNLOAD ? downloadState.downloadList : getListMusicSync(listId)
}
