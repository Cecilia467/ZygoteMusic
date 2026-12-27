import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { memo } from 'react'
import { useSettingValue } from '@/store/setting/hook'


import CheckBoxItem from '../../components/CheckBoxItem'

export default memo(() => {
  const t = useI18n()
  const isSkipExistFile = useSettingValue('download.skipExistFile')
  const setSkipExistFile = (isSkipExistFile: boolean) => {
    requestAnimationFrame(() => {
      updateSetting({ 'download.skipExistFile': isSkipExistFile })
    })
  }

  return <CheckBoxItem check={isSkipExistFile} onChange={setSkipExistFile} label={t('setting_download_skip_exist_file')} />
})
