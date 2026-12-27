import { memo } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { LXM_FILE_EXT_RXP } from '@/config/constant'
import { useI18n } from '@/lang'
import { useSystemPicker } from '@/utils/hooks/useSystemPicker'
import { handleExportAllData, handleImportAllData } from './actions'


export default memo(() => {
  const t = useI18n()
  const pick = useSystemPicker()

  const handleExport = () => {
    void pick({ directory: true }).then(path => {
      if (path) handleExportAllData(path)
    })
  }
  const handleImport = () => {
    void pick({ extensions: LXM_FILE_EXT_RXP, mimeTypes: ['*/*'] }).then(path => {
      if (path) void handleImportAllData(path)
    })
  }

  return (
    <SubTitle title={t('setting_backup_all')}>
      <Text variant="muted">{t('setting_backup_all_desc')}</Text>
      <View className="mt-3 flex-row flex-wrap gap-2">
        <Button size="auto" onPress={handleImport}>{t('setting_backup_all_import')}</Button>
        <Button size="auto" onPress={handleExport}>{t('setting_backup_all_export')}</Button>
      </View>
    </SubTitle>
  )
})
