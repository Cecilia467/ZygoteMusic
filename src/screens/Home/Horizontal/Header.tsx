import { View } from 'react-native'
import { Text } from '@/components/ui/text'
import SearchTypeSelector from '@/screens/Home/Views/Search/SearchTypeSelector'
import { useI18n } from '@/lang'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'

export default () => {
  const id = useNavActiveId()
  const t = useI18n()
  const statusBarHeight = useStatusbarHeight()
  return (
    <View className="bg-background" style={{ paddingTop: statusBarHeight }}>
      <View className="min-h-[78px] flex-row items-center justify-between gap-4 px-6 py-3">
        <View>
          <Text className="mb-1 text-[9px] tracking-[3px] text-muted-foreground">YOUR LISTENING SPACE</Text>
          <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">{t(id)}</Text>
        </View>
        {id === 'nav_search' ? <SearchTypeSelector /> : null}
      </View>
    </View>
  )
}
