import TrackPlayer, { Capability, Event, RepeatMode, State } from 'react-native-track-player'
import BackgroundTimer from 'react-native-background-timer'
import { playMusic as handlePlayMusic } from './playList'
import { existsFile, moveFile, privateStorageDirectoryPath, temporaryDirectoryPath } from '@/utils/fs'
import { toast } from '@/utils/tools'


export { useBufferProgress } from './hook'

const emptyIdRxp = /\/\/default$/
const tempIdRxp = /\/\/default$|\/\/default\/\/restorePlay$/
export const isEmpty = (trackId = global.lx.playerTrackId) => !trackId || emptyIdRxp.test(trackId)
export const isTempId = (trackId = global.lx.playerTrackId) => !trackId || tempIdRxp.test(trackId)

const playMusic = ((fn: (musicInfo: LX.Player.PlayMusic, url: string, time: number) => Promise<void>, delay = 800) => {
  let delayTimer: number | null = null
  let isDelayRun = false
  let timer: number | null = null
  let _musicInfo: LX.Player.PlayMusic | null = null
  let _url = ''
  let _time = 0
  // 被防抖取代的调用需要立即结算，否则调用方（setMusicUrl）会永远等不到这次装载的结果
  let pending: { resolve: () => void, reject: (err: unknown) => void } | null = null

  const settlePending = () => {
    if (!pending) return
    const { resolve } = pending
    pending = null
    resolve()
  }

  return async(musicInfo: LX.Player.PlayMusic, url: string, time: number): Promise<void> => {
    _musicInfo = musicInfo
    _url = url
    _time = time
    if (timer) {
      BackgroundTimer.clearTimeout(timer)
      timer = null
      settlePending()
    }
    if (isDelayRun) {
      if (delayTimer) {
        BackgroundTimer.clearTimeout(delayTimer)
        delayTimer = null
      }
      return new Promise<void>((resolve, reject) => {
        pending = { resolve, reject }
        timer = BackgroundTimer.setTimeout(() => {
          timer = null
          const musicInfo = _musicInfo
          const url = _url
          const time = _time
          _musicInfo = null
          _url = ''
          _time = 0
          isDelayRun = false
          const task = pending
          pending = null
          if (!task || !musicInfo) return
          fn(musicInfo, url, time).then(task.resolve, task.reject)
        }, delay)
      })
    } else {
      isDelayRun = true
      const result = fn(musicInfo, url, time)
      delayTimer = BackgroundTimer.setTimeout(() => {
        delayTimer = null
        isDelayRun = false
      }, 500)
      return result
    }
  }
})(async(musicInfo, url, time) => {
  return handlePlayMusic(musicInfo, url, time)
})

export const setResource = async(musicInfo: LX.Player.PlayMusic, url: string, time = 0): Promise<void> => {
  return playMusic(musicInfo, url, time)
}

export const setPlay = async() => TrackPlayer.play()
export const getPosition = async() => TrackPlayer.getPosition()
export const getDuration = async() => TrackPlayer.getDuration()
let stoppedTrackId: string | undefined
export const isStoppedTrack = (trackId: string) => trackId === stoppedTrackId

export const setStop = async() => {
  await TrackPlayer.stop()
  const index = await TrackPlayer.getCurrentTrack()
  if (index == null) return
  const track = await TrackPlayer.getTrack(index)
  if (typeof track?.id != 'string' || isEmpty(track.id)) return

  const nextTrack = await TrackPlayer.getTrack(index + 1)
  if (typeof nextTrack?.id != 'string' || !nextTrack.id || !isEmpty(nextTrack.id)) return
  // An explicit skip to the end placeholder must not advance the app playlist.
  stoppedTrackId = nextTrack.id
  await TrackPlayer.skipToNext()
}
export const setLoop = async(loop: boolean) => TrackPlayer.setRepeatMode(loop ? RepeatMode.Track : RepeatMode.Off)

export const setPause = async() => TrackPlayer.pause()
export const setCurrentTime = async(time: number) => TrackPlayer.seekTo(time)
export const setVolume = async(num: number) => TrackPlayer.setVolume(num)
export const setPlaybackRate = async(num: number) => TrackPlayer.setRate(num)
export interface NowPlayingTitles {
  title?: string
  artist?: string
  album?: string
  lyric?: string
}
export const updateNowPlayingTitles = async(titles: NowPlayingTitles) => {
  return TrackPlayer.updateNowPlayingTitles(titles)
}

export const resetPlay = async() => Promise.all([setPause(), setCurrentTime(0)])

export const isCached = async(url: string) => TrackPlayer.isCached(url)
export const getCacheSize = async() => TrackPlayer.getCacheSize()
export const clearCache = async() => TrackPlayer.clearCache()
export const migratePlayerCache = async() => {
  const newCachePath = privateStorageDirectoryPath + '/TrackPlayer'
  if (await existsFile(newCachePath)) return
  const oldCachePath = temporaryDirectoryPath + '/TrackPlayer'
  if (!await existsFile(oldCachePath)) return
  let timeout: number | null = BackgroundTimer.setTimeout(() => {
    timeout = null
    toast(global.i18n.t('player_cache_migrating'), 'long')
  }, 2_000)
  await moveFile(oldCachePath, newCachePath).finally(() => {
    if (timeout) BackgroundTimer.clearTimeout(timeout)
  })
}

export const destroy = async() => {
  if (global.lx.playerStatus.isIniting || !global.lx.playerStatus.isInitialized) return
  await TrackPlayer.destroy()
  global.lx.playerStatus.isInitialized = false
}

type PlayStatus = 'None' | 'Ready' | 'Playing' | 'Paused' | 'Stopped' | 'Buffering' | 'Connecting'

export const onStateChange = async(listener: (state: PlayStatus) => void) => {
  const sub = TrackPlayer.addEventListener(Event.PlaybackState, state => {
    let _state: PlayStatus
    switch (state.state) {
      case State.Ready:
        _state = 'Ready'
        break
      case State.Playing:
        _state = 'Playing'
        break
      case State.Paused:
        _state = 'Paused'
        break
      case State.Stopped:
        _state = 'Stopped'
        break
      case State.Buffering:
        _state = 'Buffering'
        break
      case State.Connecting:
        _state = 'Connecting'
        break
      case State.None:
      default:
        _state = 'None'
        break
    }
    listener(_state)
  })

  return () => {
    sub.remove()
  }
}

export const updateOptions = async(options = {
  // An array of media controls capabilities
  capabilities: [
    Capability.Play,
    Capability.Pause,
    Capability.Stop,
    Capability.SeekTo,
    Capability.SkipToNext,
    Capability.SkipToPrevious,
  ],

  notificationCapabilities: [
    Capability.Play,
    Capability.Pause,
    Capability.Stop,
    Capability.SkipToNext,
    Capability.SkipToPrevious,
  ],

  // An array of capabilities that will show up when the notification is in the compact form on Android
  compactCapabilities: [
    Capability.Play,
    Capability.Pause,
    Capability.Stop,
    Capability.SkipToNext,
  ],
}) => {
  return TrackPlayer.updateOptions(options)
}

export { updateMetaData, initTrackInfo } from './playList'
