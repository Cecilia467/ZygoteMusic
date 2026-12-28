import { View, type TextStyle } from 'react-native'
import { Text } from '@/components/ui/text'
import StatusBar from '@/components/common/StatusBar'
import { type NAV_ID_Type } from '@/config/constant'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

export default function Header({ activeId }: { activeId: NAV_ID_Type }) {
  const t = useI18n()
  const theme = useTheme()
  return (
    <View
      className="border-b"
      style={{
        backgroundColor: theme['c-appbar'],
        borderBottomWidth: theme['b-header-border'],
        borderBottomColor: theme['c-appbar-border'],
      }}
    >
      <StatusBar />
      <View className="flex-row items-center px-4" style={{ height: theme['h-header'] }}>
        <Text
          accessibilityRole="header"
          className="flex-1"
          size={theme['s-header-title']}
          style={{ fontWeight: String(theme['w-header-title']) as TextStyle['fontWeight'], textAlign: theme['a-header-align'] as TextStyle['textAlign'] }}
        >{t(activeId)}</Text>
      </View>
    </View>
  )
}
