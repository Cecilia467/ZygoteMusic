import { View } from 'react-native'
import { Text } from '@/components/ui/text'
import StatusBar from '@/components/common/StatusBar'
import { type NAV_ID_Type } from '@/config/constant'
import { getParentPage } from './getParentPage'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/common/Icon'
import { setNavActiveId } from '@/core/common'
import { useI18n } from '@/lang'
import { useStatusbarHeight } from '@/store/common/hook'

export default function Header({ activeId }: { activeId: NAV_ID_Type }) {
  const t = useI18n()
  const statusBarHeight = useStatusbarHeight()
  const parent = getParentPage(activeId)
  return (
    <View className="border-b border-border bg-background" style={{ paddingTop: statusBarHeight }}>
      <StatusBar />
      <View className="min-h-12 flex-row items-center px-4">
        <View className="shrink flex-row items-center gap-2">
          {parent ? (
            <Button variant="ghost" size="icon" className="size-11" accessibilityLabel={t(parent)} onPress={() => { setNavActiveId(parent) }}>
              <Icon name="back-2" rawSize={20} />
            </Button>
          ) : null}
          <Text accessibilityRole="header" className="shrink text-xl font-semibold">{t(activeId)}</Text>
        </View>
      </View>
    </View>
  )
}
