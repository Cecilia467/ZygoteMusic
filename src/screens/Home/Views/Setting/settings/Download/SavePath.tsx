import { memo, useCallback, useRef, useState } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import Button from '../../components/Button'
import ChoosePath, { type ChoosePathType } from '@/components/common/ChoosePath'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { createStyle, toast } from '@/utils/tools'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { selectDownloadFolder } from '@/core/download'
import { updateSetting } from '@/core/common'
import settingState from '@/store/setting/state'

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()
  const savePath = useSettingValue('download.savePath')
  const [isChoosing, setIsChoosing] = useState(false)
  const choosePathRef = useRef<ChoosePathType>(null)

  const handleSelect = useCallback(() => {
    if (settingState.setting['common.useSystemFileSelector']) {
      void selectDownloadFolder().then(path => {
        if (path) toast(t('download_select_folder_success'), 'long')
      }).catch((err: any) => {
        toast(t('download_failed_tip', { msg: err?.message ?? '' }), 'long')
      })
      return
    }

    const show = () => {
      choosePathRef.current?.show({
        title: t('setting_download_save_path'),
        dirOnly: true,
      })
    }
    if (isChoosing) show()
    else {
      setIsChoosing(true)
      requestAnimationFrame(show)
    }
  }, [t, isChoosing])

  const handleConfirm = useCallback((path: string) => {
    updateSetting({ 'download.savePath': path })
    toast(t('download_select_folder_success'), 'long')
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
      {isChoosing ? <ChoosePath ref={choosePathRef} onConfirm={handleConfirm} /> : null}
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
