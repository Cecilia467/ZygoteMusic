import { memo } from 'react'
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native'
import { windowSizeTools } from '@/utils/windowSizeTools'

const handleLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
  const width = Math.round(layout.width)
  const height = Math.round(layout.height)
  if (width <= 0 || height <= 0) return

  const size = windowSizeTools.getSize()
  if (size.width != width || size.height != height) windowSizeTools.setWindowSize(width, height)
}

export default memo(() => (
  <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={handleLayout} />
))
