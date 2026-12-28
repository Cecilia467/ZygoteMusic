import {
  play as lrcPlay,
  setLyric as lrcSetLyric,
  pause as lrcPause,
  seek as lrcSeek,
  setPlaybackRate as lrcSetPlaybackRate,
  toggleTranslation as lrcToggleTranslation,
  toggleRoma as lrcToggleRoma,
  init as lrcInit,
} from '@/plugins/lyric'
import {
  playDesktopLyric,
  setDesktopLyric,
  pauseDesktopLyric,
  seekDesktopLyric,
  setDesktopLyricPlaybackRate,
  toggleDesktopLyricTranslation,
  toggleDesktopLyricRoma,
} from '@/core/desktopLyric'
import { getPosition } from '@/plugins/player'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import { updateNowPlayingTitles } from '@/plugins/player/utils'

let playRequest = 0

/**
 * init lyric
 */
export const init = async() => {
  return lrcInit()
}

/**
 * set lyric
 * @param lyric lyric str
 * @param translation lyric translation
 */
const handleSetLyric = async(lyric: string, translation = '', romalrc = '') => {
  const selection = playerState.playMusicInfo
  await setDesktopLyric(lyric, translation, romalrc)
  if (selection === playerState.playMusicInfo && settingState.setting['player.isShowBluetoothFullLyric']) {
    void updateNowPlayingTitles({
      lyric,
    })
  }
}

/**
 * play lyric
 * @param time play time
 */
const handlePlay = (time: number) => {
  lrcPlay(time)
  void playDesktopLyric(time)
}

/**
 * pause lyric
 */
export const pause = () => {
  ++playRequest
  lrcPause()
  void pauseDesktopLyric()
}

export const clearLyric = () => {
  pause()
  lrcSetLyric('', '', '')
  void handleSetLyric('')
}

export const seek = (position: number) => {
  if (!playerState.playMusicInfo.musicInfo || !Number.isFinite(position) || position < 0) return
  // 拖动进度会让先前 play() 发出的异步 getPosition() 结果过期；递增请求号避免迟到结果把歌词时间轴拉回拖动前
  ++playRequest
  const time = position * 1000
  if (playerState.isPlay) {
    // Both lyric renderers advance by wall clock; re-base them on the seek target
    // instead of leaving them on the old timeline.
    lrcPlay(time)
    void playDesktopLyric(time)
  } else {
    lrcSeek(time)
    void seekDesktopLyric(time)
  }
}

/**
 * set playback rate
 * @param playbackRate playback rate
 */
export const setPlaybackRate = async(playbackRate: number) => {
  lrcSetPlaybackRate(playbackRate)
  await setDesktopLyricPlaybackRate(playbackRate)
  if (playerState.isPlay) {
    setTimeout(play)
  }
}

/**
 * toggle show translation
 * @param isShowTranslation is show translation
 */
export const toggleTranslation = async(isShowTranslation: boolean) => {
  lrcToggleTranslation(isShowTranslation)
  await toggleDesktopLyricTranslation(isShowTranslation)
  if (playerState.isPlay) play()
}

/**
 * toggle show roma lyric
 * @param isShowLyricRoma is show roma lyric
 */
export const toggleRoma = async(isShowLyricRoma: boolean) => {
  lrcToggleRoma(isShowLyricRoma)
  await toggleDesktopLyricRoma(isShowLyricRoma)
  if (playerState.isPlay) play()
}

export const play = () => {
  if (!playerState.isPlay || !playerState.playMusicInfo.musicInfo) return
  const selection = playerState.playMusicInfo
  const request = ++playRequest
  const fallbackPlay = () => {
    // 原生位置暂不可用时用当前进度兜底，避免 lrcSetLyric 暂停解析器后歌词永远停住
    if (request !== playRequest || selection !== playerState.playMusicInfo || !playerState.isPlay) return
    handlePlay(Math.max(0, playerState.progress.nowPlayTime) * 1000)
  }
  void getPosition().then((position) => {
    if (request !== playRequest || selection !== playerState.playMusicInfo || !playerState.isPlay) return
    if (Number.isFinite(position) && position >= 0) handlePlay(position * 1000)
    else fallbackPlay()
  }).catch((err) => {
    console.warn('get lyric position failed', err)
    fallbackPlay()
  })
}

export const setLyric = async() => {
  const selection = playerState.playMusicInfo
  const { lrc, tlrc, rlrc, id } = playerState.musicInfo
  if (!id || id !== selection.musicInfo?.id) return
  const lyric = lrc ?? ''
  const translation = tlrc ?? ''
  const romanization = rlrc ?? ''
  if (!lrcSetLyric(lyric, translation, romanization)) return
  lrcSeek(playerState.progress.nowPlayTime * 1000)
  await handleSetLyric(lyric, translation, romanization)
  if (selection !== playerState.playMusicInfo) return
  if (playerState.isPlay) play()
  else if (lyric) {
    // 暂停时原生 setLyric 会清空当前行，需要按当前进度重新定位桌面歌词
    void seekDesktopLyric(Math.max(0, playerState.progress.nowPlayTime) * 1000).catch((err) => {
      console.warn('seek desktop lyric failed', err)
    })
  }
}
