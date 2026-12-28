import { useRef, useImperativeHandle, forwardRef, useState } from 'react'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import Dialog, { type DialogType } from '@/components/common/Dialog'

export interface DislikeEditModalProps {
  onSave: (rules: string) => void | Promise<void>
}
export interface DislikeEditModalType {
  show: (rules: string) => void
}

export default forwardRef<DislikeEditModalType, DislikeEditModalProps>(({ onSave }, ref) => {
  const dialogRef = useRef<DialogType>(null)
  const [visible, setVisible] = useState(false)
  const [text, setText] = useState('')
  const t = useI18n()

  useImperativeHandle(ref, () => ({
    show(rules) {
      setText(rules.length ? rules + '\n' : rules)
      if (visible) dialogRef.current?.setVisible(true)
      else {
        setVisible(true)
        requestAnimationFrame(() => { dialogRef.current?.setVisible(true) })
      }
    },
  }))

  const handleCancel = () => {
    dialogRef.current?.setVisible(false)
  }
  const handleConfirm = () => {
    handleCancel()
    // Parent saves asynchronously; swallow rejections here (the parent shows
    // the failure toast) so a storage error cannot become an unhandled
    // rejection.
    void Promise.resolve(onSave(text.trim())).catch(() => {})
  }

  if (!visible) return null
  return (
    <Dialog height="80%" ref={dialogRef} bgHide={false} title={t('dialog_title_dislike_music')}>
      <View className="flex-1 gap-2 px-2 pb-2 pt-3">
        <Input
          className="flex-1"
          value={text}
          onChangeText={setText}
          multiline
          textAlignVertical="top"
          placeholder={t('setting_dislike_list_input_tip')}
          size={13}
        />
        <Text variant="muted" className="text-xs">{t('setting_dislike_list_tips')}</Text>
      </View>
      <View className="flex-row gap-2 p-2">
        <Button size="compact" variant="outline" className="flex-1" onPress={handleCancel}>{t('cancel')}</Button>
        <Button size="compact" className="flex-1" onPress={handleConfirm}>{t('confirm')}</Button>
      </View>
    </Dialog>
  )
})
