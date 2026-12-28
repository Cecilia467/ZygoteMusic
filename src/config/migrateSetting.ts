import { compareVer } from '@/utils'

const getMajorMinor = (version: unknown): [number, number] | null => {
  const match = /^\s*v?(\d+)\.(\d+)/i.exec(String(version ?? ''))
  return match ? [Number(match[1]), Number(match[2])] : null
}

// Settings before v2 used the old nested structure. A 2.0.0 pre-release
// (2.0.0-dev.8 / -alpha / -beta) already used the new flat keys, so comparing
// it with `< 2.0` via semver (where a pre-release sorts before 2.0.0) wrongly
// ran the v1 mapping and overwrote new keys with undefined.
const isV1Setting = (version: unknown): boolean => {
  const majorMinor = getMajorMinor(version)
  if (majorMinor) return majorMinor[0] < 2
  return compareVer(String(version ?? ''), '2.0') < 0
}

export default (setting: any): Partial<LX.AppSetting> => {
  setting = { ...setting }

  const assign = (key: keyof LX.AppSetting, value: any) => {
    // Never overwrite an existing new-format key with an absent old value.
    if (value !== undefined) setting[key] = value
  }

  // 迁移 v1 之前的配置
  if (isV1Setting(setting.version)) {
    assign('player.startupAutoPlay', setting.startupAutoPlay)
    assign('player.togglePlayMethod', setting.player?.togglePlayMethod)
    assign('player.isSavePlayTime', setting.player?.isSavePlayTime)
    assign('player.cacheSize', setting.player?.cacheSize)
    assign('player.timeoutExit', setting.player?.timeoutExit)
    assign('player.timeoutExitPlayed', setting.player?.timeoutExitPlayed)
    assign('player.isHandleAudioFocus', setting.player?.isHandleAudioFocus)
    assign('player.isShowLyricTranslation', setting.player?.isShowLyricTranslation)
    assign('player.isShowLyricRoma', setting.player?.isShowLyricRoma)
    assign('player.isShowNotificationImage', setting.player?.isShowNotificationImage)
    assign('player.isS2t', setting.player?.isS2t)
    // 播放页歌词字号现在的键名是 vertical/horizontal，旧版的 portrait/landscape 不再被读取
    assign('playDetail.vertical.style.lrcFontSize', setting.player?.portrait?.style?.lrcFontSize)
    assign('playDetail.horizontal.style.lrcFontSize', setting.player?.landscape?.style?.lrcFontSize)
    assign('desktopLyric.enable', setting.desktopLyric?.enable)
    assign('desktopLyric.isLock', setting.desktopLyric?.isLock)
    assign('desktopLyric.width', setting.desktopLyric?.width)
    assign('desktopLyric.maxLineNum', setting.desktopLyric?.maxLineNum)
    assign('desktopLyric.isSingleLine', setting.desktopLyric?.isSingleLine)
    assign('desktopLyric.showToggleAnima', setting.desktopLyric?.showToggleAnima)
    assign('desktopLyric.position.x', setting.desktopLyric?.position?.x)
    assign('desktopLyric.position.y', setting.desktopLyric?.position?.y)
    assign('desktopLyric.textPosition.x', setting.desktopLyric?.textPosition?.x)
    assign('desktopLyric.textPosition.y', setting.desktopLyric?.textPosition?.y)
    assign('desktopLyric.style.fontSize', setting.desktopLyric?.style?.fontSize)
    assign('desktopLyric.style.opacity', setting.desktopLyric?.style?.opacity)
    assign('list.isClickPlayList', setting.list?.isClickPlayList)
    assign('list.isShowSource', setting.list?.isShowSource)
    assign('list.isSaveScrollLocation', setting.list?.isSaveScrollLocation)
    assign('list.addMusicLocationType', setting.list?.addMusicLocationType)
    assign('common.isAutoTheme', setting.isAutoTheme)
    assign('common.langId', setting.langId)
    assign('common.apiSource', setting.apiSource)
    assign('common.shareType', setting.shareType)
    assign('common.isAgreePact', setting.isAgreePact)
    assign('theme.id', setting.themeId)
  }
  const majorMinor = getMajorMinor(setting.version)
  if (majorMinor && majorMinor[0] === 2 && majorMinor[1] === 0) {
    if (setting['player.isEnableAudioOffload']) setting['player.isEnableAudioOffload'] = false
  }

  return setting
}
