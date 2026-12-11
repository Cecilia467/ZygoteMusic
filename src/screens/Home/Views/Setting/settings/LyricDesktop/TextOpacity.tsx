import { memo } from 'react'

import SliderSetting from './SliderSetting'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { setDesktopLyricAlpha } from '@/core/desktopLyric'
import { updateSetting } from '@/core/common'

export default memo(() => {
  const t = useI18n()
  const opacity = useSettingValue('desktopLyric.style.opacity')

  return (
    <SliderSetting
      title={t('setting_lyric_desktop_text_opacity')}
      value={opacity}
      minimumValue={10}
      maximumValue={100}
      step={2}
      onCommit={async value => {
        await setDesktopLyricAlpha(value)
        updateSetting({ 'desktopLyric.style.opacity': value })
      }}
    />
  )
})
