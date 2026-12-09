import { memo, useCallback } from 'react'
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native'
import { windowSizeTools } from '@/utils/windowSizeTools'

// Window measurement is separate from system insets, which PageContent owns.
export default memo(() => {
  const handleLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const currentSize = windowSizeTools.getSize()
    if (currentSize.width != layout.width || currentSize.height != layout.height) {
      windowSizeTools.setWindowSize(layout.width, layout.height)
    }
  }, [])
  return <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={handleLayout} />
})
