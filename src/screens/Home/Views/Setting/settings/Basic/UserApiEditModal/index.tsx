import { useRef, useImperativeHandle, forwardRef, useState } from 'react'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { openUrl } from '@/utils/tools'
import { useI18n } from '@/lang'
import Dialog, { type DialogType } from '@/components/common/Dialog'
import List from './List'
import ImportBtn from './ImportBtn'

export interface UserApiEditModalType {
  show: () => void
}

export default forwardRef<UserApiEditModalType, {}>((props, ref) => {
  const dialogRef = useRef<DialogType>(null)
  const [visible, setVisible] = useState(false)
  const t = useI18n()

  useImperativeHandle(ref, () => ({
    show() {
      if (visible) dialogRef.current?.setVisible(true)
      else {
        setVisible(true)
        requestAnimationFrame(() => { dialogRef.current?.setVisible(true) })
      }
    },
  }))

  const openFAQPage = () => {
    void openUrl('https://lyswhut.github.io/lx-music-doc/mobile/custom-source')
  }

  if (!visible) return null
  return (
    <Dialog ref={dialogRef} bgHide={false} title={t('user_api_title')}>
      <View className="shrink px-2 pb-2 pt-3">
        <List />
        <View className="mt-4 flex-row flex-wrap gap-2">
          <Text className="text-xs">{t('user_api_readme')}</Text>
          <Button variant="plain" accessibilityRole="link" onPress={openFAQPage}>
            <Text className="text-xs underline">FAQ</Text>
          </Button>
          <Text className="text-xs">{t('user_api_note')}</Text>
        </View>
      </View>
      <View className="flex-row gap-2 p-2">
        <Button variant="outline" size="compact" className="flex-1" onPress={() => dialogRef.current?.setVisible(false)}>{t('close')}</Button>
        <ImportBtn />
      </View>
    </Dialog>
  )
})
