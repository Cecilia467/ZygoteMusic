import { playNext, setMusicUrl } from '@/core/player/player'
import { setStatusText } from '@/core/player/playStatus'
import { getPosition, isEmpty, setStop } from '@/plugins/player'
import { isActive } from '@/utils/tools'
import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import { setNowPlayTime } from '@/core/player/progress'
import { exitForTimeout } from '@/core/player/timeoutExit'


export default () => {
  let retryNum = 0
  let prevTimeoutId: string | null = null

  let loadingTimeout: number | null = null
  let delayNextTimeout: number | null = null
  const startLoadingTimeout = () => {
    clearLoadingTimeout()
    loadingTimeout = BackgroundTimer.setTimeout(() => {
      // 等待播完退出期间不应再刷新/切歌
      if (global.lx.isPlayedStop) return
      // 如果加载超时，则尝试刷新URL
      if (prevTimeoutId == playerState.musicInfo.id) {
        prevTimeoutId = null
        void playNext(true)
      } else {
        prevTimeoutId = playerState.musicInfo.id
        if (playerState.playMusicInfo.musicInfo) void setMusicUrl(playerState.playMusicInfo.musicInfo, true)
      }
    }, 25000)
  }
  const clearLoadingTimeout = () => {
    if (!loadingTimeout) return
    BackgroundTimer.clearTimeout(loadingTimeout)
    loadingTimeout = null
  }

  const clearDelayNextTimeout = () => {
    if (!delayNextTimeout) return
    BackgroundTimer.clearTimeout(delayNextTimeout)
    delayNextTimeout = null
  }
  const addDelayNextTimeout = () => {
    clearDelayNextTimeout()
    delayNextTimeout = BackgroundTimer.setTimeout(() => {
      if (global.lx.isPlayedStop) {
        setStatusText('')
        return
      }
      void playNext(true)
    }, 5000)
  }

  const handleLoadstart = () => {
    if (global.lx.isPlayedStop || !playerState.isPlay) return
    startLoadingTimeout()
    setStatusText(global.i18n.t('player__loading'))
  }

  const handlePlaying = () => {
    setStatusText('')
    clearLoadingTimeout()
    // 已正常起播：清掉错误路径排下的自动切歌与重试/超时计数，避免恢复后的歌曲被切走或后续偶发错误直接跳歌
    clearDelayNextTimeout()
    retryNum = 0
    prevTimeoutId = null
  }

  const handleEmpied = () => {
    clearDelayNextTimeout()
    clearLoadingTimeout()
  }

  const handleWating = () => {
    if (global.lx.isPlayedStop) return
    setStatusText(global.i18n.t('player__buffering'))
    // A track that never reaches `playing` (TCP open but no data, silent media
    // pipeline stall, autoplay blocked) otherwise stays on "缓冲中…" forever.
    // Arm the same refresh/next watchdog that loadstart used to arm; during
    // Buffering playerState.isPlay is false, so the old loadstart guard never ran.
    startLoadingTimeout()
  }

  const handlePause = () => {
    // Buffering emits `pause` before `playerWaiting`; only a pause that happens
    // after the watchdog was armed (user paused / stopped) should cancel it.
    if (!playerState.isPlay) clearLoadingTimeout()
  }

  const handleError = () => {
    if (!playerState.musicInfo.id) return
    clearLoadingTimeout()
    if (global.lx.isPlayedStop) {
      // 等待“播完退出”期间发生播放错误：歌曲无法自然播完，按定时退出处理，避免永远卡在等待状态
      exitForTimeout()
      return
    }
    if (playerState.playMusicInfo.musicInfo && retryNum < 2) { // 若音频URL无效则尝试刷新2次URL
      let musicInfo = playerState.playMusicInfo.musicInfo
      void getPosition().then((position) => {
        if (position && playerState.playMusicInfo.musicInfo === musicInfo) setNowPlayTime(position)
      }).catch((err) => {
        console.warn('get position failed', err)
      }).finally(() => {
        if (playerState.playMusicInfo.musicInfo !== musicInfo) return
        retryNum++
        void setMusicUrl(playerState.playMusicInfo.musicInfo, true)
        setStatusText(global.i18n.t('player__refresh_url'))
      })
      return
    }
    if (!isEmpty()) void setStop()

    if (isActive()) {
      setStatusText(global.i18n.t('player__error'))
      addDelayNextTimeout()
    } else {
      console.warn('error skip to next')
      void playNext(true)
    }
  }

  const handleSetPlayInfo = () => {
    retryNum = 0
    prevTimeoutId = null
    clearDelayNextTimeout()
    clearLoadingTimeout()
  }

  global.app_event.on('playerLoadstart', handleLoadstart)
  global.app_event.on('playerPlaying', handlePlaying)
  global.app_event.on('playerWaiting', handleWating)
  global.app_event.on('playerEmptied', handleEmpied)
  global.app_event.on('playerError', handleError)
  global.app_event.on('pause', handlePause)
  global.app_event.on('stop', clearLoadingTimeout)
  global.app_event.on('musicToggled', handleSetPlayInfo)
}
