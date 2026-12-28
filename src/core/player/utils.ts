import { clearPlayedList } from './playedList'
import { SPLIT_CHAR } from '@/config/constant'
import { state } from '@/store/dislikeList'

/**
 * 判断歌曲是否命中“不喜欢”规则（与 filterMusicList 使用同一套归一化逻辑）
 */
export const hasDislikeMusic = (info: LX.Music.MusicInfo | LX.Download.ListItem | null | undefined, dislikeInfo: Omit<LX.Dislike.DislikeInfo, 'rules'>): boolean => {
  if (!info || 'progress' in info) return false
  const name = info.name?.replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim() ?? ''
  const singer = info.singer?.replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim() ?? ''

  return dislikeInfo.musicNames.has(name) || dislikeInfo.singerNames.has(singer) ||
    dislikeInfo.names.has(`${name}${SPLIT_CHAR.DISLIKE_NAME}${singer}`)
}

/**
 * 过滤列表中已播放的歌曲
 */
export const filterMusicList = ({ playedList, listId, list, playerMusicInfo, dislikeInfo, isNext }: {
  /**
   * 已播放列表
   */
  playedList: LX.Player.PlayMusicInfo[] | readonly LX.Player.PlayMusicInfo[]
  /**
   * 列表id
   */
  listId: string
  /**
   * 播放列表
   */
  list: Array<LX.Music.MusicInfo | LX.Download.ListItem>
  /**
   * 播放器内当前歌曲（`playInfo.playerPlayIndex`指向的歌曲）
   */
  playerMusicInfo?: LX.Music.MusicInfo | LX.Download.ListItem

  /**
   * 不喜欢的歌曲名字列表
   */
  dislikeInfo: Omit<LX.Dislike.DislikeInfo, 'rules'>

  isNext: boolean
}) => {
  let playerIndex = -1

  let canPlayList: Array<LX.Music.MusicInfo | LX.Download.ListItem> = []
  const filteredPlayedList = playedList.filter(pmInfo => pmInfo.listId == listId && !pmInfo.isTempPlay).map(({ musicInfo }) => musicInfo)
  const hasDislike = (info: LX.Music.MusicInfo) => hasDislikeMusic(info, dislikeInfo)

  let isDislike = false
  const filteredList: Array<LX.Music.MusicInfo | LX.Download.ListItem> = list.filter(s => {
    if ('progress' in s) {
      if (!s.isComplate) return false
    } else if (hasDislike(s)) {
      if (s.id != playerMusicInfo?.id) return false
      isDislike = true
    }

    canPlayList.push(s)

    let index = filteredPlayedList.findIndex(m => m.id == s.id)
    if (index > -1) {
      filteredPlayedList.splice(index, 1)
      return false
    }
    return true
  })
  if (playerMusicInfo) {
    if (isDislike) {
      if (filteredList.length <= 1) {
        filteredList.splice(0, 1)
        if (canPlayList.length > 1) {
          let currentMusicIndex = canPlayList.findIndex(m => m.id == playerMusicInfo.id)
          if (isNext) {
            playerIndex = currentMusicIndex - 1
            if (playerIndex < 0 && canPlayList.length > 1) playerIndex = canPlayList.length - 2
          } else {
            playerIndex = currentMusicIndex
            if (canPlayList.length <= 1) playerIndex = -1
          }
          canPlayList.splice(currentMusicIndex, 1)
        } else canPlayList.splice(0, 1)
      } else {
        const currentMusicIndex = filteredList.findIndex(m => m.id == playerMusicInfo.id)
        if (currentMusicIndex < 0) {
          // 当前歌曲已被过滤掉（例如随机播放时它已经在已播放历史里），
          // 此时不能再用 -1 下标去 splice，否则会误删候选列表末尾的有效歌曲。
          const currentListIndex = list.findIndex(m => m.id == playerMusicInfo.id)
          const nextIndex = filteredList.findIndex(m => list.indexOf(m) > currentListIndex)
          const insertIndex = nextIndex < 0 ? filteredList.length : nextIndex
          if (isNext) {
            playerIndex = insertIndex - 1
            if (playerIndex < 0) playerIndex = filteredList.length - 1
          } else {
            playerIndex = insertIndex >= filteredList.length ? 0 : insertIndex
          }
        } else {
          if (isNext) {
            playerIndex = currentMusicIndex - 1
            if (playerIndex < 0 && filteredList.length > 1) playerIndex = filteredList.length - 2
          } else {
            playerIndex = currentMusicIndex
            if (filteredList.length <= 1) playerIndex = -1
          }
          filteredList.splice(currentMusicIndex, 1)
        }
      }
    } else {
      playerIndex = (filteredList.length ? filteredList : canPlayList).findIndex(m => m.id == playerMusicInfo.id)
    }
  }
  return {
    filteredList,
    canPlayList,
    playerIndex,
  }
}

/**
 * 过滤列表中已播放的歌曲
 */
export const filterList = async({ playedList, listId, list, playerMusicInfo, isNext, clearPlayed = true }: {
  playedList: LX.Player.PlayMusicInfo[] | readonly LX.Player.PlayMusicInfo[]
  listId: string
  list: Array<LX.Music.MusicInfo | LX.Download.ListItem>
  playerMusicInfo?: LX.Music.MusicInfo | LX.Download.ListItem
  isNext: boolean
  /** 过滤结果为空时是否回收已播放历史（预加载等只读查询不应产生副作用） */
  clearPlayed?: boolean
}) => {
  let { filteredList, canPlayList, playerIndex } = filterMusicList({
    listId,
    list,
    playedList,
    playerMusicInfo,
    dislikeInfo: { names: state.dislikeInfo.names, musicNames: state.dislikeInfo.musicNames, singerNames: state.dislikeInfo.singerNames },
    isNext,
  })

  if (clearPlayed && !filteredList.length && playedList.length) {
    clearPlayedList()
    return { filteredList: canPlayList, playerIndex }
  }
  return { filteredList, playerIndex }
}
