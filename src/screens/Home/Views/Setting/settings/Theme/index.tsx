import { memo, useCallback } from 'react'
import { TouchableOpacity, View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import IsDynamicBg from './IsDynamicBg'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { createStyle } from '@/utils/tools'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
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
  const theme = useTheme()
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
    { id: 'light', label: t('setting_basic_theme_mode_light') },
    { id: 'dark', label: t('setting_basic_theme_mode_dark') },
    { id: 'system', label: t('setting_basic_theme_mode_system') },
  ]

  return (
    <SubTitle title={t('setting_basic_theme')}>
      <View style={{ ...styles.list, borderTopColor: theme['c-border-background'] }}>
        {modes.map(({ id, label }) => {
          const isActive = activeMode === id
          return (
            <TouchableOpacity
              key={id}
              activeOpacity={0.7}
              style={{ ...styles.item, borderBottomColor: theme['c-border-background'] }}
              onPress={() => { setMode(id) }}
            >
              <Text size={14} color={theme['c-font']}>{label}</Text>
              <Icon
                name={isActive ? 'checkbox-marked' : 'checkbox-blank-outline'}
                size={16}
                color={isActive ? theme['c-primary'] : theme['c-font-label']}
              />
            </TouchableOpacity>
          )
        })}
        <IsDynamicBg />
      </View>
    </SubTitle>
  )
})

const styles = createStyle({
  list: {
    borderTopWidth: 1,
  },
  item: {
    // 与其他设置行保持相同高度
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
  },
})
