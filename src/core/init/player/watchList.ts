import { getNextPlayMusicInfo, playNext, resetRandomNextMusicInfo } from '@/core/player/player'
import { setPlayMusicInfo, updatePlayIndex } from '@/core/player/playInfo'
import { removeTempPlayList } from '@/core/player/tempPlayList'
import { setStop } from '@/plugins/player'
import { throttleBackgroundTimer } from '@/utils/tools'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import { LIST_IDS } from '@/config/constant'

const changedListIds = new Set<string | null>()

// 自动清理试听列表耗尽时，finishCurrentTrack 会保留最后一首的选中状态（试听歌曲已被物理移除），
// 此时列表 watcher 不应把它当作“用户删除当前歌”去清空选择。
const isTrialAutoCleanKeepSelection = () => settingState.setting['player.isAutoCleanPlayedList'] &&
  playerState.playInfo.playerListId == LIST_IDS.DEFAULT

export default () => {
  // 暂停中删除当前歌曲：只把选择推进到下一首并卸载旧资源，保持暂停，不自动起播
  const selectNextWhilePaused = async() => {
    const selection = playerState.playMusicInfo
    const next = await getNextPlayMusicInfo()
    // 等待期间用户可能已经切歌：只有仍是那首被删歌曲时才推进
    if (selection !== playerState.playMusicInfo) return
    if (!next) {
      // 没有下一首可推进：清空选择并卸载旧资源，避免之后按播放又恢复已删除歌曲
      if (!isTrialAutoCleanKeepSelection()) {
        setPlayMusicInfo(null, null)
        try {
          await setStop()
        } catch (err) {
          console.warn('stop after paused removal failed', err)
        }
      }
      return
    }
    resetRandomNextMusicInfo()
    // 稍后播放的歌曲直接成为选中项时，要像 playNext 一样把它从临时队列取出，避免播完后又重播
    if (next.isTempPlay) removeTempPlayList(0)
    setPlayMusicInfo(next.listId, next.musicInfo, next.isTempPlay)
    try {
      await setStop()
    } catch (err) {
      console.warn('stop after paused removal failed', err)
    }
  }
  const throttleListChange = throttleBackgroundTimer(() => {
    const isSkip = !changedListIds.has(playerState.playInfo.playerListId) && !changedListIds.has(playerState.playMusicInfo.listId)
    changedListIds.clear()
    if (isSkip) return

    const { playIndex } = updatePlayIndex()
    if (playIndex < 0 && playerState.playMusicInfo.musicInfo) { // 歌曲被移除
      if (!playerState.playMusicInfo.isTempPlay) {
        // 仅正在播放时自动续播；暂停中删除当前歌曲不应擅自开始播放下一首
        if (playerState.isPlay) {
          const selection = playerState.playMusicInfo
          void Promise.resolve(playNext(true)).then(() => {
            // playNext 未能切到新歌（列表被清空/队列耗尽）：停止并清空，避免继续播放已删除歌曲
            if (selection !== playerState.playMusicInfo) return
            if (isTrialAutoCleanKeepSelection()) return
            setPlayMusicInfo(null, null)
            void Promise.resolve(setStop()).catch((err) => {
              console.warn('stop after removed current song failed', err)
            })
          }).catch((err) => {
            console.warn('play next after removed current song failed', err)
          })
        } else void selectNextWhilePaused()
      }
    }
  }, 0)

  const handleListChange = (listIds: string[]) => {
    for (const id of listIds) {
      changedListIds.add(id)
    }
    throttleListChange()
  }

  const handleDownloadListChange = () => {
    handleListChange(['download'])
  }

  global.app_event.on('myListMusicUpdate', handleListChange)
  global.app_event.on('downloadListUpdate', handleDownloadListChange)
}
