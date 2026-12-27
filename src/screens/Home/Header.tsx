import { View } from 'react-native'
import { Text } from '@/components/ui/text'
import StatusBar from '@/components/common/StatusBar'
import { type NAV_ID_Type } from '@/config/constant'
import { useI18n } from '@/lang'

export default function Header({ activeId }: { activeId: NAV_ID_Type }) {
  const t = useI18n()
  // bg-panel is transparent in artwork/translucent mode (wallpaper shows through)
  // and the solid page colour in normal mode. The opaque page root behind it
  // prevents the old "see-through gap" while keeping the bar itself translucent.
  return (
    <View className="border-b border-border bg-panel">
      <StatusBar />
      <View className="h-12 flex-row items-center px-4">
        <Text accessibilityRole="header" className="shrink text-xl font-semibold">{t(activeId)}</Text>
      </View>
    </View>
  )
}
