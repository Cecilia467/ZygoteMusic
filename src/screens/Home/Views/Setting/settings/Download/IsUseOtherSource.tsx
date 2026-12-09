import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import { memo } from 'react'
import { View } from 'react-native'
import { useSettingValue } from '@/store/setting/hook'


import CheckBoxItem from '../../components/CheckBoxItem'

export default memo(() => {
  const t = useI18n()
  const isUseOtherSource = useSettingValue('download.isUseOtherSource')
  const setUseOtherSource = (isUseOtherSource: boolean) => {
    requestAnimationFrame(() => {
      updateSetting({ 'download.isUseOtherSource': isUseOtherSource })
    })
  }

  return (
    <View style={styles.content}>
      <CheckBoxItem
        check={isUseOtherSource}
        onChange={setUseOtherSource}
        label={t('setting_download_use_other_source')}
        helpDesc={t('setting_download_use_other_source_tip')} />
    </View>
  )
})


const styles = createStyle({
  content: {
  },
})
