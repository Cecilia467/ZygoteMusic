import { memo } from 'react'

import SliderSetting from './SliderSetting'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { setDesktopLyricMaxLineNum } from '@/core/desktopLyric'
import { updateSetting } from '@/core/common'

export default memo(() => {
  const t = useI18n()
  const maxLineNum = useSettingValue('desktopLyric.maxLineNum')

  return (
    <SliderSetting
      title={t('setting_lyric_desktop_maxlineNum')}
      value={maxLineNum}
      minimumValue={1}
      maximumValue={8}
      step={1}
      onCommit={async value => {
        await setDesktopLyricMaxLineNum(value)
        updateSetting({ 'desktopLyric.maxLineNum': value })
      }}
    />
  )
})
