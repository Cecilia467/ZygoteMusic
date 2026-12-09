import { memo, useCallback } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import IsDynamicBg from './IsDynamicBg'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { applyTheme } from '@/core/theme'
import { getTheme } from '@/theme/themes'

type ThemeMode = 'light' | 'dark' | 'system'

const THEME_IDS: Record<Exclude<ThemeMode, 'system'>, string> = {
  light: 'green',
  dark: 'black',
}

export default memo(() => {
  const t = useI18n()
  const isAutoTheme = useSettingValue('common.isAutoTheme')
  const themeId = useSettingValue('theme.id')

  const activeMode: ThemeMode = isAutoTheme
    ? 'system'
    : themeId === THEME_IDS.dark ? 'dark' : 'light'

  const setMode = useCallback((mode: ThemeMode) => {
    const isAuto = mode === 'system'
    updateSetting({
      'common.isAutoTheme': isAuto,
      'theme.id': mode === 'system' ? THEME_IDS.light : THEME_IDS[mode],
    })
    void getTheme().then(applyTheme)
  }, [])

  const modes: Array<{ id: ThemeMode, label: string }> = [
    { id: 'dark', label: t('setting_basic_theme_mode_dark') },
    { id: 'light', label: t('setting_basic_theme_mode_light') },
    { id: 'system', label: t('setting_basic_theme_mode_system') },
  ]

  return (
    <SubTitle title={t('setting_basic_theme')}>
      <View className="mb-2 flex-row flex-wrap gap-2">
        {modes.map(({ id, label }) => {
          const isActive = activeMode === id
          return (
            <Button
              key={id}
              variant="ghost"
              className="h-auto min-h-10 max-w-full rounded-none p-0"
              accessibilityState={{ selected: isActive }}
              onPress={() => { setMode(id) }}
            >
              <Badge
                variant={isActive ? 'default' : 'outline'}
                className={isActive ? 'min-h-10 shrink rounded-none px-3' : 'min-h-10 shrink rounded-none border-black/20 px-3 dark:border-white/25'}
              >
                <Text className="shrink text-sm">
                  {label}
                </Text>
              </Badge>
            </Button>
          )
        })}
      </View>
      <IsDynamicBg />
    </SubTitle>
  )
})
