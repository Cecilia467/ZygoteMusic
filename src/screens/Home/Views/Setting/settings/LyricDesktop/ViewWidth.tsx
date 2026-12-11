import { memo } from 'react'

import SliderSetting from './SliderSetting'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { setDesktopLyricWidth } from '@/core/desktopLyric'
import { updateSetting } from '@/core/common'

export default memo(() => {
  const t = useI18n()
  const width = useSettingValue('desktopLyric.width')

  return (
    <SliderSetting
      title={t('setting_lyric_desktop_view_width')}
      value={width}
      minimumValue={10}
      maximumValue={100}
      step={1}
      onCommit={async value => {
        await setDesktopLyricWidth(value)
        updateSetting({ 'desktopLyric.width': value })
      }}
    />
  )
})
