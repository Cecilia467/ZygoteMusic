import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/common/Icon'
import { Text } from '@/components/ui/text'
import StatusBar from '@/components/common/StatusBar'
import { useI18n } from '@/lang'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useTheme } from '@/store/theme/hook'
import { setNavActiveId } from '@/core/common'
import SearchTypeSelector from '@/screens/Home/Views/Search/SearchTypeSelector'

export default () => {
  const theme = useTheme()
  const id = useNavActiveId()
  const t = useI18n()
  const statusBarHeight = useStatusbarHeight()
  return (
    <View style={{ paddingTop: statusBarHeight }} className="bg-background">
      <StatusBar />
      <View className="flex-row items-center justify-between px-6 pb-3 pt-4">
        <View className="flex-row items-center gap-2">
          <Icon name="logo" size={16} color={theme['c-font-label']} />
          <Text className="text-[10px] font-semibold tracking-[3px] text-muted-foreground">ZYGOTE / MUSIC</Text>
        </View>
        <Button variant="ghost" size="icon" className="h-10 w-10" accessibilityLabel={t('nav_setting')} onPress={() => { setNavActiveId('nav_setting') }}>
          <Icon name="setting" size={18} color={theme['c-font-label']} />
        </Button>
      </View>
      <View className="min-h-16 flex-row items-center justify-between gap-3 px-6 pb-5">
        <Text accessibilityRole="header" className="flex-1 text-[32px] font-semibold leading-[40px] tracking-tight">{t(id)}</Text>
        {id === 'nav_search' ? <SearchTypeSelector /> : <Text className="text-[10px] tracking-[2px] text-muted-foreground">LISTEN / COLLECT</Text>}
      </View>
    </View>
  )
}
