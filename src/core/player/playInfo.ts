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

// 最近一次成功解析时的队列顺序快照：当前歌与其它歌一起被删除时，用它按原顺序找回当前歌的前驱
let lastQueueSnapshot: { listId: string | null, ids: string[], index: number } | null = null

const findRemovedAnchorIndex = (list: Array<{ id: string }>, listId: string | null, oldIndex: number): number => {
  const snapshot = lastQueueSnapshot
  if (snapshot && snapshot.listId === listId && snapshot.index >= 0) {
    for (let i = Math.min(snapshot.index - 1, snapshot.ids.length - 1); i >= 0; i--) {
      const index = list.findIndex(m => m.id == snapshot.ids[i])
      if (index > -1) return index
    }
    return -1
  }
  return Math.max(-1, Math.min(oldIndex, list.length) - 1)
}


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
      if (anchorIndex > -1) {
        playerPlayIndex = anchorIndex
        lastQueueSnapshot = { listId: playInfo.playerListId, ids: playerList.map(m => m.id), index: anchorIndex }
      } else {
        // 锚点歌曲已从歌单删除：把它视为在被删位置消失，下一首应从它原来的后继开始
        tempPlayAnchorId = null
        playerState.tempPlayAnchorTime = 0
        playerPlayIndex = findRemovedAnchorIndex(playerList, playInfo.playerListId, playInfo.playerPlayIndex)
      }
    }
  }

  const list = getList(listId)
  if (list.length && musicInfo) {
    const currentId = musicInfo.id
    playIndex = list.findIndex(m => m.id == currentId)
    if (!isTempPlay) {
      if (playIndex < 0) {
        // 当前歌被删除（可能同时删除了它前面的歌）：按删除前的队列顺序找仍存在的前驱，
        // 下一首从该前驱的后一位开始，避免直接跳过原后继。
        playerPlayIndex = findRemovedAnchorIndex(playerList, playInfo.playerListId, playInfo.playerPlayIndex)
      } else {
        playerPlayIndex = playIndex
        const queueIndex = playerList.findIndex(m => m.id == currentId)
        if (queueIndex > -1) lastQueueSnapshot = { listId: playInfo.playerListId, ids: playerList.map(m => m.id), index: queueIndex }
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
  lastQueueSnapshot = null
  if (isTempPlay && musicInfo) {
    if (tempPlayAnchorId == null) {
      // 临时歌曲开始播放时，当前 playerPlayIndex 指向被它打断的锚点歌曲
      const anchorList = getList(playerState.playInfo.playerListId)
      const anchor = anchorList[playerState.playInfo.playerPlayIndex]
      if (anchor) {
        tempPlayAnchorId = anchor.id
        // 只有从普通歌曲切到临时播放时，当前进度才是锚点歌曲的进度
        playerState.tempPlayAnchorTime = playerState.playMusicInfo.isTempPlay ? 0 : playerState.progress.nowPlayTime
      } else {
        playerState.tempPlayAnchorTime = 0
      }
    }
  } else {
    tempPlayAnchorId = null
    playerState.tempPlayAnchorTime = 0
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
