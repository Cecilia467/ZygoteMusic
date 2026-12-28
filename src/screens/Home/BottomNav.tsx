import { Pressable, StyleSheet, View, type TextStyle } from 'react-native'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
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

export default function BottomNav({ activeId }: { activeId: NAV_ID_Type }) {
  const t = useI18n()
  const theme = useTheme()
  const activeTab = HOME_TABS.find(tab => tab.id === activeId)?.id ?? 'nav_my'
  const showIcons = theme['s-nav-icon'] > 0
  const showLabels = theme['s-nav-label'] > 0
  const showIndicator = theme['c-nav-selected-bg'] !== 'transparent'

  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: theme['c-nav-bg'],
        borderTopWidth: theme['b-nav-border'],
        borderTopColor: theme['c-nav-border'],
        minHeight: theme['s-nav'],
      }}
    >
      {HOME_TABS.map(({ id, label }) => {
        const selected = id === activeTab
        const onPress = () => { setNavActiveId(id) }
        if (!showIcons) {
          // 默认（通透）主题保留原有文字式底栏；实验主题按各自导航栏规范渲染。
          return (
            <Button
              key={id}
              variant={selected ? 'secondary' : 'ghost'}
              className="h-auto min-h-12 flex-1 px-1 py-2"
              role="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={t(label)}
              onPress={onPress}
            >
              <Text className={selected ? 'text-center text-sm font-bold' : 'text-center text-sm text-muted-foreground'} style={styles.label}>{t(label)}</Text>
            </Button>
          )
        }
        const iconColor = selected ? theme['c-nav-selected-fg'] : theme['c-nav-unselected-fg']
        const labelColor = selected ? theme['c-font'] : theme['c-nav-unselected-fg']
        return (
          <Pressable
            key={id}
            role="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={t(label)}
            onPress={onPress}
            style={({ pressed }) => [{ flex: 1, minHeight: theme['s-nav'], alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.72 : 1 }]}
          >
            <View style={{ alignItems: 'center', justifyContent: 'center', gap: 4 }}>
              <View
                style={{
                  width: showIndicator ? 64 : theme['s-nav-icon'],
                  height: showIndicator ? 32 : theme['s-nav-icon'],
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {/*
                 * Mount the indicator only for the active tab. Reusing a
                 * transparent view and swapping its backgroundColor loses the
                 * large pill borderRadius on Android after a tab switch, so a
                 * newly selected tab rendered with square corners.
                 */}
                {selected && showIndicator ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      right: 0,
                      bottom: 0,
                      borderRadius: theme['r-nav-indicator'],
                      backgroundColor: theme['c-nav-selected-bg'],
                    }}
                  />
                ) : null}
                <Icon name={TAB_ICONS[id] ?? 'home'} rawSize={theme['s-nav-icon']} color={iconColor} />
              </View>
              {showLabels ? (
                <Text
                  size={theme['s-nav-label']}
                  color={labelColor}
                  style={{ fontWeight: String(theme['w-button']) as TextStyle['fontWeight'] }}
                >{t(label)}</Text>
              ) : null}
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  label: { flexShrink: 1 },
})
