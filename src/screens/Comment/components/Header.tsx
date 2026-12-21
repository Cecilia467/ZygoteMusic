import { memo } from 'react'
import { View } from 'react-native'

import { Icon } from '@/components/ui/icon'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { pop } from '@/navigation'
import StatusBar from '@/components/common/StatusBar'
import { useI18n } from '@/lang'
import { HEADER_HEIGHT as _HEADER_HEIGHT } from '@/config/constant'
import { scaleSizeH } from '@/utils/pixelRatio'
import commonState from '@/store/common/state'

const HEADER_HEIGHT = scaleSizeH(_HEADER_HEIGHT)

export default memo(({ musicInfo }: {
  musicInfo: LX.Music.MusicInfo
}) => {
  const t = useI18n()

  const back = () => {
    void pop(commonState.componentIds.comment!)
  }

  return (
    <View style={{ height: HEADER_HEIGHT }}>
      <StatusBar />
      <View className="h-full flex-row items-center border-b border-border bg-panel" style={{ paddingRight: HEADER_HEIGHT }}>
        <Button variant="ghost" size="icon" className="h-full" accessibilityLabel={t('back')} onPress={back} style={{ width: HEADER_HEIGHT }}>
          <Icon name="chevron-left" size={18} />
        </Button>
        <Text className="flex-1 text-center font-semibold" numberOfLines={1} size={16}>{t('comment_title', { name: musicInfo.name, singer: musicInfo.singer })}</Text>
      </View>
    </View>
  )
})
