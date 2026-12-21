import { View } from 'react-native'
import Progress from '@/components/player/ProgressBar'
import { Text } from '@/components/ui/text'
import { useProgress, useStatusText } from '@/store/player/hook'
import { useBufferProgress } from '@/plugins/player'

export default function PlayInfo() {
  const { maxPlayTimeStr, nowPlayTimeStr, progress, maxPlayTime } = useProgress()
  const buffered = useBufferProgress()
  const statusText = useStatusText()

  return (
    <View>
      <Progress progress={progress} duration={maxPlayTime} buffered={buffered} />
      <View className="flex-row items-center gap-3">
        <Text className="text-xs tabular-nums text-muted-foreground">{nowPlayTimeStr}</Text>
        <Text className="min-w-0 flex-1 text-center text-xs text-muted-foreground" numberOfLines={1}>{statusText}</Text>
        <Text className="text-xs tabular-nums text-muted-foreground">{maxPlayTimeStr}</Text>
      </View>
    </View>
  )
}
