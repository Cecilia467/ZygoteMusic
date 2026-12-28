import { memo } from 'react'
import { View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { useThemeSeed } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { getThemePalette, THEME_STYLES, type ThemeStyle as ThemeStyleId } from '@/theme'
import SubTitle from '../../components/SubTitle'

const LABEL_KEYS = {
  translucent: 'setting_basic_theme_style_default',
  md3: 'setting_basic_theme_style_md3',
  md3e: 'setting_basic_theme_style_md3e',
  miuix: 'setting_basic_theme_style_miuix',
} as const satisfies Record<ThemeStyleId, string>

export default memo(() => {
  const t = useI18n()
  const activeStyle = useSettingValue('theme.style')
  const dynamicColor = useSettingValue('theme.dynamicColor')
  const dynamicColorSource = useSettingValue('theme.dynamicColorSource')
  const themeSeed = useThemeSeed()

  return (
    <SubTitle title={t('setting_basic_theme_style')}>
      <Text variant="muted" className="mb-3">{t('setting_basic_theme_style_tip')}</Text>
      <View className="flex-row gap-2" accessibilityRole="tablist">
        {THEME_STYLES.map(id => {
          const selected = activeStyle === id
          // 动态取色开启时预览跟随当前种子，否则预览与设置页选中的主题配色不一致。
          const palette = getThemePalette(id, false, dynamicColor ? themeSeed : null, dynamicColorSource)
          const surfaceColor = palette['c-surface'] === 'transparent' ? palette['c-content-background'] : palette['c-surface']
          return (
            <Button
              key={id}
              variant={selected ? 'default' : 'outline'}
              size="auto"
              className="min-w-0 flex-col gap-2 px-2 py-2.5"
              style={{ flex: 1 }}
              role="tab"
              accessibilityLabel={t(LABEL_KEYS[id])}
              accessibilityState={{ selected }}
              onPress={() => {
                updateSetting(id === 'translucent'
                  ? { 'theme.style': id }
                  : { 'theme.style': id, 'theme.dynamicBg': false })
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 3,
                  padding: 4,
                  borderRadius: palette['r-control'],
                  backgroundColor: palette['c-content-background'],
                  borderWidth: 1,
                  borderColor: palette['c-border-background'],
                }}
              >
                <View style={{ width: 9, height: 9, borderRadius: palette['r-control'], backgroundColor: palette['c-primary'] }} />
                <View style={{ width: 9, height: 9, borderRadius: palette['r-control'], backgroundColor: surfaceColor, borderWidth: 1, borderColor: palette['c-border-background'] }} />
              </View>
              <Text size={13} className="font-semibold">{t(LABEL_KEYS[id])}</Text>
            </Button>
          )
        })}
      </View>
    </SubTitle>
  )
})
