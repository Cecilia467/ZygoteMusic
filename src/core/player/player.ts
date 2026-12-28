import { isInitialized, initial as playerInitial, isEmpty, setPause, setPlay, setResource, setStop, initTrackInfo } from '@/plugins/player'
import {
  setStatusText,
} from '@/core/player/playStatus'
import playerState from '@/store/player/state'
import { setProgress } from '@/core/player/progress'
import settingState from '@/store/setting/state'
import {
  getList,
  setPlayMusicInfo,
  setMusicInfo,
  setPlayListId,
  updatePlayIndex,
} from '@/core/player/playInfo'
import {
  clearPlayedList,
  removePlayedList,
} from '@/core/player/playedList'
import {
  clearTempPlayeList,
  removeTempPlayList,
} from '@/core/player/tempPlayList'
import { getMusicUrl, getPicPath, getLyricInfo } from '@/core/music'
import { requestMsg } from '@/utils/message'
import { getRandom } from '@/utils/common'
import { filterList, filterMusicList, hasDislikeMusic } from './utils'
import BackgroundTimer from 'react-native-background-timer'
import { checkIgnoringBatteryOptimization, checkNotificationPermission, debounceBackgroundTimer } from '@/utils/tools'
import { LIST_IDS } from '@/config/constant'
import { addListMusics, removeListMusics } from '@/core/list'
import { addDislikeInfo } from '@/core/dislikeList'
import { state as dislikeState } from '@/store/dislikeList'
import { setPlayedStop } from './playedStop'

const createDelayNextTimeout = (delay: number) => {
  let timeout: number | null
  const clearDelayNextTimeout = () => {
    if (timeout) {
      BackgroundTimer.clearTimeout(timeout)
      timeout = null
    }
  }

  const addDelayNextTimeout = () => {
    clearDelayNextTimeout()
    timeout = BackgroundTimer.setTimeout(() => {
      timeout = null
      if (global.lx.isPlayedStop) return
      void playNext(true).catch((err) => { console.warn('delay next play failed', err) })
    }, delay)
  }

  return {
    clearDelayNextTimeout,
    addDelayNextTimeout,
  }
}
const { addDelayNextTimeout, clearDelayNextTimeout } = createDelayNextTimeout(5000)
const { addDelayNextTimeout: addLoadTimeout, clearDelayNextTimeout: clearLoadTimeout } = createDelayNextTimeout(100000)

const createGettingUrlId = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem) => {
  const tInfo = 'progress' in musicInfo ? musicInfo.metadata.musicInfo.meta.toggleMusicInfo : musicInfo.meta.toggleMusicInfo
  return `${musicInfo.id}_${tInfo?.id ?? ''}`
}
/**
 * 检查音乐信息是否已更改
 */
const diffCurrentMusicInfo = (curMusicInfo: LX.Music.MusicInfo | LX.Download.ListItem): boolean => {
  return createGettingUrlId(curMusicInfo) != global.lx.gettingUrlId || curMusicInfo.id != playerState.playMusicInfo.musicInfo?.id || playerState.isPlay
}

let cancelDelayRetry: (() => void) | null = null
const delayRetry = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, isRefresh: boolean, isCurrent: () => boolean): Promise<string | null> => {
  return new Promise<string | null>((resolve, reject) => {
    const time = getRandom(2, 6)
    setStatusText(global.i18n.t('player__getting_url_delay_retry', { time }))
    let timeoutId: number | null = null
    const clearCancel = () => {
      if (cancelDelayRetry === cancel) cancelDelayRetry = null
    }
    const cancel = () => {
      if (timeoutId != null) BackgroundTimer.clearTimeout(timeoutId)
      clearCancel()
      resolve(null)
    }
    timeoutId = BackgroundTimer.setTimeout(() => {
      clearCancel()
      // 等待期间请求已过期（切歌/新的获取请求），直接结算，避免旧请求继续写状态
      if (!isCurrent()) {
        resolve(null)
        return
      }
      getMusicPlayUrl(musicInfo, isRefresh, true, isCurrent).then((result) => {
        clearCancel()
        resolve(result)
      }).catch(async(err: any) => {
        clearCancel()
        reject(err)
      })
    }, time * 1000)
    cancelDelayRetry = cancel
  })
}
const getMusicPlayUrl = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, isRefresh = false, isRetryed = false, isCurrent: () => boolean = () => true): Promise<string | null> => {
  setStatusText(global.i18n.t('player__getting_url'))
  addLoadTimeout()

  let toggleMusicInfo = ('progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo).meta.toggleMusicInfo

  return (toggleMusicInfo ? getMusicUrl({
    musicInfo: toggleMusicInfo,
    isRefresh,
    allowToggleSource: false,
  }) : Promise.reject(new Error('not found'))).catch(async() => {
    return getMusicUrl({
      musicInfo,
      isRefresh,
      onToggleSource() {
        if (!isCurrent()) return
        setStatusText(global.i18n.t('toggle_source_try'))
      },
    })
  }).then(url => {
    if (global.lx.isPlayedStop || !isCurrent()) return null

    return url
  }).catch(async err => {
    if (global.lx.isPlayedStop ||
      !isCurrent() ||
      err.message == requestMsg.cancelRequest) return null

    // 繁忙重试只做一次，避免无限重试导致状态永远停留在“服务器繁忙，N 秒后重试”
    if (err.message == requestMsg.tooManyRequests && !isRetryed) return delayRetry(musicInfo, isRefresh, isCurrent)

    if (!isRetryed) return getMusicPlayUrl(musicInfo, isRefresh, true, isCurrent)

    throw err
  })
}

// 播放链接获取请求序号：只允许最新一次请求写全局状态/装载资源，隔离过期请求
let gettingUrlSeq = 0
// 仅由 setMusicUrl 递增：用于判断一次装载是否仍是“最新一次装载请求”（暂停/停止不会递增）
let loadSeqCounter = 0
// 用户暂停/停止代次：装载完成时若代次变化，说明用户已暂停，不得自动起播
let pauseSeq = 0

const cancelGettingUrl = () => {
  if (cancelDelayRetry) cancelDelayRetry()
  ++gettingUrlSeq
  global.lx.gettingUrlId = ''
  clearLoadTimeout()
}

/**
 * 获取并装载当前歌曲的播放链接。
 * 返回的 Promise 在本次获取+装载流程结算后 resolve（内部已处理错误，不会 reject）。
 */
export const setMusicUrl = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, isRefresh?: boolean): Promise<void> => {
  if (!diffCurrentMusicInfo(musicInfo)) return
  if (cancelDelayRetry) cancelDelayRetry()
  const seq = ++gettingUrlSeq
  const loadId = ++loadSeqCounter
  const pauseSeqAtStart = pauseSeq
  // 当前任务判定：序号最新 + 未进入停止流程 + 仍是当前播放歌曲
  const isCurrent = () => seq === gettingUrlSeq &&
    !global.lx.isPlayedStop &&
    musicInfo.id === playerState.playMusicInfo.musicInfo?.id
  // 请求被中止（停止/切歌/退出等待）时，只有仍由本次请求持有的标记才能释放，避免误清后续请求的标记
  const releaseGettingUrl = () => {
    if (seq === gettingUrlSeq && global.lx.gettingUrlId === createGettingUrlId(musicInfo)) global.lx.gettingUrlId = ''
  }
  global.lx.gettingUrlId = createGettingUrlId(musicInfo)
  try {
    const url = await getMusicPlayUrl(musicInfo, isRefresh, false, isCurrent)
    if (!isCurrent()) {
      releaseGettingUrl()
      if (seq === gettingUrlSeq) clearLoadTimeout()
      return
    }
    // 返回 null 表示请求被取消/停止，并非解析失败，静默结束；空串才是解析失败
    if (url == null) {
      releaseGettingUrl()
      if (seq === gettingUrlSeq) clearLoadTimeout()
      return
    }
    // 解析成功后立刻释放全局标记：装载/起播阶段的 PlaybackState 事件必须能进入，
    // 否则 play 事件会被 service.ts 的 gettingUrlId 闸门吞掉，界面永远停在 loading
    releaseGettingUrl()
    if (!url) throw new Error(global.i18n.t('toggle_source_failed'))

    setStatusText(global.i18n.t('player__loading'))
    // 等待资源真正装载进播放器，装载失败交给 catch 处理，避免 Promise 丢失导致状态卡死
    await setResource(musicInfo, url, playerState.progress.nowPlayTime)
    if (!isCurrent()) {
      if (seq === gettingUrlSeq) clearLoadTimeout()
      // 用户在这次装载期间暂停/停止过：播放器可能刚被 setResource 起播，立即停住
      if (pauseSeq !== pauseSeqAtStart && loadId === loadSeqCounter) {
        try {
          await setPause()
        } catch (err) {
          console.warn('pause after stale load failed', err)
        }
      }
      return
    }
    clearLoadTimeout()
    // 本次装载已成功（可能是失败后的手动重试）：取消先前失败排下的自动切歌，避免恢复播放后又被切走
    clearDelayNextTimeout()
  } catch (err: any) {
    if (!isCurrent()) {
      releaseGettingUrl()
      if (seq === gettingUrlSeq) clearLoadTimeout()
      return
    }
    console.log(err)
    setStatusText(err.message as string)
    global.app_event.error()
    addDelayNextTimeout()
    // 失败时也要释放全局标记，避免 PlaybackState 事件被永久拦截
    releaseGettingUrl()
    clearLoadTimeout()
  }
}

const loadLyrics = (selection: typeof playerState.playMusicInfo) => {
  const { musicInfo } = selection
  if (!musicInfo || selection !== playerState.playMusicInfo) return
  void getLyricInfo({ musicInfo }).then((lyricInfo) => {
    if (selection !== playerState.playMusicInfo) return
    setMusicInfo({
      lrc: lyricInfo.lyric,
      tlrc: lyricInfo.tlyric,
      rlrc: lyricInfo.rlyric,
      rawlrc: lyricInfo.rawlrcInfo.lyric,
    })
    // A failed lyric lookup sets the status line to "歌词获取失败". A later
    // successful load (for example after falling back to another source) must
    // clear that stale error instead of leaving it above the new lyrics.
    if (playerState.statusText === global.i18n.t('lyric__load_error')) setStatusText('')
    global.app_event.lyricUpdated()
  }).catch((err) => {
    console.log(err)
    if (selection !== playerState.playMusicInfo) return
    setStatusText(global.i18n.t('lyric__load_error'))
  })
}

/**
 * 重新拉取/转换当前歌曲歌词（如切换简繁转换设置后立即生效）。
 */
export const reloadLyrics = () => {
  const selection = playerState.playMusicInfo
  if (!selection.musicInfo) return
  loadLyrics(selection)
}

const loadArtwork = (selection: typeof playerState.playMusicInfo) => {
  const { musicInfo, listId } = selection
  if (!musicInfo) return
  void getPicPath({ musicInfo, listId }).then(url => {
    if (selection !== playerState.playMusicInfo || !url || playerState.musicInfo.pic === url || playerState.loadErrorPicUrl === url) return
    setMusicInfo({ pic: url })
    global.app_event.picUpdated()
  }).catch(err => {
    // 补图失败不应中断播放，也不要清除已有的可用封面。
    if (selection === playerState.playMusicInfo) console.log('Artwork unavailable', err)
  })
}

// 恢复上次播放的状态
const handleRestorePlay = async(restorePlayInfo: LX.Player.SavedPlayInfo) => {
  const musicInfo = playerState.playMusicInfo.musicInfo
  if (!musicInfo) return

  setProgress(settingState.setting['player.isSavePlayTime'] ? restorePlayInfo.time : 0, restorePlayInfo.maxTime)

  const playMusicInfo = playerState.playMusicInfo

  const initTrack = initTrackInfo(musicInfo, playerState.musicInfo).catch((err) => {
    console.warn('init track info failed', err)
  })

  loadArtwork(playMusicInfo)
  loadLyrics(playMusicInfo)

  await initTrack
}


const debouncePlay = debounceBackgroundTimer((selection: typeof playerState.playMusicInfo) => {
  const { musicInfo } = selection
  if (!musicInfo || selection !== playerState.playMusicInfo) return
  void setMusicUrl(musicInfo)

  loadArtwork(selection)
  loadLyrics(selection)
}, 200)

// 播放请求序号：避免慢初始化/慢 setStop 的旧请求在新请求之后落地，覆盖当前歌曲的装载
let playSeq = 0

// 处理音乐播放
const handlePlay = async() => {
  const seq = ++playSeq
  // 立即让上一次链接获取任务失效：避免 200ms 防抖窗口内旧请求落地，覆盖新歌曲的装载
  if (gettingUrlSeq) {
    ++gettingUrlSeq
    global.lx.gettingUrlId = ''
    clearLoadTimeout()
  }
  if (!isInitialized()) {
    try {
      await checkNotificationPermission()
    } catch (err) {
      console.warn('check notification permission failed', err)
    }
    void checkIgnoringBatteryOptimization().catch((err) => {
      console.warn('check battery optimization failed', err)
    })
    try {
      await playerInitial({
        volume: settingState.setting['player.volume'],
        playRate: settingState.setting['player.playbackRate'],
        cacheSize: settingState.setting['player.cacheSize'] ? parseInt(settingState.setting['player.cacheSize']) : 0,
        isHandleAudioFocus: settingState.setting['player.isHandleAudioFocus'],
        isEnableAudioOffload: settingState.setting['player.isEnableAudioOffload'],
      })
    } catch (err: any) {
      if (seq !== playSeq) return
      // 初始化失败必须给出可见状态并安排切歌，否则后续点播会一直静默等待
      console.error('player init failed', err)
      // 初始化失败时本次恢复流程无法消费存档，必须清掉，否则下一次点播会被旧存档劫持
      global.lx.restorePlayInfo = null
      setStatusText((err?.message as string | undefined) ?? global.i18n.t('player__error'))
      global.app_event.error()
      addDelayNextTimeout()
      return
    }
  }
  if (seq !== playSeq) return
  // 初始化未成功时不能继续对未建立的播放器调用 setStop/setResource 等
  if (!isInitialized()) return

  setPlayedStop(false)
  if (global.lx.restorePlayInfo) {
    const restorePlayInfo = global.lx.restorePlayInfo
    global.lx.restorePlayInfo = null
    await handleRestorePlay(restorePlayInfo)
    return
  }

  const selection = playerState.playMusicInfo
  if (!selection.musicInfo) return

  await setStop()
  if (seq !== playSeq || selection !== playerState.playMusicInfo) return
  global.app_event.pause()

  clearDelayNextTimeout()
  clearLoadTimeout()


  debouncePlay(selection)
}

/**
 * 播放列表内歌曲
 * @param listId 列表id
 * @param id 歌曲id
 */
export const playListById = async(listId: string, id: string) => {
  await playListMusic(listId, getList(listId).find(m => m.id == id))
}

/**
 * 播放列表内歌曲
 * @param listId 列表id
 * @param index 播放的歌曲位置
 */
export const playList = async(listId: string, index: number) => {
  await playListMusic(listId, getList(listId)[index])
}

const playListMusic = async(listId: string, musicInfo?: LX.Player.PlayMusic) => {
  if (!musicInfo) return
  const isShuffle = settingState.setting['player.togglePlayMethod'] == 'random'
  if (playerState.playInfo.playerListId != listId || (isShuffle && settingState.setting['player.isAutoCleanPlayedList'])) {
    clearPlayedList()
  }
  playerState.completedQueueIds = new Set(settingState.setting['player.isAutoCleanPlayedList'] ? global.lx.restorePlayInfo?.completedQueueIds : undefined)
  resetRandomNextMusicInfo()
  clearTempPlayeList()
  setPlayListId(listId)
  setPlayMusicInfo(listId, musicInfo)
  await handlePlay()
}

const handleToggleStop = async() => {
  const selection = playerState.playMusicInfo
  try {
    await stop()
  } catch (err) {
    console.warn('stop failed', err)
  }
  setTimeout(() => {
    // 停止期间可能已经切到新歌曲，此时不能清掉新的选择
    if (playerState.playMusicInfo === selection) setPlayMusicInfo(null, null)
  })
}


const randomNextMusicInfo = {
  info: null as LX.Player.PlayMusicInfo | null,
}
export const resetRandomNextMusicInfo = () => {
  randomNextMusicInfo.info = null
}

// Queue position is always a source-list index, even after an entry is consumed.
const getQueueNeighbor = (direction: 1 | -1, isAutoToggle: boolean): LX.Player.PlayMusicInfo | null => {
  const { playInfo, playMusicInfo, playedList, completedQueueIds } = playerState
  const listId = playInfo.playerListId
  if (!listId) return null

  const source = getList(listId)
  const anchor = playInfo.playerPlayIndex
  const anchorMusic = source[anchor]
  const mode = settingState.setting['player.togglePlayMethod']
  if (isAutoToggle && mode == 'none') return null
  if (isAutoToggle && mode == 'singleLoop' && playMusicInfo.musicInfo && !playMusicInfo.isTempPlay) {
    // 只有当前歌曲仍在队列中且未完成时才重复播放；歌曲被删除/完成时继续走常规下一首扫描
    const current = source.find(track => track.id == playMusicInfo.musicInfo?.id)
    // 当前歌曲已被“不喜欢”时不能再单曲循环，否则用户点不喜欢后会永远重复同一首
    if (current && !completedQueueIds.has(current.id) && !hasDislikeMusic(current, dislikeState.dislikeInfo)) return { listId, musicInfo: current, isTempPlay: false }
  }

  const active = source.filter(track => !completedQueueIds.has(track.id))
  const { canPlayList, filteredList } = filterMusicList({
    listId,
    list: active,
    playedList: mode == 'random' ? playedList : [],
    dislikeInfo: dislikeState.dislikeInfo,
    isNext: direction == 1,
  })
  const info = (musicInfo: LX.Player.PlayMusic | undefined) => musicInfo ? { musicInfo, listId, isTempPlay: false } : null

  if (mode == 'random') {
    const historyIndex = playedList.findIndex(entry => entry.listId == listId && entry.musicInfo.id == anchorMusic?.id)
    // 当前歌曲不在播放历史里时没有可用的邻接位置，不能从 historyIndex+1=0 开始把最旧的已播歌曲当成下一首
    if (historyIndex > -1) {
      for (let index = historyIndex + direction; index >= 0 && index < playedList.length; index += direction) {
        const entry = playedList[index]
        const track = canPlayList.find(track => track.id == entry.musicInfo.id)
        if (entry.listId == listId && track) return info(track)
      }
    }
    const cached = randomNextMusicInfo.info
    if (direction == 1 && cached?.listId == listId && canPlayList.some(track => track.id == cached.musicInfo.id)) return cached
    const candidates = filteredList.length ? filteredList : canPlayList
    if (!candidates.length) return null
    const result = info(candidates[getRandom(0, candidates.length)])
    if (direction == 1) randomNextMusicInfo.info = result
    return result
  }

  const eligibleIds = new Set(canPlayList.map(track => track.id))
  let index = anchor + direction
  if (direction == -1 && playMusicInfo.isTempPlay && anchorMusic && eligibleIds.has(anchorMusic.id)) index = anchor
  if (anchor < 0 && direction == -1) index = source.length - 1
  for (; index >= 0 && index < source.length; index += direction) {
    if (eligibleIds.has(source[index].id)) return info(source[index])
  }
  if (isAutoToggle && mode == 'list') return null
  return info(direction == 1 ? canPlayList[0] : canPlayList[canPlayList.length - 1])
}

/** Advance after the native player reaches the end of a real track. */
export const finishCurrentTrack = async() => {
  if (!settingState.setting['player.isAutoCleanPlayedList']) return playNext(true)
  const { playMusicInfo, playInfo, completedQueueIds } = playerState
  const { musicInfo, listId, isTempPlay } = playMusicInfo
  if (!musicInfo) return
  const mode = settingState.setting['player.togglePlayMethod']
  const isCompletedQueueTrack = !isTempPlay && !!listId && listId == playInfo.playerListId && mode != 'singleLoop'
  if (isCompletedQueueTrack) completedQueueIds.add(musicInfo.id)

  let advance: Promise<void> | undefined
  if (playerState.tempPlayList.length) {
    advance = playNext(true)
  } else {
    const next = getQueueNeighbor(1, true)
    if (next) advance = handlePlayNext(next)
    else {
      resetRandomNextMusicInfo()
      // The native player already paused on its end placeholder. Keep the last
      // track selected so the player bar and the player page remain usable;
      // clearing the selection used to leave both of them blank/unopenable.
    }
  }

  // Select the successor before removing the trial entry so the list watcher won't skip it.
  if (isCompletedQueueTrack && listId == LIST_IDS.DEFAULT) {
    const source = getList(LIST_IDS.DEFAULT)
    const removedIndex = source.findIndex(track => track.id == musicInfo.id)
    if (removedIndex >= 0) {
      const selection = playerState.playMusicInfo
      const removal = removeListMusics(LIST_IDS.DEFAULT, [musicInfo.id]).catch(err => {
        console.warn('remove completed trial track failed', err)
      }).then(() => {
        if (getList(LIST_IDS.DEFAULT).some(track => track.id == musicInfo.id)) return
        // A physically removed entry no longer needs an exclusion. It may be added again later.
        completedQueueIds.delete(musicInfo.id)
        if (playInfo.playerListId == LIST_IDS.DEFAULT) updatePlayIndex(selection === playerState.playMusicInfo ? removedIndex : -1)
      })
      await Promise.all([advance, removal])
      return
    }
  }
  await advance
}

/**
 * 查找已播放历史中与当前歌曲相邻的有效条目，并清理当前播放列表里已删除的失效条目。
 * 先扫描收集要删除的下标，再按降序统一移除，避免边遍历边 splice 后跳过紧随其后的有效历史。
 */
const getPlayedListNeighbor = (direction: 1 | -1, currentListId: string, currentList: Array<{ id: string }>, currentId?: string): LX.Player.PlayMusicInfo | null => {
  const playedList = playerState.playedList
  const currentIndex = currentId == null ? -1 : playedList.findIndex(m => m.musicInfo.id === currentId)
  // 当前歌曲不在历史里时无法确定邻接位置，直接放弃；旧实现会从 index 0 开始误取最旧的已播歌曲
  if (currentIndex < 0) return null
  let index = currentIndex + direction
  const removedIndexes: number[] = []
  let neighbor: LX.Player.PlayMusicInfo | null = null
  while (index > -1 && index < playedList.length) {
    const item = playedList[index]
    if (item.listId == currentListId && !currentList.some(m => m.id === item.musicInfo.id)) {
      removedIndexes.push(index)
      index += direction
      continue
    }
    neighbor = item
    break
  }
  // 从后往前删除，保证前面的下标仍然有效
  removedIndexes.sort((a, b) => b - a).forEach(index => { removePlayedList(index) })
  return neighbor
}

export const getNextPlayMusicInfo = async(options?: { clearPlayed?: boolean }): Promise<LX.Player.PlayMusicInfo | null> => {
  if (playerState.tempPlayList.length) { // 如果稍后播放列表存在歌曲则直接播放改列表的歌曲
    const playMusicInfo = playerState.tempPlayList[0]
    return playMusicInfo
  }

  if (settingState.setting['player.isAutoCleanPlayedList']) return getQueueNeighbor(1, true)
  if (playerState.playMusicInfo.musicInfo == null) return null

  const playMusicInfo = playerState.playMusicInfo
  const playInfo = playerState.playInfo
  const currentListId = playInfo.playerListId
  if (!currentListId) return null
  const currentList = getList(currentListId)

  if (randomNextMusicInfo.info) {
    const cached = randomNextMusicInfo.info
    // 预加载缓存的下一首可能已被删除/加入不喜欢，失效后必须重新计算，不能直接返回
    if (cached.listId == currentListId && currentList.some(m => m.id == cached.musicInfo.id) &&
      !hasDislikeMusic(cached.musicInfo, dislikeState.dislikeInfo)) return cached
    resetRandomNextMusicInfo()
  }

  const playedList = playerState.playedList
  if (playedList.length) { // 移除已播放列表内不存在原列表的歌曲
    let currentId: string | undefined
    if (playMusicInfo.isTempPlay) {
      const musicInfo = currentList[playInfo.playerPlayIndex]
      if (musicInfo) currentId = musicInfo.id
    } else {
      currentId = playMusicInfo.musicInfo!.id
    }
    // 从已播放列表移除播放列表已删除的歌曲
    const nextPlayMusicInfo = getPlayedListNeighbor(1, currentListId, currentList, currentId)
    if (nextPlayMusicInfo) return nextPlayMusicInfo
  }
  let { filteredList, playerIndex } = await filterList({ // 过滤已播放歌曲
    listId: currentListId,
    list: currentList,
    playedList,
    playerMusicInfo: currentList[playInfo.playerPlayIndex],
    isNext: true,
    // 预加载/只读查询不能清空随机播放历史，否则最后 10 秒内按“上一首”会丢失历史
    clearPlayed: options?.clearPlayed !== false,
  })

  if (!filteredList.length) return null
  if (playerIndex == -1 && filteredList.length) playerIndex = 0
  let nextIndex = playerIndex

  let togglePlayMethod = settingState.setting['player.togglePlayMethod']
  switch (togglePlayMethod) {
    case 'listLoop':
      nextIndex = playerIndex === filteredList.length - 1 ? 0 : playerIndex + 1
      break
    case 'random':
      nextIndex = getRandom(0, filteredList.length)
      break
    case 'list':
      nextIndex = playerIndex === filteredList.length - 1 ? -1 : playerIndex + 1
      break
    case 'singleLoop':
      // 与 playNext 一致：当前歌曲仍在候选中才重复，否则前进到下一首
      if (playMusicInfo.isTempPlay || filteredList[playerIndex]?.id !== playMusicInfo.musicInfo?.id) {
        nextIndex = playerIndex === filteredList.length - 1 ? 0 : playerIndex + 1
      }
      break
    default:
      return null
  }
  if (nextIndex < 0) return null

  const nextPlayMusicInfo = {
    musicInfo: filteredList[nextIndex],
    listId: currentListId,
    isTempPlay: false,
  }

  if (togglePlayMethod == 'random') {
    randomNextMusicInfo.info = nextPlayMusicInfo
  }
  return nextPlayMusicInfo
}

const handlePlayNext = async(playMusicInfo: LX.Player.PlayMusicInfo) => {
  resetRandomNextMusicInfo()
  setPlayMusicInfo(playMusicInfo.listId, playMusicInfo.musicInfo, playMusicInfo.isTempPlay)
  try {
    await handlePlay()
  } catch (err) {
    console.warn('handle play next failed', err)
  }
}
/**
 * 下一曲
 * @param isAutoToggle 是否自动切换
 * @returns
 */
export const playNext = async(isAutoToggle = false): Promise<void> => {
  if (playerState.tempPlayList.length) { // 如果稍后播放列表存在歌曲则直接播放改列表的歌曲
    const playMusicInfo = playerState.tempPlayList[0]
    removeTempPlayList(0)
    await handlePlayNext(playMusicInfo)
    return
  }

  if (settingState.setting['player.isAutoCleanPlayedList']) {
    const next = getQueueNeighbor(1, isAutoToggle)
    if (next) await handlePlayNext(next)
    return
  }

  const playMusicInfo = playerState.playMusicInfo
  const playInfo = playerState.playInfo
  if (playMusicInfo.musicInfo == null) return handleToggleStop()

  const currentListId = playInfo.playerListId
  if (!currentListId) {
    // 空播放器直接启动“稍后播放”时没有锚点歌单：队列播完保留当前选择，不要停播并清空播放器
    if (playMusicInfo.isTempPlay) return
    return handleToggleStop()
  }
  const currentList = getList(currentListId)

  const playedList = playerState.playedList

  if (playedList.length) { // 移除已播放列表内不存在原列表的歌曲
    let currentId: string | undefined
    if (playMusicInfo.isTempPlay) {
      const musicInfo = currentList[playInfo.playerPlayIndex]
      if (musicInfo) currentId = musicInfo.id
    } else {
      currentId = playMusicInfo.musicInfo.id
    }
    // 从已播放列表移除播放列表已删除的歌曲
    const nextPlayMusicInfo = getPlayedListNeighbor(1, currentListId, currentList, currentId)
    if (nextPlayMusicInfo) {
      await handlePlayNext(nextPlayMusicInfo)
      return
    }
  }
  if (randomNextMusicInfo.info) {
    const cached = randomNextMusicInfo.info
    // 缓存的下一首可能在预加载后被删除/加入不喜欢；失效时重新计算而不是播放幽灵歌曲
    if (cached.listId == currentListId && currentList.some(m => m.id == cached.musicInfo.id) &&
      !hasDislikeMusic(cached.musicInfo, dislikeState.dislikeInfo)) {
      await handlePlayNext(cached)
      return
    }
    resetRandomNextMusicInfo()
  }
  let { filteredList, playerIndex } = await filterList({ // 过滤已播放歌曲
    listId: currentListId,
    list: currentList,
    playedList,
    playerMusicInfo: currentList[playInfo.playerPlayIndex],
    isNext: true,
  })

  if (!filteredList.length) return handleToggleStop()
  if (playerIndex == -1 && filteredList.length) playerIndex = 0
  let nextIndex = playerIndex

  let togglePlayMethod = settingState.setting['player.togglePlayMethod']
  if (!isAutoToggle) {
    switch (togglePlayMethod) {
      case 'list':
      case 'singleLoop':
      case 'none':
        togglePlayMethod = 'listLoop'
    }
  }
  switch (togglePlayMethod) {
    case 'listLoop':
      nextIndex = playerIndex === filteredList.length - 1 ? 0 : playerIndex + 1
      break
    case 'random':
      nextIndex = getRandom(0, filteredList.length)
      break
    case 'list':
      nextIndex = playerIndex === filteredList.length - 1 ? -1 : playerIndex + 1
      break
    case 'singleLoop':
      // 仅当当前歌曲仍在候选列表里时才重复播放；当前歌曲被删除（或不在候选中）时前进到下一首
      if (playMusicInfo.isTempPlay || filteredList[playerIndex]?.id !== playMusicInfo.musicInfo.id) {
        nextIndex = playerIndex === filteredList.length - 1 ? 0 : playerIndex + 1
      }
      break
    default:
      nextIndex = -1
      return
  }
  if (nextIndex < 0) return

  await handlePlayNext({
    musicInfo: filteredList[nextIndex],
    listId: currentListId,
    isTempPlay: false,
  })
}

/**
 * 上一曲
 */
export const playPrev = async(isAutoToggle = false): Promise<void> => {
  if (settingState.setting['player.isAutoCleanPlayedList']) {
    const previous = getQueueNeighbor(-1, isAutoToggle)
    if (previous) await handlePlayNext(previous)
    return
  }
  const playMusicInfo = playerState.playMusicInfo
  if (playMusicInfo.musicInfo == null) return handleToggleStop()
  const playInfo = playerState.playInfo

  const currentListId = playInfo.playerListId
  if (!currentListId) {
    if (playMusicInfo.isTempPlay) return
    return handleToggleStop()
  }
  const currentList = getList(currentListId)

  const playedList = playerState.playedList
  if (playedList.length) {
    let currentId: string | undefined
    if (playMusicInfo.isTempPlay) {
      const musicInfo = currentList[playInfo.playerPlayIndex]
      if (musicInfo) currentId = musicInfo.id
    } else {
      currentId = playMusicInfo.musicInfo.id
    }
    // 从已播放列表移除播放列表已删除的歌曲
    const prevPlayMusicInfo = getPlayedListNeighbor(-1, currentListId, currentList, currentId)
    if (prevPlayMusicInfo) {
      await handlePlayNext(prevPlayMusicInfo)
      return
    }
  }

  let { filteredList, playerIndex } = await filterList({ // 过滤已播放歌曲
    listId: currentListId,
    list: currentList,
    playedList,
    playerMusicInfo: currentList[playInfo.playerPlayIndex],
    isNext: false,
  })
  if (!filteredList.length) return handleToggleStop()

  if (playerIndex == -1 && filteredList.length) playerIndex = 0
  let nextIndex = playerIndex
  if (!playMusicInfo.isTempPlay) {
    let togglePlayMethod = settingState.setting['player.togglePlayMethod']
    if (!isAutoToggle) {
      switch (togglePlayMethod) {
        case 'list':
        case 'singleLoop':
        case 'none':
          togglePlayMethod = 'listLoop'
      }
    }
    switch (togglePlayMethod) {
      case 'random':
        nextIndex = getRandom(0, filteredList.length)
        break
      case 'listLoop':
      case 'list':
        nextIndex = playerIndex === 0 ? filteredList.length - 1 : playerIndex - 1
        break
      case 'singleLoop':
        break
      default:
        nextIndex = -1
        return
    }
    if (nextIndex < 0) return
  }


  await handlePlayNext({
    musicInfo: filteredList[nextIndex],
    listId: currentListId,
    isTempPlay: false,
  })
}

/**
 * 恢复播放
 */
export const play = () => {
  if (playerState.playMusicInfo.musicInfo == null) return
  // 用户主动恢复播放：清掉失败路径排下的自动切歌，避免刚恢复又被切走
  clearDelayNextTimeout()
  const selection = playerState.playMusicInfo
  const { musicInfo, listId, isTempPlay } = selection
  if (!musicInfo) return
  if (isEmpty()) {
    // 非临时歌曲已被从列表删除（如暂停中删除当前歌且没有下一首）：不能再用旧选择起播已删除歌曲
    if (listId && !isTempPlay && !getList(listId).some(m => m.id == musicInfo.id)) {
      setPlayMusicInfo(null, null)
      return
    }
    if (createGettingUrlId(musicInfo) != global.lx.gettingUrlId) {
      // 暂停中删除当前歌后自动推进的选择没有走 handlePlay，歌词/封面需在恢复播放时补加载
      if (playerState.musicInfo.lrc == null) loadLyrics(selection)
      if (playerState.musicInfo.pic == null) loadArtwork(selection)
      void setMusicUrl(musicInfo)
    }
    return
  }
  void setPlay().catch((err) => {
    console.warn('set play failed', err)
  })
}

/**
 * 暂停播放
 */
export const pause = async() => {
  // 用户暂停：终止在途 URL 获取/延迟重试，并作废本次装载完成后的自动起播
  ++pauseSeq
  cancelGettingUrl()
  await setPause()
}

/**
 * 停止播放
 */
export const stop = async() => {
  ++pauseSeq
  cancelGettingUrl()
  await setStop()
  setTimeout(() => {
    global.app_event.stop()
  })
}

/**
 * 播放、暂停播放切换
 */
export const togglePlay = () => {
  setPlayedStop(false)
  if (playerState.isPlay) {
    void pause()
  } else {
    play()
  }
}

/**
 * 收藏当前播放的歌曲
 */
export const collectMusic = () => {
  if (!playerState.playMusicInfo.musicInfo) return
  void addListMusics(LIST_IDS.LOVE, [
    'progress' in playerState.playMusicInfo.musicInfo
      ? playerState.playMusicInfo.musicInfo.metadata.musicInfo
      : playerState.playMusicInfo.musicInfo,
  ], settingState.setting['list.addMusicLocationType'])
}

/**
 * 取消收藏当前播放的歌曲
 */
export const uncollectMusic = () => {
  if (!playerState.playMusicInfo.musicInfo) return
  void removeListMusics(LIST_IDS.LOVE, [
    'progress' in playerState.playMusicInfo.musicInfo
      ? playerState.playMusicInfo.musicInfo.metadata.musicInfo.id
      : playerState.playMusicInfo.musicInfo.id,
  ])
}

/**
 * 不喜欢当前播放的歌曲
 */
export const dislikeMusic = async() => {
  if (!playerState.playMusicInfo.musicInfo) return
  const minfo = 'progress' in playerState.playMusicInfo.musicInfo ? playerState.playMusicInfo.musicInfo.metadata.musicInfo : playerState.playMusicInfo.musicInfo
  await addDislikeInfo([{ name: minfo.name, singer: minfo.singer }])
  await playNext(true)
}
