import { memo } from 'react'

import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Input, type InputProps } from '@/components/ui/input'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'


export interface InputItemProps extends InputProps {
  value: string
  label: string
  onChanged?: (text: string) => void
  onOnlineMatch?: () => void
}

export default memo(({ value, label, onChanged, onOnlineMatch, ...props }: InputItemProps) => {
  const t = useI18n()
  return (
    <View className="mb-4 gap-1">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text size={14}>{label}</Text>
        {onOnlineMatch && onChanged && (
          <View className="flex-row flex-wrap gap-2">
            <Button variant="outline" size="compact" onPress={() => { onChanged('') }}>{t('metadata_edit_modal_form_remove_lyric')}</Button>
            <Button variant="outline" size="compact" onPress={onOnlineMatch}>{t('metadata_edit_modal_form_match_lyric')}</Button>
          </View>
        )}
      </View>
      <Input accessibilityLabel={label} value={value} onChangeText={onChanged} {...props} />
    </View>
  )
})
