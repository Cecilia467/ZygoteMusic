import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/common/Icon'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { useNavActiveId } from '@/store/common/hook'
import { useTheme } from '@/store/theme/hook'
import { setNavActiveId } from '@/core/common'

export default () => {
  const theme = useTheme()
  const id = useNavActiveId()
  const t = useI18n()

  return (
    <View className="h-16 flex-row items-center gap-3 px-6">
      <Icon name="logo" size={20} color={theme['c-font-label']} />
      <Text accessibilityRole="header" numberOfLines={1} className="flex-1 text-2xl font-semibold leading-8 tracking-tight">{t(id)}</Text>
      <Button variant="ghost" size="icon" className="h-10 w-10" accessibilityLabel={t('nav_setting')} onPress={() => { setNavActiveId('nav_setting') }}>
        <Icon name="setting" size={18} color={theme['c-font-label']} />
      </Button>
    </View>
  )
}
