/* eslint-disable @typescript-eslint/no-misused-promises */
import TrackPlayer, { State as TPState, Event as TPEvent } from 'react-native-track-player'
import { isTempId, isEmpty, isStoppedTrack } from './utils'
import { exitApp } from '@/core/common'
import { getCurrentTrack } from './playList'
import { pause, play, playNext, playPrev } from '@/core/player/player'
import playerState from '@/store/player/state'

let isInitialized = false

// 销毁播放器并退出
const handleExitApp = async(reason: string) => {
  global.lx.isPlayedStop = false
  exitApp(reason)
}


const registerPlaybackService = async() => {
  if (isInitialized) return

  console.log('reg services...')
  TrackPlayer.addEventListener(TPEvent.RemotePlay, () => {
    play()
  })

  TrackPlayer.addEventListener(TPEvent.RemotePause, () => {
    void pause()
  })

  TrackPlayer.addEventListener(TPEvent.RemoteNext, () => {
    void playNext()
  })

  TrackPlayer.addEventListener(TPEvent.RemotePrevious, () => {
    void playPrev()
  })

  TrackPlayer.addEventListener(TPEvent.RemoteStop, () => {
    void handleExitApp('Remote Stop')
  })

  let failedTrackId: string | undefined
  TrackPlayer.addEventListener(TPEvent.PlaybackError, async(err: any) => {
    failedTrackId = global.lx.playerTrackId
    console.log('playback-error', err)
    global.app_event.error()
    global.app_event.playerError()
  })

  TrackPlayer.addEventListener(TPEvent.RemoteSeek, async({ position }) => {
    global.app_event.setProgress(position as number)
  })

  TrackPlayer.addEventListener(TPEvent.PlaybackState, async info => {
    if (global.lx.gettingUrlId || isTempId()) return

    switch (info.state) {
      case TPState.None:
        break
      case TPState.Ready:
      case TPState.Paused:
        global.app_event.playerPause()
        global.app_event.pause()
        break
      case TPState.Stopped:
        global.app_event.playerPause()
        global.app_event.pause()
        // 播完退出只在曲目真正停止时退出；Buffering/Connecting/Paused 不得让等待中的退出提前发生
        if (global.lx.isPlayedStop) return handleExitApp('Timeout Exit')
        break
      case TPState.Playing:
        global.app_event.playerPlaying()
        global.app_event.play()
        break
      case TPState.Buffering:
        global.app_event.pause()
        global.app_event.playerWaiting()
        break
      case TPState.Connecting:
        global.app_event.playerLoadstart()
        break
      default:
        break
    }
  })
  TrackPlayer.addEventListener(TPEvent.PlaybackTrackChanged, async info => {
    const selection = playerState.playMusicInfo
    const previousId = global.lx.playerTrackId
    const track = await getCurrentTrack()
    if (selection !== playerState.playMusicInfo) return
    const trackId = typeof track?.id == 'string' ? track.id : ''
    global.lx.playerTrackId = trackId
    if (info.track == null || !trackId || isStoppedTrack(trackId)) return
    if (global.lx.isPlayedStop) return handleExitApp('Timeout Exit')

    // Only the matching placeholder can complete this particular real-track load.
    if (!isEmpty(trackId) || isTempId(previousId) || previousId === failedTrackId || previousId === trackId ||
      !previousId.startsWith(trackId.slice(0, -'default'.length)) || track?.musicId !== selection.musicInfo?.id) return
    await TrackPlayer.pause()
    if (selection !== playerState.playMusicInfo || global.lx.playerTrackId !== trackId) return
    global.app_event.playerPause()
    global.app_event.pause()
    global.app_event.playerEnded()
    global.app_event.playerEmptied()
  })
  isInitialized = true
}


export default () => {
  if (global.lx.playerStatus.isRegisteredService) return
  console.log('handle registerPlaybackService...')
  // RN 0.88 下 MusicService 使用普通前台 Service，不再启动 TrackPlayer 的 Headless JS 任务。
  // 必须在当前 JS 运行时直接监听原生事件，否则有声音但 UI、进度和暂停状态均无法同步。
  void registerPlaybackService()
  global.lx.playerStatus.isRegisteredService = true
}
