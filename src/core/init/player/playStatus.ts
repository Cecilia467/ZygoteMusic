import { updateMetaData } from '@/plugins/player'
import playerState from '@/store/player/state'

export default () => {
  const buttons = {
    play: false,
  }
  const setButtons = () => {
    if (!playerState.playMusicInfo.musicInfo) return
    void updateMetaData(playerState.musicInfo, playerState.isPlay)
  }

  const handlePlay = () => {
    if (buttons.play) return
    buttons.play = true
    setButtons()
  }
  const handlePause = () => {
    if (!buttons.play) return
    buttons.play = false
    setButtons()
  }
  const handleSetPlayInfo = () => {
    if (!playerState.playMusicInfo.musicInfo) return
    // 暂停状态下切歌不会触发 play/pause 翻转，通知栏会一直停在上一首；这里主动刷新为新歌信息
    if (playerState.isPlay) return
    void updateMetaData(playerState.musicInfo, false, true)
  }
  global.app_event.on('play', handlePlay)
  global.app_event.on('pause', handlePause)
  global.app_event.on('stop', handlePause)
  global.app_event.on('musicToggled', handleSetPlayInfo)
  // 通知栏封面开关切换后立即刷新当前歌曲元数据
  global.state_event?.on('configUpdated', (keys: Array<keyof LX.AppSetting>) => {
    if (!keys.includes('player.isShowNotificationImage')) return
    if (!playerState.playMusicInfo.musicInfo) return
    void updateMetaData(playerState.musicInfo, playerState.isPlay, true)
  })

  return async() => {
    setButtons()
  }
}
