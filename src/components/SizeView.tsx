import { memo } from 'react'
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native'
import { windowSizeTools } from '@/utils/windowSizeTools'

const isUwpMobileHost = () => {
  try {
    const host = (globalThis as any).__ZYGOTE_UWP__
    return !!(host && host.platform === 'uwp' && host.isMobile)
  } catch {
    return false
  }
}

const handleLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
  // Windows 10 Mobile: keep the native window bounds as the source of truth.
  // DOM onLayout can report physical pixels on older EdgeHTML builds.
  if (isUwpMobileHost()) return
  const width = Math.round(layout.width)
  const height = Math.round(layout.height)
  if (width <= 0 || height <= 0) return

  const size = windowSizeTools.getSize()
  if (size.width != width || size.height != height) windowSizeTools.setWindowSize(width, height)
}

export default memo(() => (
  <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={handleLayout} />
))
