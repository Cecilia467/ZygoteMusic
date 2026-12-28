import { memo, useState, useEffect } from 'react'

import SubTitle from '../../components/SubTitle'
import { Button } from '@/components/ui/button'
import { toast, resetNotificationPermissionCheck, confirmDialog, resetIgnoringBatteryOptimizationCheck } from '@/utils/tools'
import { getAppCacheSize, clearAppCache } from '@/utils/nativeModules/cache'
import { getCacheSize, clearCache } from '@/plugins/player/utils'
import { sizeFormate } from '@/utils'
import { useI18n } from '@/lang'
import { Text } from '@/components/ui/text'
import { clearMusicUrl } from '@/utils/data'
import { log } from '@/utils/log'

export default memo(() => {
  const t = useI18n()
  const [cleaning, setCleaning] = useState(false)
  const [cacheSize, setCacheSize] = useState<string | null>(null)

  const handleGetAppCacheSize = () => {
    void Promise.all([getAppCacheSize(), getCacheSize()]).then(([size, size2]) => {
      const count = size + size2
      setCacheSize(sizeFormate(count))
    }).catch((err) => {
      log.error(err)
      // Let the clear button stay usable even when the size query fails.
      setCacheSize('0 B')
      toast(t('list_remove_cache_fail_tip', { msg: String(err?.message ?? err) }))
    })
  }

  const handleCleanCache = () => {
    if (cleaning) return
    void confirmDialog({
      title: t('setting_other_cache_clear_btn'),
      message: t('confirm_tip'),
      confirmButtonText: t('list_remove_tip_button'),
    }).then(confirm => {
      if (!confirm) return
      setCleaning(true)
      void Promise.all([
        clearAppCache(),
        clearCache(),
        clearMusicUrl(),
        resetNotificationPermissionCheck(),
        resetIgnoringBatteryOptimizationCheck(),
      ]).then(() => {
        toast(t('setting_other_cache_clear_success_tip'))
      }).catch((err) => {
        log.error(err)
        toast(t('list_remove_cache_fail_tip', { msg: String(err?.message ?? err) }))
      }).finally(() => {
        handleGetAppCacheSize()
        setCleaning(false)
      })
    })
  }


  useEffect(() => {
    handleGetAppCacheSize()
  }, [])

  return (
    <SubTitle title={t('setting__other_resource_cache')}>
      <Text className="mb-2">{cacheSize == null ? t('setting_other_cache_getting') : t('setting_other_cache_size') + cacheSize}</Text>
      <Button size="auto" className="self-start" disabled={cleaning} onPress={handleCleanCache}>{t('setting_other_cache_clear_btn')}</Button>
    </SubTitle>
  )
})
