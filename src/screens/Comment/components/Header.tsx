import { memo } from 'react'
import { View, type TextStyle } from 'react-native'

import { Text } from '@/components/ui/text'
import StatusBar from '@/components/common/StatusBar'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

export default memo(({ musicInfo }: {
  musicInfo: LX.Music.MusicInfo
}) => {
  const t = useI18n()
  const theme = useTheme()

  return (
    <View style={{ backgroundColor: theme['c-appbar'], borderBottomWidth: theme['b-header-border'], borderBottomColor: theme['c-appbar-border'] }}>
      <StatusBar />
      <View className="flex-row items-center px-4" style={{ height: theme['h-header'] }}>
        <Text
          className="flex-1 text-center"
          numberOfLines={1}
          size={theme['s-header-title']}
          style={{ fontWeight: String(theme['w-header-title']) as TextStyle['fontWeight'] }}
        >{t('comment_title', { name: musicInfo.name, singer: musicInfo.singer })}</Text>
      </View>
    </View>
  )
})
