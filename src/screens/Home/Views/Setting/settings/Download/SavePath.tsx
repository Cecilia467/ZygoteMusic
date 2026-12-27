import { memo, useCallback } from 'react'

import SubTitle from '../../components/SubTitle'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { toast } from '@/utils/tools'
import { useSettingValue } from '@/store/setting/hook'
import { selectDownloadFolder } from '@/core/download'

export default memo(() => {
  const t = useI18n()
  const savePath = useSettingValue('download.savePath')
  const displayPath = savePath && savePath.startsWith('pick:')
    ? t('setting_download_save_path_picked')
    : savePath

  const handleSelect = useCallback(() => {
    void selectDownloadFolder().then(path => {
      if (path) toast(t('download_select_folder_success'), 'long')
    }).catch((err: any) => {
      toast(t('download_failed_tip', { msg: err?.message ?? '' }), 'long')
    })
  }, [t])

  return (
    <SubTitle title={t('setting_download_save_path')}>
      <Text variant="muted" className="mb-1" selectable numberOfLines={3}>
        {displayPath || t('setting_download_save_path_empty')}
      </Text>
      <Text variant="muted" className="mb-3">
        {t('setting_download_save_path_tip')}
      </Text>
      <Button variant="outline" size="auto" className="self-start" onPress={handleSelect}>{t('setting_download_save_path_btn')}</Button>
    </SubTitle>
  )
})
