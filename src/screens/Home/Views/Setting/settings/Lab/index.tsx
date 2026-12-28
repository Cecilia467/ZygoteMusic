import { memo } from 'react'

import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'

import Section from '../../components/Section'
import CheckBoxItem from '../../components/CheckBoxItem'
import ThemeStyle from '../Basic/ThemeStyle'
import DynamicColor from '../Basic/DynamicColor'

export default memo(() => {
  const t = useI18n()
  const biliEnabled = useSettingValue('bili.enable')
  const themeSwitching = useSettingValue('theme.switch')

  return (
    <Section>
      <CheckBoxItem
        check={biliEnabled}
        label={t('setting_basic_bili_enable')}
        helpTitle={t('setting_basic_bili_enable')}
        helpDesc={t('setting_basic_bili_enable_tip')}
        onChange={enabled => { updateSetting({ 'bili.enable': enabled }) }}
      />
      <CheckBoxItem
        check={themeSwitching}
        label={t('setting_lab_theme_switch')}
        helpTitle={t('setting_lab_theme_switch')}
        helpDesc={t('setting_lab_theme_switch_tip')}
        onChange={enabled => { updateSetting({ 'theme.switch': enabled }) }}
      />
      {themeSwitching
        ? (
          <>
            <ThemeStyle />
            <DynamicColor />
          </>
          )
        : null}
    </Section>
  )
})
