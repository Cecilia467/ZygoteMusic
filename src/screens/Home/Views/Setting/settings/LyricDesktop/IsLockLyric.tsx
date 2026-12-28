import { memo } from 'react'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'


import CheckBoxItem from '../../components/CheckBoxItem'
import { toggleDesktopLyricLock } from '@/core/desktopLyric'
import { updateSetting } from '@/core/common'

export default memo(() => {
  const t = useI18n()
  const isLock = useSettingValue('desktopLyric.isLock')
  const setLock = (isLock: boolean) => {
    void toggleDesktopLyricLock(isLock).then(() => {
      updateSetting({ 'desktopLyric.isLock': isLock })
    }).catch((err) => {
      console.warn('toggle desktop lyric lock failed', err)
    })
  }

  return <CheckBoxItem check={isLock} onChange={setLock} label={t('setting_lyric_desktop_lock')} />
})
