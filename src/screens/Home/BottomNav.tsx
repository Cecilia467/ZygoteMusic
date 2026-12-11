import { StyleSheet, View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { HOME_TABS, type NAV_ID_Type } from '@/config/constant'
import { setNavActiveId } from '@/core/common'
import { useI18n } from '@/lang'

export default function BottomNav({ activeId }: { activeId: NAV_ID_Type }) {
  const t = useI18n()
  const activeTab = HOME_TABS.find(tab => tab.id === activeId)?.id ?? 'nav_my'

  return (
    <View className="flex-row border-t border-border bg-background">
      {HOME_TABS.map(({ id, label }) => {
        const selected = id === activeTab
        return (
          <Button
            key={id}
            variant={selected ? 'secondary' : 'ghost'}
            className="h-auto min-h-12 flex-1 px-1 py-2"
            role="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={t(label)}
            onPress={() => { setNavActiveId(id) }}
          >
            <Text className={selected ? 'text-center text-sm font-bold' : 'text-center text-sm text-muted-foreground'} style={styles.label}>{t(label)}</Text>
          </Button>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  label: { flexShrink: 1 },
})
