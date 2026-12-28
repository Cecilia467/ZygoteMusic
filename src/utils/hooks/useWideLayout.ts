import { useEffect, useRef, useState } from 'react'
import { Keyboard } from 'react-native'
import useKeyboard from './useKeyboard'
import useWindowSize from './useWindowSize'
import { isWideLayout } from '../layoutMode'

// A height-only shrink is normally the IME opening. Wait long enough for the
// keyboardDidShow event to arrive before treating it as a real window resize;
// split-screen resizing is still applied after this short settle delay.
const HEIGHT_SHRINK_SETTLE_DELAY = 400

const isKeyboardVisible = () => {
  try {
    return Keyboard.isVisible?.() ?? false
  } catch {
    return false
  }
}

/**
 * True on tablets / desktop windows where the wide layout is active.
 *
 * `useWindowSize` follows Android's `adjustResize` window, which also shrinks
 * while the IME is open. Layout mode must not flip to compact in that case:
 * doing so unmounts the side rail, pinned sidebars and the active page. Keep
 * the last stable height while the keyboard is up; a real height-only resize
 * (split-screen / freeform window) is accepted once no IME is visible.
 */
export default () => {
  const windowSize = useWindowSize()
  const { keyboardShown } = useKeyboard()
  const [layoutSize, setLayoutSize] = useState({
    width: windowSize.width,
    height: windowSize.height,
  })
  const stableSizeRef = useRef({
    width: windowSize.width,
    height: windowSize.height,
  })

  useEffect(() => {
    const { width, height } = windowSize
    if (!(width > 0) || !(height > 0)) return
    const previous = stableSizeRef.current
    const widthChanged = previous.width !== width
    const heightGrew = height > previous.height

    if (keyboardShown || isKeyboardVisible()) {
      const next = { width, height: Math.max(previous.height, height) }
      stableSizeRef.current = next
      setLayoutSize(current => (
        current.width === next.width && current.height === next.height ? current : next
      ))
      return
    }

    if (!widthChanged && !heightGrew) {
      let timer: ReturnType<typeof setTimeout>
      const apply = () => {
        // 等待期间键盘弹出：保留稳定的旧高度并继续等待，而不是把这次真实 resize 永久丢弃。
        if (isKeyboardVisible()) {
          timer = setTimeout(apply, HEIGHT_SHRINK_SETTLE_DELAY)
          return
        }
        stableSizeRef.current = { width, height }
        setLayoutSize(current => (
          current.width === width && current.height === height ? current : { width, height }
        ))
      }
      timer = setTimeout(apply, HEIGHT_SHRINK_SETTLE_DELAY)
      return () => { clearTimeout(timer) }
    }

    stableSizeRef.current = { width, height }
    setLayoutSize(current => (
      current.width === width && current.height === height ? current : { width, height }
    ))
  }, [keyboardShown, windowSize.height, windowSize.width])

  return isWideLayout(layoutSize.width, layoutSize.height)
}
