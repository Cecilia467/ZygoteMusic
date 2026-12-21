import { useImperativeHandle, forwardRef, useRef, useState, useEffect, type ComponentRef } from 'react'
import { View, type LayoutChangeEvent } from 'react-native'

import Modal, { type ModalType } from './Modal'
import { DialogCard } from '@/components/ui/dialog-card'
import { useKeyboard } from '@/utils/hooks'
import { createStyle } from '@/utils/tools'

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
  const { keyboardShown, keyboardHeight } = useKeyboard()
  const modalRef = useRef<ModalType>(null)
  const windowViewRef = useRef<ComponentRef<typeof View>>(null)
  const normalWindowMetricsRef = useRef({ y: 0, height: 0 })
  const keyboardShownRef = useRef(keyboardShown)
  keyboardShownRef.current = keyboardShown
  const [windowHeight, setWindowHeight] = useState(0)
  const [keyboardPadding, setKeyboardPadding] = useState(0)

  const handleWindowLayout = (e: LayoutChangeEvent) => {
    const height = e.nativeEvent.layout.height
    if (height <= 0) return
    setWindowHeight(height)
    // 记录键盘未弹出时的窗口尺寸（取最大值，避免键盘动画中间态污染基准值）
    if (!keyboardShownRef.current && height > normalWindowMetricsRef.current.height) {
      normalWindowMetricsRef.current.height = height
    }
  }

  useEffect(() => {
    const measureWindow = (callback: (metrics: { y: number, height: number }) => void) => {
      windowViewRef.current?.measureInWindow((_x, y, _width, height) => {
        if (height <= 0) return
        callback({ y, height })
      })
    }

    // 弹窗是独立的原生窗口。部分系统（如 MIUI）在输入法弹出时会先把窗口
    // 缩小或向上平移，此时若再叠加完整键盘高度就会把弹窗顶出屏幕。
    // 这里用“键盘高度 - 系统已缩小的距离 - 系统已上移的距离”来补齐，
    // 没有自动避让的设备则和以前一样补完整键盘高度。
    if (!keyboardShown) {
      setKeyboardPadding(0)
      // 键盘收起后再记录窗口在屏幕上的位置，作为是否被系统上移的基准
      const frame = requestAnimationFrame(() => {
        measureWindow(({ y }) => {
          if (y > normalWindowMetricsRef.current.y) normalWindowMetricsRef.current.y = y
        })
      })
      return () => { cancelAnimationFrame(frame) }
    }
    // 窗口可能被系统缩小（adjustResize）或整体上移（adjustPan），
    // 只需要补上系统尚未避让的那部分高度，避免重复叠加把弹窗顶出屏幕。
    let measured = false
    let fallbackTimeout: ReturnType<typeof setTimeout> | null = null
    const frame = requestAnimationFrame(() => {
      const normal = normalWindowMetricsRef.current
      measureWindow(({ y, height }) => {
        measured = true
        const resizedBy = Math.max(0, normal.height - height)
        const movedUpBy = Math.max(0, normal.y - y)
        setKeyboardPadding(Math.max(0, keyboardHeight - resizedBy - movedUpBy))
      })
      // 测量失败时退回旧行为，保证不会因为拿不到窗口数据而让弹窗被键盘遮挡
      fallbackTimeout = setTimeout(() => {
        if (!measured) setKeyboardPadding(keyboardHeight)
      }, 200)
    })
    return () => {
      cancelAnimationFrame(frame)
      if (fallbackTimeout != null) clearTimeout(fallbackTimeout)
    }
  }, [keyboardShown, keyboardHeight, windowHeight])

  useImperativeHandle(ref, () => ({
    setVisible(visible: boolean) {
      modalRef.current?.setVisible(visible)
    },
  }))

  return (
    <Modal onHide={onHide} keyHide={keyHide} bgHide={bgHide} animationType="scale" ref={modalRef}>
      <View ref={windowViewRef} style={{ ...styles.centeredView, paddingBottom: keyboardPadding }} onLayout={handleWindowLayout}>
        <DialogCard title={title} onClose={closeBtn ? () => modalRef.current?.setVisible(false) : undefined}
          style={[styles.modalView, { height }]} onStartShouldSetResponder={() => true}>
          {children}
        </DialogCard>
      </View>
    </Modal>
  )
})
