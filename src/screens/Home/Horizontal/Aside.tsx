import { ScrollView, View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useTheme } from '@/store/theme/hook'
import { NAV_MENUS } from '@/config/constant'
import { setNavActiveId } from '@/core/common'

export default () => {
  const theme = useTheme()
  const t = useI18n()
  const activeId = useNavActiveId()
  const statusBarHeight = useStatusbarHeight()
  return (
    <View className="w-[176px] border-r border-border bg-card" style={{ paddingTop: statusBarHeight }}>
      <View className="flex-row items-center gap-3 px-5 py-6">
        <Icon name="logo" size={20} />
        <Text className="text-xs font-semibold tracking-[2px]">ZYGOTE</Text>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 12, gap: 8 }} showsVerticalScrollIndicator={false}>
        {NAV_MENUS.map(({ id, icon }) => {
          const active = id === activeId
          return (
            <Button key={id} variant={active ? 'default' : 'ghost'} className="h-12 justify-start gap-3 rounded-none px-3" accessibilityState={{ selected: active }} onPress={() => { setNavActiveId(id) }}>
              <Icon name={icon} size={17} color={active ? theme['c-app-background'] : theme['c-font-label']} />
              <Text className={active ? 'text-primary-foreground text-xs' : 'text-muted-foreground text-xs'}>{t(id)}</Text>
            </Button>
          )
        })}
      </ScrollView>
      <Text className="px-5 py-4 text-[9px] tracking-[2px] text-muted-foreground">LISTEN / COLLECT</Text>
    </View>
  )
}
