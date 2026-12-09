import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import { memo } from 'react'
import { View } from 'react-native'
import { useSettingValue } from '@/store/setting/hook'


import CheckBoxItem from '../../components/CheckBoxItem'

export default memo(() => {
  const t = useI18n()
  const isEnable = useSettingValue('download.enable')
  const setEnable = (isEnable: boolean) => {
    requestAnimationFrame(() => {
      updateSetting({ 'download.enable': isEnable })
    })
  }

  return (
    <View style={styles.content}>
      <CheckBoxItem check={isEnable} onChange={setEnable} label={t('setting_download_enable')} />
    </View>
  )
})


const styles = createStyle({
  content: {
  },
})
