import { memo, useCallback } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import Button from '../../components/Button'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { createStyle, toast } from '@/utils/tools'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { selectDownloadFolder } from '@/core/download'

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()
  const savePath = useSettingValue('download.savePath')

  const handleSelect = useCallback(() => {
    void selectDownloadFolder().then(path => {
      if (path) toast(t('download_select_folder_success'), 'long')
    }).catch((err: any) => {
      toast(t('download_failed_tip', { msg: err?.message ?? '' }), 'long')
    })
  }, [t])

  return (
    <SubTitle title={t('setting_download_save_path')}>
      <Text style={styles.path} size={12} color={theme['c-font-label']} selectable numberOfLines={3}>
        {savePath || t('setting_download_save_path_empty')}
      </Text>
      <Text style={styles.tip} size={12} color={theme['c-font-label']}>
        {t('setting_download_save_path_tip')}
      </Text>
      <View style={styles.btn}>
        <Button variant="outline" onPress={handleSelect}>{t('setting_download_save_path_btn')}</Button>
      </View>
    </SubTitle>
  )
})

const styles = createStyle({
  path: {
    marginBottom: 5,
  },
  tip: {
    marginBottom: 10,
  },
  btn: {
    flexDirection: 'row',
    marginBottom: 5,
  },
})
