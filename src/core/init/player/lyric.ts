import { init as initLyricPlayer, toggleTranslation, toggleRoma, play, pause, clearLyric, seek, setLyric, setPlaybackRate } from '@/core/lyric'
import { updateSetting } from '@/core/common'
import { onDesktopLyricPositionChange, showDesktopLyric, onLyricLinePlay, showRemoteLyric } from '@/core/desktopLyric'
import playerState from '@/store/player/state'
import { updateNowPlayingTitles } from '@/plugins/player/utils'
import { setLastLyric } from '@/core/player/playInfo'
import { reloadLyrics } from '@/core/player/player'
import settingState from '@/store/setting/state'

const updateRemoteLyric = async(lrc?: string) => {
  // 选择已清空（队列结束/停止）时原生可能仍发出空行事件，不能用空歌名覆盖通知标题
  if (!playerState.playMusicInfo.musicInfo) return
  // 空行（前奏/间奏或清空歌词）不应把通知标题写成空字符串；没有歌词时回退歌名
  let lyric: string | undefined
  if (lrc) lyric = lrc
  setLastLyric(lyric)
  if (lyric == null) {
    void updateNowPlayingTitles({
      title: playerState.musicInfo.name,
      artist: playerState.musicInfo.singer ?? '',
      album: playerState.musicInfo.album ?? '',
    })
  } else {
    void updateNowPlayingTitles({
      title: lyric,
      artist: `${playerState.musicInfo.name}${playerState.musicInfo.singer ? ` - ${playerState.musicInfo.singer}` : ''}`,
      album: playerState.musicInfo.album ?? '',
    })
  }
}

export default async(setting: LX.AppSetting) => {
  await initLyricPlayer()
  await Promise.all([
    setPlaybackRate(setting['player.playbackRate']),
    toggleTranslation(setting['player.isShowLyricTranslation']),
    toggleRoma(setting['player.isShowLyricRoma']),
  ])

  if (setting['desktopLyric.enable']) {
    showDesktopLyric().catch(() => {
      updateSetting({ 'desktopLyric.enable': false })
    })
  }
  if (setting['player.isShowBluetoothLyric']) {
    showRemoteLyric(true).catch(() => {
      updateSetting({ 'player.isShowBluetoothLyric': false })
      // 原生可能已经打开了发送开关，失败时回滚，避免继续发送歌词事件
      void showRemoteLyric(false).catch((err) => {
        console.warn('rollback remote lyric failed', err)
      })
    })
  }
  onDesktopLyricPositionChange(position => {
    updateSetting({
      'desktopLyric.position.x': position.x,
      'desktopLyric.position.y': position.y,
    })
  })
  onLyricLinePlay(({ text }) => {
    // 关闭蓝牙歌词后原生仍可能有在途事件，忽略之，避免把通知标题重新写成歌词
    if (!settingState.setting['player.isShowBluetoothLyric']) return
    if (!text && !playerState.isPlay) {
      void updateRemoteLyric()
    } else {
      void updateRemoteLyric(text)
    }
  })


  global.app_event.on('play', play)
  global.app_event.on('pause', pause)
  global.app_event.on('stop', pause)
  global.app_event.on('error', pause)
  global.app_event.on('setProgress', seek)
  global.app_event.on('lyricUpdated', setLyric)
  global.state_event.on('playMusicInfoChanged', clearLyric)
  global.state_event.on('configUpdated', (keys) => {
    // 简繁转换设置变化后重新获取/转换当前歌词（应用内与桌面歌词都立即生效）
    if (keys.includes('player.isS2t')) reloadLyrics()
  })
}
