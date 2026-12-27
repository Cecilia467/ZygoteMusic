import TrackPlayer from 'react-native-track-player'
import { updateOptions, setVolume, setPlaybackRate, migratePlayerCache } from './utils'

// const listenEvent = () => {
//   TrackPlayer.addEventListener('playback-error', err => {
//     console.log('playback-error', err)
//   })
//   TrackPlayer.addEventListener('playback-state', info => {
//     console.log('playback-state', info)
//   })
//   TrackPlayer.addEventListener('playback-track-changed', info => {
//     console.log('playback-track-changed', info)
//   })
//   TrackPlayer.addEventListener('playback-queue-ended', info => {
//     console.log('playback-queue-ended', info)
//   })
// }

// 正在进行中的初始化：并发/重复调用复用同一个 Promise，而不是在 isIniting 时直接返回成功
let initPromise: Promise<void> | null = null

const initial = async({ volume, playRate, cacheSize, isHandleAudioFocus, isEnableAudioOffload }: {
  volume: number
  playRate: number
  cacheSize: number
  isHandleAudioFocus: boolean
  isEnableAudioOffload: boolean
}): Promise<void> => {
  if (global.lx.playerStatus.isInitialized) return
  if (initPromise) return initPromise
  global.lx.playerStatus.isIniting = true
  initPromise = (async() => {
    try {
      console.log('Cache Size', cacheSize * 1024)
      await migratePlayerCache()
      await TrackPlayer.setupPlayer({
        maxCacheSize: cacheSize * 1024,
        maxBuffer: 1000,
        waitForBuffer: true,
        handleAudioFocus: isHandleAudioFocus,
        audioOffload: isEnableAudioOffload,
        autoUpdateMetadata: false,
      })
      global.lx.playerStatus.isInitialized = true
      try {
        await updateOptions()
        await setVolume(volume)
        await setPlaybackRate(playRate)
        // listenEvent()
      } catch (err) {
        // 播放器已经建立成功，附加选项失败只记录，避免下次点播重复 setupPlayer
        console.warn('apply player options failed', err)
      }
    } catch (err) {
      // 初始化失败必须复位 isIniting/isInitialized，否则本次会话后续点播会一直跳过初始化
      global.lx.playerStatus.isInitialized = false
      console.error('player init failed', err)
      throw err
    } finally {
      global.lx.playerStatus.isIniting = false
      initPromise = null
    }
  })()
  return initPromise
}


const isInitialized = () => global.lx.playerStatus.isInitialized


export {
  initial,
  isInitialized,
  setVolume,
  setPlaybackRate,
}

export {
  setResource,
  setPause,
  setPlay,
  setCurrentTime,
  getDuration,
  setStop,
  resetPlay,
  getPosition,
  updateMetaData,
  onStateChange,
  isEmpty,
  useBufferProgress,
  initTrackInfo,
} from './utils'
