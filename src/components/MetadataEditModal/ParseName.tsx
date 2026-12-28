import { memo } from 'react'

import { View } from 'react-native'
import { Text } from '@/components/ui/text'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lang'


export interface ParseNameProps {
  fileName: string
  onNameChanged: (text: string) => void
  onSingerChanged: (text: string) => void
}

export const parsePath = (fileName: string) => {
  if (!fileName) return []
  const dotIndex = fileName.lastIndexOf('.')
  const baseName = dotIndex > 0 ? fileName.substring(0, dotIndex) : fileName
  return baseName.split('-').map(name => name.trim())
}

export default memo(({ fileName, onNameChanged, onSingerChanged }: ParseNameProps) => {
  const t = useI18n()
  const handleParseNameSinger = () => {
    const [name, singer] = parsePath(fileName)
    if (name) onNameChanged(name)
    if (singer) onSingerChanged(singer)
  }
  const handleParseSingerName = () => {
    const [singer, name] = parsePath(fileName)
    if (singer) onSingerChanged(singer)
    if (name) onNameChanged(name)
  }
  return (
    <View className="mb-4 gap-1">
      <Text size={14}>{t('metadata_edit_modal_form_parse_name')}</Text>
      <View className="flex-row flex-wrap gap-2">
        <Button variant="outline" size="compact" onPress={handleParseNameSinger}>{t('metadata_edit_modal_form_parse_name_singer')}</Button>
        <Button variant="outline" size="compact" onPress={handleParseSingerName}>{t('metadata_edit_modal_form_parse_singer_name')}</Button>
      </View>
    </View>
  )
})
