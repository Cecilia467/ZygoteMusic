import { setBgPic } from '@/core/common'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import commonState from '@/store/common/state'
import { resolveThemeStyle } from '@/theme/switch'

// 复用播放、冷启动恢复时已解析的封面，避免每个页面重复向音源请求图片。
const syncArtwork = () => {
  const { id, pic } = playerState.musicInfo
  // 动态封面只属于默认（通透）主题；切到 MD3 / MD3E / MIUIx 时立即撤下封面。
  const enabled = resolveThemeStyle(settingState.setting['theme.style'], settingState.setting['theme.switch'] ?? true) === 'translucent' && settingState.setting['theme.dynamicBg']
  const next = enabled && id && pic?.trim() ? pic : null
  if (commonState.bgPic !== next) setBgPic(next)
}

export default async(_setting: LX.AppSetting) => {
  syncArtwork()
  global.state_event.on('playerMusicInfoChanged', syncArtwork)
  global.state_event.on('configUpdated', keys => {
    if (keys.includes('theme.dynamicBg') || keys.includes('theme.style') || keys.includes('theme.switch')) syncArtwork()
  })
}
