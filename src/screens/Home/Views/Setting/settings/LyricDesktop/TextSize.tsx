import { memo } from 'react'

import SliderSetting from './SliderSetting'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { setDesktopLyricTextSize } from '@/core/desktopLyric'
import { updateSetting } from '@/core/common'

export default memo(() => {
  const t = useI18n()
  const fontSize = useSettingValue('desktopLyric.style.fontSize')

  return (
    <SliderSetting
      title={t('setting_lyric_desktop_text_size')}
      value={fontSize}
      minimumValue={100}
      maximumValue={500}
      step={2}
      onCommit={async value => {
        await setDesktopLyricTextSize(value)
        updateSetting({ 'desktopLyric.style.fontSize': value })
      }}
    />
  )
})
