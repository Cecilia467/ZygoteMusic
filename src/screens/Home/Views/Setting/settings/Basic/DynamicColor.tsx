import { memo } from 'react'
import { Platform } from 'react-native'

import { Text } from '@/components/ui/text'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import CheckBoxItem from '../../components/CheckBoxItem'
import OptionItem from '../../components/OptionItem'
import SubTitle from '../../components/SubTitle'

export default memo(() => {
  const t = useI18n()
  const style = useSettingValue('theme.style')
  const enabled = useSettingValue('theme.dynamicColor')
  const source = useSettingValue('theme.dynamicColorSource')
  const isAndroid = Platform.OS === 'android'
  // 封面/系统取色依赖 Android 原生 ColorModule，其他平台即使勾选也不会生效。
  const supports = isAndroid && (style === 'md3' || style === 'md3e')
  const helpDesc = isAndroid
    ? t('setting_basic_theme_dynamic_color_tip')
    : `${t('setting_basic_theme_dynamic_color_tip')} ${t('setting_basic_theme_dynamic_color_source_tip')}`
  return (
    <>
      <CheckBoxItem
        check={supports && enabled}
        disabled={!supports}
        label={t('setting_basic_theme_dynamic_color')}
        helpDesc={helpDesc}
        onChange={value => { updateSetting({ 'theme.dynamicColor': value }) }}
      />
      {!isAndroid
        ? <Text variant="muted" className="mb-2 text-xs leading-5">{t('setting_basic_theme_dynamic_color_source_tip')}</Text>
        : null}
      {supports && enabled
        ? (
          <SubTitle title={t('setting_basic_theme_dynamic_color_source')}>
            <Text variant="muted" className="mb-2 text-xs leading-5">{t('setting_basic_theme_dynamic_color_source_tip')}</Text>
            <OptionItem check={source === 'cover'} label={t('setting_basic_theme_dynamic_color_source_cover')} onChange={() => { updateSetting({ 'theme.dynamicColorSource': 'cover' }) }} need />
            <OptionItem check={source === 'system'} label={t('setting_basic_theme_dynamic_color_source_system')} onChange={() => { updateSetting({ 'theme.dynamicColorSource': 'system' }) }} need />
          </SubTitle>
          )
        : null}
    </>
  )
})
