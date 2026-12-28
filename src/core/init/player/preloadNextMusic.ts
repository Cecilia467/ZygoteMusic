import { getMusicUrl } from '@/core/music'
import { getNextPlayMusicInfo, resetRandomNextMusicInfo } from '@/core/player/player'
import { checkUrl } from '@/utils/request'
import playerState from '@/store/player/state'
import { isCached } from '@/plugins/player/utils'


const preloadMusicInfo = {
  isLoading: false,
  preProgress: 0,
  info: null as LX.Player.PlayMusicInfo | null,
  // 每次切换歌曲/播放模式都会自增，用于丢弃已经过期的预加载结果
  revision: 0,
}
const resetPreloadInfo = () => {
  preloadMusicInfo.revision++
  preloadMusicInfo.preProgress = 0
  preloadMusicInfo.info = null
  preloadMusicInfo.isLoading = false
}
const preloadNextMusicUrl = async(curTime: number) => {
  if (preloadMusicInfo.isLoading || curTime - preloadMusicInfo.preProgress < 3) return
  preloadMusicInfo.isLoading = true
  // 记录本次预加载的触发时间，避免无下一首（如顺序播放末尾）时每个进度 tick 都重复查询
  preloadMusicInfo.preProgress = curTime
  const revision = preloadMusicInfo.revision
  try {
    // 预加载只是只读查询，不能回收随机播放历史，否则最后 10 秒内“上一首”会丢失历史
    const info = await getNextPlayMusicInfo({ clearPlayed: false })
    if (revision !== preloadMusicInfo.revision) return
    if (info) {
      preloadMusicInfo.info = info
      const url = await getMusicUrl({ musicInfo: info.musicInfo }).catch(() => '')
      if (revision !== preloadMusicInfo.revision) return
      if (url) {
        const [cached, available] = await Promise.all([isCached(url).catch(() => false), checkUrl(url).then(() => true).catch(() => false)])
        if (!cached && !available) {
          await getMusicUrl({ musicInfo: info.musicInfo, isRefresh: true }).catch(() => '')
        }
      }
    }
  } catch (err) {
    console.warn('preload next music failed', err)
  } finally {
    if (revision === preloadMusicInfo.revision) preloadMusicInfo.isLoading = false
  }
}

export default () => {
  const setProgress = (time: number) => {
    if (!playerState.musicInfo.id) return
    preloadMusicInfo.preProgress = time
  }

  const handleSetPlayInfo = () => {
    resetPreloadInfo()
  }

  const handleConfigUpdated: typeof global.state_event.configUpdated = (keys, settings) => {
    if (!keys.includes('player.togglePlayMethod')) return
    if (!preloadMusicInfo.info || preloadMusicInfo.info.isTempPlay) return
    resetRandomNextMusicInfo()
    resetPreloadInfo()
    preloadMusicInfo.preProgress = playerState.progress.nowPlayTime
  }

  const handlePlayProgressChanged: typeof global.state_event.playProgressChanged = (progress) => {
    const duration = progress.maxPlayTime
    if (duration > 10 && duration - progress.nowPlayTime < 10 && !preloadMusicInfo.info) {
      void preloadNextMusicUrl(progress.nowPlayTime)
    }
  }

  global.app_event.on('setProgress', setProgress)
  global.app_event.on('musicToggled', handleSetPlayInfo)
  global.state_event.on('configUpdated', handleConfigUpdated)
  global.state_event.on('playProgressChanged', handlePlayProgressChanged)
}
