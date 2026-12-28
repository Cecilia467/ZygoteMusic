import { LIST_IDS } from '@/config/constant'
import { updateListMusics } from '@/core/list'
import { getList } from '@/core/player/playInfo'
import { setMaxplayTime, setNowPlayTime, setProgress } from '@/core/player/progress'
import { setCurrentTime, getDuration, getPosition, isEmpty } from '@/plugins/player'
import { getCurrentTrack } from '@/plugins/player/playList'
import { formatPlayTime2 } from '@/utils/common'
import { savePlayInfo } from '@/utils/data'
import { throttleBackgroundTimer } from '@/utils/tools'
import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import { onScreenStateChange } from '@/utils/nativeModules/utils'
import { AppState } from 'react-native'

let flushPlayInfoHandler: (() => Promise<void>) | null = null

/**
 * 立即把当前播放进度/播放队列写入存储，并等待写入完成（退出应用前调用）。
 */
export const flushPlayInfo = async(): Promise<void> => {
  if (!flushPlayInfoHandler) return
  await flushPlayInfoHandler()
}

export default () => {
  let updateTimeout: number | null = null
  let isScreenOn = true
  let seekRevision = 0

  const saveCurrentPlayInfo = async(): Promise<void> => {
    if (global.lx.restorePlayInfo) return
    const { listId, isTempPlay, musicInfo } = playerState.playMusicInfo
    const { playIndex, playerListId, playerPlayIndex } = playerState.playInfo
    const completedIds = playerState.completedQueueIds
    const isTrialCleanup = settingState.setting['player.isAutoCleanPlayedList'] && playerListId == LIST_IDS.DEFAULT
    const saveQueue = settingState.setting['player.isAutoCleanPlayedList'] && !!completedIds.size
    if ((saveQueue || isTrialCleanup) && playerListId && (!musicInfo || isTempPlay)) {
      // A temporary selection is consumed separately. Preserve a still-pending anchor, never a completed one.
      const anchor = getList(playerListId)[playerPlayIndex]
      const canRestoreAnchor = !isTrialCleanup && !!musicInfo && anchor && !completedIds.has(anchor.id)
      // 锚点可恢复时保留锚点被打断前的播放进度，恢复后不再从头播放
      const anchorTime = canRestoreAnchor && settingState.setting['player.isSavePlayTime'] ? (playerState.tempPlayAnchorTime ?? 0) : 0
      await savePlayInfo({
        time: anchorTime,
        maxTime: canRestoreAnchor ? playerState.progress.maxPlayTime : 0,
        listId: playerListId,
        index: canRestoreAnchor ? playerPlayIndex : -1,
        ...(saveQueue ? { completedQueueIds: [...completedIds] } : {}),
      })
      return
    }
    if (!listId || isTempPlay || playIndex < 0 || global.lx.restorePlayInfo) return

    const { nowPlayTime, maxPlayTime } = playerState.progress
    await savePlayInfo({
      time: settingState.setting['player.isSavePlayTime'] ? nowPlayTime : 0,
      maxTime: maxPlayTime,
      listId,
      index: playIndex,
      ...(saveQueue ? { completedQueueIds: [...completedIds] } : {}),
    })
  }

  const persistPlayInfo = () => {
    void saveCurrentPlayInfo().catch((err) => {
      console.warn('save play info failed', err)
    })
  }
  flushPlayInfoHandler = saveCurrentPlayInfo

  const delaySavePlayInfo = throttleBackgroundTimer((selection: typeof playerState.playMusicInfo) => {
    if (selection === playerState.playMusicInfo && settingState.setting['player.isSavePlayTime']) persistPlayInfo()
  }, 2000)

  const isCurrentTrack = async(selection: typeof playerState.playMusicInfo) => {
    const track = await getCurrentTrack()
    return selection === playerState.playMusicInfo && track?.musicId === selection.musicInfo?.id && typeof track?.id == 'string' && !isEmpty(track.id)
  }

  const getCurrentTime = async() => {
    const selection = playerState.playMusicInfo
    const revision = seekRevision
    if (!await isCurrentTrack(selection)) return
    let position: number
    try {
      position = await getPosition()
    } catch (err) {
      // 原生位置暂不可用（如播放器切换/未就绪）：跳过本次采样，不能让 Promise 未处理拒绝
      console.warn('get position failed', err)
      return
    }
    if (selection !== playerState.playMusicInfo || revision !== seekRevision || !Number.isFinite(position) || position < 0) return
    setNowPlayTime(position)
    if (settingState.setting['player.isSavePlayTime']) delaySavePlayInfo(selection)
  }

  const getMaxTime = async() => {
    const selection = playerState.playMusicInfo
    if (!await isCurrentTrack(selection)) return
    const duration = await getDuration()
    if (selection !== playerState.playMusicInfo || !Number.isFinite(duration) || duration <= 0) return
    setMaxplayTime(duration)
    const { listId, musicInfo } = selection
    if (listId && musicInfo && 'source' in musicInfo && !musicInfo.interval) {
      const interval = formatPlayTime2(duration)
      // 同步写回当前播放对象：否则每次 Buffering→Playing 的 play 事件都会重复写一次列表
      musicInfo.interval = interval
      void updateListMusics([{ id: listId, musicInfo: { ...musicInfo, interval } }])
    }
  }

  const clearUpdateTimeout = () => {
    if (updateTimeout == null) return
    BackgroundTimer.clearInterval(updateTimeout)
    updateTimeout = null
  }

  const startUpdateTimeout = () => {
    clearUpdateTimeout()
    if (!playerState.isPlay || (!isScreenOn && !settingState.setting['player.isSavePlayTime'])) return
    const delay = isScreenOn ? 1000 / settingState.setting['player.playbackRate'] : 2000
    updateTimeout = BackgroundTimer.setInterval(() => { void getCurrentTime() }, delay)
    void getCurrentTime()
  }

  const handleSeek = (time: number, maxTime?: number) => {
    if (!playerState.musicInfo.id || !Number.isFinite(time) || time < 0) return
    ++seekRevision
    if (maxTime == null) setNowPlayTime(time)
    else setProgress(time, maxTime)
    if (!isEmpty()) void setCurrentTime(time)
    if (settingState.setting['player.isSavePlayTime']) persistPlayInfo()
  }

  const handlePlay = () => {
    void getMaxTime()
    startUpdateTimeout()
  }

  const handlePause = () => {
    clearUpdateTimeout()
    if (settingState.setting['player.isSavePlayTime']) persistPlayInfo()
  }

  const handleStop = () => {
    clearUpdateTimeout()
    ++seekRevision
    setProgress(0, 0)
    persistPlayInfo()
  }

  const handleMusicToggled = () => {
    clearUpdateTimeout()
    persistPlayInfo()
  }

  const handleConfigUpdated: typeof global.state_event.configUpdated = (keys) => {
    if (keys.includes('player.isSavePlayTime') || keys.includes('player.isAutoCleanPlayedList')) persistPlayInfo()
    if (keys.includes('player.playbackRate') || keys.includes('player.isSavePlayTime')) startUpdateTimeout()
  }

  const handleScreenStateChanged: Parameters<typeof onScreenStateChange>[0] = (state) => {
    isScreenOn = state == 'ON'
    startUpdateTimeout()
  }

  // Some devices miss the screen-on event when returning to the app.
  AppState.addEventListener('change', (state) => {
    if (state == 'active' && !isScreenOn) handleScreenStateChanged('ON')
  })

  global.app_event.on('play', handlePlay)
  global.app_event.on('pause', handlePause)
  global.app_event.on('stop', handleStop)
  global.app_event.on('error', clearUpdateTimeout)
  global.app_event.on('setProgress', handleSeek)
  global.app_event.on('musicToggled', handleMusicToggled)
  global.state_event.on('playInfoChanged', () => {
    // Removing a finished trial entry can shift the already selected successor's source index.
    const isTrialCleanup = settingState.setting['player.isAutoCleanPlayedList'] && playerState.playInfo.playerListId == LIST_IDS.DEFAULT
    if (isTrialCleanup || (!playerState.playMusicInfo.musicInfo && playerState.completedQueueIds.size)) persistPlayInfo()
  })
  global.state_event.on('configUpdated', handleConfigUpdated)
  onScreenStateChange(handleScreenStateChanged)
}
