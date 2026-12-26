import { memo } from 'react'
import { View } from 'react-native'

import { Icon } from '@/components/ui/icon'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { pop } from '@/navigation'
import StatusBar from '@/components/common/StatusBar'
import { useI18n } from '@/lang'
import commonState from '@/store/common/state'

export default memo(({ musicInfo }: {
  musicInfo: LX.Music.MusicInfo
}) => {
  const t = useI18n()

  const back = () => {
    void pop(commonState.componentIds.comment!)
  }

  return (
    <View className="border-b border-border bg-panel">
      <StatusBar />
      <View className="h-12 flex-row items-center px-4">
        <Button variant="ghost" size="icon" className="size-11" accessibilityLabel={t('back')} onPress={back}>
          <Icon name="chevron-left" rawSize={20} />
        </Button>
        <Text className="flex-1 text-center font-semibold" numberOfLines={1} size={16}>{t('comment_title', { name: musicInfo.name, singer: musicInfo.singer })}</Text>
        <View className="size-11" />
      </View>
    </View>
  )
})
