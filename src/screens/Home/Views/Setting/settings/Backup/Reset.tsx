import { memo, useCallback } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import ButtonPrimary from '@/components/common/ButtonPrimary'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import type { I18n } from '@/lang/i18n'
import { useTheme } from '@/store/theme/hook'
import { setFontSize, setLanguage, updateSetting } from '@/core/common'
import { setApiSource } from '@/core/apiSource'
import defaultSetting from '@/config/defaultSetting'
import settingState from '@/store/setting/state'
import { getTheme } from '@/theme/themes'
import { applyTheme } from '@/core/theme'
import { confirmDialog, createStyle, getDeviceLanguage, toast } from '@/utils/tools'

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()

  const resetAll = async() => {
    const isAgreePact = settingState.setting['common.isAgreePact']
    updateSetting({
      ...defaultSetting,
      'common.isAgreePact': isAgreePact,
    })
    setApiSource('')
    setFontSize(1)
    const deviceLanguage = (await getDeviceLanguage()).toLowerCase()
    const lang = global.i18n.availableLocales.includes(deviceLanguage as I18n['locale'])
      ? deviceLanguage as I18n['locale']
      : 'en_us'
    setLanguage(lang)
    void getTheme().then(applyTheme)
    toast(t('setting_backup_reset_success'))
  }

  const handleReset = useCallback(() => {
    void confirmDialog({
      title: t('setting_backup_reset'),
      message: t('setting_backup_reset_tip'),
      cancelButtonText: t('setting_backup_reset_cancel'),
      confirmButtonText: t('setting_backup_reset_confirm'),
    }).then(isConfirm => {
      if (isConfirm) void resetAll()
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])

  return (
    <SubTitle title={t('setting_backup_reset')}>
      <View style={styles.content}>
        <Text size={13} color={theme['c-font-label']}>{t('setting_backup_reset_tip')}</Text>
        <View style={styles.btn}>
          <ButtonPrimary variant="outline" onPress={handleReset}>
            {t('setting_backup_reset_confirm')}
          </ButtonPrimary>
        </View>
      </View>
    </SubTitle>
  )
})

const styles = createStyle({
  content: {
    paddingLeft: 0,
    paddingRight: 0,
  },
  btn: {
    marginTop: 12,
    flexDirection: 'row',
  },
})
