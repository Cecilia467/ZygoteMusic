import { memo } from 'react'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'

import Section from '../../components/Section'
import CheckBoxItem from '../../components/CheckBoxItem'
import ShareType from './ShareType'
import Language from './Language'
import FontSize from './FontSize'
import DrawerLayoutPosition from './DrawerLayoutPosition'
import IsStartupAutoPlay from './IsStartupAutoPlay'
import IsStartupPushPlayDetailScreen from './IsStartupPushPlayDetailScreen'
import IsAutoHidePlayBar from './IsAutoHidePlayBar'
import IsAllowProgressBarSeek from './IsAllowProgressBarSeek'
import IsAlwaysKeepStatusbarHeight from './IsAlwaysKeepStatusbarHeight'
import SafeArea from './SafeArea'
import ThemeStyle from './ThemeStyle'
import DynamicColor from './DynamicColor'

export default memo(() => {
  const t = useI18n()
  const dynamicBg = useSettingValue('theme.dynamicBg')
  const themeStyle = useSettingValue('theme.style')
  const supportsDynamicBg = themeStyle === 'translucent'
  return (
    <Section>
      <ThemeStyle />
      <CheckBoxItem
        check={supportsDynamicBg && dynamicBg}
        disabled={!supportsDynamicBg}
        label={t('setting_basic_theme_dynamic_bg')}
        helpDesc={t('setting_basic_theme_dynamic_bg_tip')}
        onChange={enabled => { updateSetting({ 'theme.dynamicBg': enabled }) }}
      />
      <DynamicColor />
      <IsStartupAutoPlay />
      <IsStartupPushPlayDetailScreen />
      <IsAutoHidePlayBar />
      <IsAllowProgressBarSeek />
      <IsAlwaysKeepStatusbarHeight />
      <SafeArea />
      <DrawerLayoutPosition />
      <ShareType />
      <Language />
      <FontSize />
    </Section>
  )
})
