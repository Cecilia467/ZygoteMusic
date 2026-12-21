import { setBgPic } from '@/core/common'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import commonState from '@/store/common/state'

// 复用播放、冷启动恢复时已解析的封面，避免每个页面重复向音源请求图片。
const syncArtwork = () => {
  const { id, pic } = playerState.musicInfo
  const next = settingState.setting['theme.dynamicBg'] && id && pic?.trim() ? pic : null
  if (commonState.bgPic !== next) setBgPic(next)
}

export default async(_setting: LX.AppSetting) => {
  syncArtwork()
  global.state_event.on('playerMusicInfoChanged', syncArtwork)
  global.state_event.on('configUpdated', keys => {
    if (keys.includes('theme.dynamicBg')) syncArtwork()
  })
}
