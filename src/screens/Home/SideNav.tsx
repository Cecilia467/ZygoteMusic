import { StyleSheet, View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { Icon } from '@/components/ui/icon'
import { HOME_TABS, type NAV_ID_Type } from '@/config/constant'
import { setNavActiveId } from '@/core/common'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

const TAB_ICONS: Record<string, string> = {
  nav_search: 'home',
  nav_top: 'leaderboard',
  nav_songlist: 'playlist',
  nav_my: 'user',
}

/**
 * Tablet / desktop navigation rail. Replaces the phone bottom tabs so the page
 * gets the full height and the app reads like a desktop music player.
 */
export default function SideNav({ activeId }: { activeId: NAV_ID_Type }) {
  const t = useI18n()
  const theme = useTheme()
  const activeTab = HOME_TABS.find(tab => tab.id === activeId)?.id ?? 'nav_my'

  return (
    <View className="border-r" style={[styles.rail, { backgroundColor: theme['c-appbar'], borderRightColor: theme['c-appbar-border'], borderRightWidth: theme['b-header-border'] }]}>
      {HOME_TABS.map(({ id, label }) => {
        const selected = id === activeTab
        return (
          <Button
            key={id}
            variant={selected ? 'secondary' : 'ghost'}
            size={null}
            className="h-auto min-h-12 w-full flex-row items-center justify-start gap-3 px-4 py-2.5"
            style={styles.item}
            role="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={t(label)}
            onPress={() => { setNavActiveId(id) }}
          >
            <Icon name={TAB_ICONS[id] ?? 'home'} rawSize={theme['s-nav-icon'] || 20} />
            <Text className={selected ? 'shrink text-sm font-bold' : 'shrink text-sm text-muted-foreground'}>{t(label)}</Text>
          </Button>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  rail: {
    width: 176,
    flexShrink: 0,
    paddingTop: 8,
    paddingLeft: 8,
    paddingRight: 8,
  },
  item: {
    marginBottom: 4,
  },
})
