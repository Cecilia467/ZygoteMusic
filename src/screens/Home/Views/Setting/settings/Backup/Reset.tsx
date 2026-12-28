import { memo, useCallback } from 'react'

import SubTitle from '../../components/SubTitle'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import type { I18n } from '@/lang/i18n'
import { setFontSize, setLanguage, updateSetting } from '@/core/common'
import { setApiSource } from '@/core/apiSource'
import defaultSetting from '@/config/defaultSetting'
import settingState from '@/store/setting/state'
import { confirmDialog, getDeviceLanguage, toast } from '@/utils/tools'

export default memo(() => {
  const t = useI18n()

  const resetAll = async() => {
    const isAgreePact = settingState.setting['common.isAgreePact']
    updateSetting({
      ...defaultSetting,
      'common.isAgreePact': isAgreePact,
    })
    setApiSource('')
    setFontSize(1)
    let deviceLanguage = ''
    try {
      deviceLanguage = String(await getDeviceLanguage() ?? '').toLowerCase()
    } catch {}
    const lang = global.i18n.availableLocales.includes(deviceLanguage as I18n['locale'])
      ? deviceLanguage as I18n['locale']
      : 'en_us'
    setLanguage(lang)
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
      <Text variant="muted">{t('setting_backup_reset_tip')}</Text>
      <Button size="auto" variant="outline" className="mt-3 self-start" onPress={handleReset}>
        {t('setting_backup_reset_confirm')}
      </Button>
    </SubTitle>
  )
})
