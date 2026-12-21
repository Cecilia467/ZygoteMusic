import { memo, useCallback } from 'react'

import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import Image from '@/components/common/Image'
import { useSystemPicker } from '@/utils/hooks/useSystemPicker'


export interface PicItemProps {
  value: string
  label: string
  onOnlineMatch: () => void
  onChanged: (text: string) => void
}

export default memo(({ value, label, onOnlineMatch, onChanged }: PicItemProps) => {
  const t = useI18n()
  const pick = useSystemPicker()
  const handleRemoveFile = useCallback(() => {
    onChanged('')
  }, [onChanged])
  const handleShowSelectFile = useCallback(() => {
    void pick({ extensions: ['jpg', 'jpeg', 'png'] }).then(path => {
      if (path) onChanged(path)
    })
  }, [onChanged, pick])
  return (
    <View className="mb-4 gap-1">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text size={14}>{label}</Text>
        <View className="flex-row flex-wrap gap-2">
          <Button variant="outline" size="compact" onPress={handleRemoveFile}>{t('metadata_edit_modal_form_remove_pic')}</Button>
          <Button variant="outline" size="compact" onPress={onOnlineMatch}>{t('metadata_edit_modal_form_match_pic')}</Button>
          <Button variant="outline" size="compact" onPress={handleShowSelectFile}>{t('metadata_edit_modal_form_select_pic')}</Button>
        </View>
      </View>
      <View className="size-[180px] max-w-full border border-border">
        <Image url={value} cache={false} style={{ width: '100%', height: '100%' }} />
      </View>
    </View>
  )
})
