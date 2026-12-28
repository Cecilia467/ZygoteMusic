import { useEffect, useState } from 'react'
import { Keyboard } from 'react-native'

export const readKeyboardState = () => {
  try {
    const metrics = typeof Keyboard.metrics === 'function' ? Keyboard.metrics() : null
    const visible = typeof Keyboard.isVisible === 'function'
      ? Keyboard.isVisible()
      : Boolean(metrics && metrics.height > 0)
    return {
      shown: Boolean(visible),
      height: visible && metrics && typeof metrics.height === 'number' ? metrics.height : 0,
    }
  } catch {
    return { shown: false, height: 0 }
  }
}

export default () => {
  // 弹窗可能在键盘已经打开时挂载（例如输入框聚焦后打开设置弹窗）。此时不会
  // 再收到 keyboardDidShow，必须用 Keyboard.isVisible()/metrics() 读取初始状态。
  const [initial] = useState(readKeyboardState)
  const [shown, setShown] = useState(initial.shown)
  const [keyboardHeight, setKeyboardHeight] = useState(initial.height)

  const handleKeyboardDidShow = e => {
    setShown(true)
    setKeyboardHeight(e.endCoordinates.height)
  }

  const handleKeyboardDidHide = () => {
    setShown(false)
    setKeyboardHeight(0)
  }

  useEffect(() => {
    const keyboardDidShow = Keyboard.addListener('keyboardDidShow', handleKeyboardDidShow)
    const keyboardDidHide = Keyboard.addListener('keyboardDidHide', handleKeyboardDidHide)

    return () => {
      keyboardDidShow.remove()
      keyboardDidHide.remove()
    }
  }, [])

  return {
    keyboardShown: shown,
    keyboardHeight,
  }
}
