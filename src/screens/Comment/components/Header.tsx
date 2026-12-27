import { memo } from 'react'
import { View } from 'react-native'

import { Text } from '@/components/ui/text'
import StatusBar from '@/components/common/StatusBar'
import { useI18n } from '@/lang'

export default memo(({ musicInfo }: {
  musicInfo: LX.Music.MusicInfo
}) => {
  const t = useI18n()

  return (
    <View className="border-b border-border bg-panel">
      <StatusBar />
      <View className="h-12 flex-row items-center px-4">
        <Text className="flex-1 text-center font-semibold" numberOfLines={1} size={16}>{t('comment_title', { name: musicInfo.name, singer: musicInfo.singer })}</Text>
      </View>
    </View>
  )
})
