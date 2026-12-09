import { ScrollView, View } from 'react-native'
import Header from './Header'
import Main from './Main'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { Icon } from '@/components/common/Icon'
import { NAV_MENUS } from '@/config/constant'
import { useNavActiveId } from '@/store/common/hook'
import { useTheme } from '@/store/theme/hook'
import { setNavActiveId } from '@/core/common'
import { useI18n } from '@/lang'

// A visible destination strip replaces the upstream drawer navigation.
export default () => {
  const activeId = useNavActiveId()
  const theme = useTheme()
  const t = useI18n()
  return (
    <View className="flex-1 bg-background">
      <Header />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 14, gap: 8 }}>
        {NAV_MENUS.map(({ id, icon }) => {
          const active = id === activeId
          return (
            <Button key={id} variant={active ? 'default' : 'secondary'} className="h-11 gap-2 rounded-none px-4 shadow-none" accessibilityState={{ selected: active }} onPress={() => { setNavActiveId(id) }}>
              <Icon name={icon} size={16} color={active ? theme['c-app-background'] : theme['c-font-label']} />
              <Text className={active ? 'text-primary-foreground text-xs' : 'text-muted-foreground text-xs'}>{t(id)}</Text>
            </Button>
          )
        })}
      </ScrollView>
      <Main />
    </View>
  )
}
