import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react'
import { View, TouchableOpacity } from 'react-native'

import Modal, { type ModalType } from './Modal'
import { Icon } from '@/components/common/Icon'
import { Card } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { useI18n } from '@/lang/index'
import { useKeyboard } from '@/utils/hooks'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import Text from './Text'
import { useStatusbarHeight } from '@/store/common/hook'
import { OVERLAY_COLOR } from '@/config/constant'

const styles = createStyle({
  centeredView: {
    flex: 1,
  },
  modalView: {
    flexGrow: 0,
    flexShrink: 1,
  },
  header: {
    flex: 0,
    minHeight: 48,
    flexDirection: 'row',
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
    height: 48,
    width: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
})

export interface PopupProps {
  onHide?: () => void
  keyHide?: boolean
  bgHide?: boolean
  closeBtn?: boolean
  position?: 'top' | 'left' | 'right' | 'bottom'
  title?: string
  children: React.ReactNode
}

export interface PopupType {
  setVisible: (visible: boolean) => void
}

export default forwardRef<PopupType, PopupProps>(({
  onHide = () => {},
  keyHide = true,
  bgHide = true,
  closeBtn = true,
  position = 'bottom',
  title = '',
  children,
}: PopupProps, ref) => {
  const theme = useTheme()
  const t = useI18n()
  const { keyboardShown, keyboardHeight } = useKeyboard()
  const statusBarHeight = useStatusbarHeight()

  const modalRef = useRef<ModalType>(null)

  useImperativeHandle(ref, () => ({
    setVisible(visible: boolean) {
      modalRef.current?.setVisible(visible)
    },
  }))

  const closeBtnComponent = useMemo(() => closeBtn
    ? <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('close')} style={styles.closeBtn} onPress={() => modalRef.current?.setVisible(false)}>
        <Icon name="close" color={theme['c-font']} size={16} />
      </TouchableOpacity>
    : null, [closeBtn, t, theme, modalRef])

  const [centeredViewStyle, modalViewStyle] = useMemo(() => {
    switch (position) {
      case 'top':
        return [
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            top: 0,
            justifyContent: 'flex-start',
          },
          {
            width: '100%',
            maxHeight: '78%',
            minHeight: '20%',
            // backgroundColor: 'white',
          },
        ] as const
      case 'left':
        return [
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            top: 0,
            flexDirection: 'row',
            justifyContent: 'flex-start',
          },
          {
            minWidth: '45%',
            maxWidth: '78%',
            height: '100%',
            paddingTop: statusBarHeight,
            // backgroundColor: 'white',
          },
        ] as const
      case 'right':
        return [
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            top: 0,
            flexDirection: 'row',
            justifyContent: 'flex-end',
          },
          {
            minWidth: '45%',
            maxWidth: '78%',
            height: '100%',
            paddingTop: statusBarHeight,
            // backgroundColor: 'white',
          },
        ] as const
      case 'bottom':
      default:
        return [
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            top: 0,
            justifyContent: 'flex-end',
          },
          {
            width: '100%',
            maxHeight: '78%',
            minHeight: '20%',
            // backgroundColor: 'white',
          },
        ] as const
    }
  }, [position, statusBarHeight])

  const animationType = useMemo(() => {
    switch (position) {
      case 'top': return 'slide-top' as const
      case 'left': return 'slide-left' as const
      case 'right': return 'slide-right' as const
      case 'bottom':
      default: return 'slide-bottom' as const
    }
  }, [position])

  return (
    <Modal onHide={onHide} keyHide={keyHide} bgHide={bgHide} bgColor={OVERLAY_COLOR} animationType={animationType} ref={modalRef}>
      <View style={{ ...styles.centeredView, ...centeredViewStyle, paddingBottom: keyboardShown ? keyboardHeight : 0 }}>
        <Card className="shrink gap-0 rounded-none border py-0 shadow-none" style={{
          ...styles.modalView,
          ...modalViewStyle,
          backgroundColor: theme['c-content-background'],
          borderColor: theme['c-border-background'],
        }} onStartShouldSetResponder={() => true}>
          <View style={styles.header}>
            <Text role="heading" size={16} style={styles.title} numberOfLines={1}>{title}</Text>
            {closeBtnComponent}
          </View>
          {title ? <Separator className="opacity-30" /> : null}
          {children}
        </Card>
      </View>
    </Modal>
  )
})
