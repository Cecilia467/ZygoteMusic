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

export default function PlayInfo({ isHome }: { isHome: boolean }) {
  const [autoUpdate, setAutoUpdate] = useState(true)
  const { maxPlayTimeStr, nowPlayTimeStr, progress, maxPlayTime } = useProgress(autoUpdate)
  const buffered = useBufferProgress()
  const allowProgressBarSeek = useSettingValue('common.allowProgressBarSeek')

  usePageVisible([COMPONENT_IDS.home], useCallback((visible) => {
    if (isHome) setAutoUpdate(visible)
  }, [isHome]))

  const Track = allowProgressBarSeek ? Progress : ProgressPlain

  return (
    <View>
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1"><Status autoUpdate={autoUpdate} /></View>
        <Text className="shrink-0 text-[10px] tabular-nums leading-4 text-muted-foreground">{nowPlayTimeStr} / {maxPlayTimeStr}</Text>
      </View>
      <Track progress={progress} duration={maxPlayTime} buffered={buffered} />
    </View>
  )
}
