import { memo } from 'react'

import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'

import Section from '../../components/Section'
import CheckBoxItem from '../../components/CheckBoxItem'
import Source from '../Basic/Source'
import BiliCookie from '../Basic/BiliCookie'

export default memo(() => {
  const t = useI18n()
  const biliEnabled = useSettingValue('bili.enable')
  return (
    <Section>
      <CheckBoxItem
        check={biliEnabled}
        label={t('setting_basic_bili_enable')}
        helpTitle={t('setting_basic_bili_enable')}
        helpDesc={t('setting_basic_bili_enable_tip')}
        onChange={enabled => { updateSetting({ 'bili.enable': enabled }) }}
      />
      {biliEnabled ? <BiliCookie /> : null}
      <Source />
    </Section>
  )
})
