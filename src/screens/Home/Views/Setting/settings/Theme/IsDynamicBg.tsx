import { memo } from 'react'

import CheckBoxItem from '../../components/CheckBoxItem'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import { useSettingValue } from '@/store/setting/hook'

export default memo(() => {
  const t = useI18n()
  const isDynamicBg = useSettingValue('theme.dynamicBg')
  const setIsDynamicBg = (isDynamicBg: boolean) => {
    updateSetting({ 'theme.dynamicBg': isDynamicBg })
  }

  return (
    <CheckBoxItem check={isDynamicBg} label={t('setting_basic_theme_dynamic_bg')} onChange={setIsDynamicBg} />
  )
})
