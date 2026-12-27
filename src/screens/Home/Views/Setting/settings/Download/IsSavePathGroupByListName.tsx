import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { memo } from 'react'
import { useSettingValue } from '@/store/setting/hook'


import CheckBoxItem from '../../components/CheckBoxItem'

export default memo(() => {
  const t = useI18n()
  const isSavePathGroupByListName = useSettingValue('download.isSavePathGroupByListName')
  const setSavePathGroupByListName = (isSavePathGroupByListName: boolean) => {
    requestAnimationFrame(() => {
      updateSetting({ 'download.isSavePathGroupByListName': isSavePathGroupByListName })
    })
  }

  return <CheckBoxItem check={isSavePathGroupByListName} onChange={setSavePathGroupByListName} label={t('setting_download_save_group_list_name')} />
})
