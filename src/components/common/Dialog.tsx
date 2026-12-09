import { useImperativeHandle, forwardRef, useMemo, useRef } from 'react'
import { View, TouchableHighlight } from 'react-native'

import Modal, { type ModalType } from './Modal'
import { Icon } from '@/components/common/Icon'
import { Card } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { useI18n } from '@/lang/index'
import { useKeyboard } from '@/utils/hooks'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import Text from './Text'
import { OVERLAY_COLOR } from '@/config/constant'

const HEADER_HEIGHT = 44
const styles = createStyle({
  centeredView: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalView: {
    maxWidth: '90%',
    minWidth: '60%',
    maxHeight: '78%',
  },
  header: {
    flexGrow: 0,
    flexShrink: 0,
    flexDirection: 'row',
    minHeight: HEADER_HEIGHT,
    alignItems: 'center',
    paddingLeft: 16,
  },
  title: {
    flex: 1,
    fontWeight: '600',
  },
  closeBtn: {
    flexGrow: 0,
    flexShrink: 0,
    height: HEADER_HEIGHT,
    width: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
})

export interface DialogProps {
  onHide?: () => void
  keyHide?: boolean
  bgHide?: boolean
  closeBtn?: boolean
  title?: string
  children: React.ReactNode | React.ReactNode[]
  height?: number | `${number}%`
}

export interface DialogType {
  setVisible: (visible: boolean) => void
}

export default forwardRef<DialogType, DialogProps>(({
  onHide,
  keyHide = true,
  bgHide = true,
  closeBtn = true,
  title = '',
  children,
  height,
}: DialogProps, ref) => {
  const theme = useTheme()
  const t = useI18n()
  const { keyboardShown, keyboardHeight } = useKeyboard()
  const modalRef = useRef<ModalType>(null)

  useImperativeHandle(ref, () => ({
    setVisible(visible: boolean) {
      modalRef.current?.setVisible(visible)
    },
  }))

  const closeBtnComponent = useMemo(() => {
    return closeBtn
      ? <TouchableHighlight accessibilityRole="button" accessibilityLabel={t('close')} style={styles.closeBtn} underlayColor={theme['c-primary-background']} onPress={() => modalRef.current?.setVisible(false)}>
          <Icon name="close" color={theme['c-font']} size={16} />
        </TouchableHighlight>
      : null
  }, [closeBtn, t, theme, modalRef])

  return (
    <Modal onHide={onHide} keyHide={keyHide} bgHide={bgHide} bgColor={OVERLAY_COLOR} animationType="scale" ref={modalRef}>
      <View style={{ ...styles.centeredView, paddingBottom: keyboardShown ? keyboardHeight : 0 }}>
        <Card className="shrink gap-0 rounded-none border py-0 shadow-none" style={{
          ...styles.modalView,
          height,
          backgroundColor: theme['c-content-background'],
          borderColor: theme['c-border-background'],
        }} onStartShouldSetResponder={() => true}>
          <View style={styles.header}>
            <Text role="heading" style={styles.title} size={16} color={theme['c-font']} numberOfLines={1}>{title}</Text>
            {closeBtnComponent}
          </View>
          <Separator className="opacity-30" />
          {children}
        </Card>
      </View>
    </Modal>
  )
})
