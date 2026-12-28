import { useCallback, useState } from 'react'
import { View } from 'react-native'
import Progress, { ProgressPlain } from '@/components/player/Progress'
import { Text } from '@/components/ui/text'
import Status from './Status'
import { useProgress } from '@/store/player/hook'
import { COMPONENT_IDS } from '@/config/constant'
import { usePageVisible } from '@/store/common/hook'
import { useBufferProgress } from '@/plugins/player'
import { useSettingValue } from '@/store/setting/hook'
import { useWindowSize } from '@/utils/hooks'
import { useTheme } from '@/store/theme/hook'

export default function PlayInfo({ isHome }: { isHome: boolean }) {
  const [autoUpdate, setAutoUpdate] = useState(true)
  const { maxPlayTimeStr, nowPlayTimeStr, progress, maxPlayTime } = useProgress(autoUpdate)
  const buffered = useBufferProgress()
  const allowProgressBarSeek = useSettingValue('common.allowProgressBarSeek')
  const { width } = useWindowSize()
  // At 320-360px the fixed-width time label squeezes the lyric/status line to
  // only a few characters. Drop the time label there (it is still shown in the
  // play detail screen) so the status keeps the available width.
  const hideTime = width > 0 && width < 360
  const theme = useTheme()

  usePageVisible([COMPONENT_IDS.home], useCallback((visible) => {
    if (isHome) setAutoUpdate(visible)
  }, [isHome]))

  const Track = allowProgressBarSeek ? Progress : ProgressPlain

  return (
    <View>
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1"><Status autoUpdate={autoUpdate} /></View>
        {hideTime ? null : <Text className="shrink-0 tabular-nums" color={theme['c-font-label']} size={theme['s-player-meta']} numberOfLines={1}>{nowPlayTimeStr} / {maxPlayTimeStr}</Text>}
      </View>
      <Track progress={progress} duration={maxPlayTime} buffered={buffered} />
    </View>
  )
}
