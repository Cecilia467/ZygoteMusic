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

  return async() => {
    setButtons()
  }
}
