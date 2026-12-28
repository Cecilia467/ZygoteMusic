import { useCallback, useEffect, useRef, useState } from 'react'
import { PanResponder, StyleSheet, View } from 'react-native'
import { useDrag } from '@/utils/hooks'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

interface ProgressProps {
  progress: number
  duration: number
  buffered: number
  full?: boolean
}

const width = (fraction: number): `${number}%` => `${(Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0) * 100}%`

function Track({ buffered, progress, preview, full }: Pick<ProgressProps, 'buffered' | 'progress' | 'full'> & { preview?: number }) {
  const theme = useTheme()
  const trackHeight = theme['s-progress-height']
  const thumbSize = theme['s-progress-thumb']
  return (
    <View className={full ? 'mx-1.5' : undefined} style={{ height: trackHeight }} pointerEvents="none">
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: trackHeight / 2, backgroundColor: theme['c-progress-track'] }} />
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: trackHeight / 2, backgroundColor: theme['c-progress-buffered'], width: width(buffered) }} />
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: trackHeight / 2, backgroundColor: theme['c-progress-active'], width: width(progress), opacity: preview == null ? 1 : 0.45 }} />
      {preview != null && <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: trackHeight / 2, backgroundColor: theme['c-progress-active'], width: width(preview) }} />}
      {full && <View style={{ position: 'absolute', top: (trackHeight - thumbSize) / 2, width: thumbSize, height: thumbSize, borderRadius: thumbSize / 2, backgroundColor: theme['c-progress-thumb'], left: width(preview ?? progress), marginLeft: -thumbSize / 2 }} />}
    </View>
  )
}

// 12px of layout height with a 24px hit area: the negative vertical margins
// keep the player bar geometry unchanged while making the thin track easier to
// grab on touch devices (Windows 10 Mobile / Android).
const compactTrackLayout = 'h-6 -my-1.5 justify-center'

export function ProgressPlain({ progress, buffered, full }: ProgressProps) {
  return (
    <View className={full ? 'h-7 justify-center' : compactTrackLayout}>
      <Track buffered={buffered} progress={progress} full={full} />
    </View>
  )
}

export default function Progress({ progress, duration, buffered, full }: ProgressProps) {
  const t = useI18n()
  const [dragging, setDragging] = useState(false)
  const [dragProgress, setDragProgress] = useState(0)
  const durationRef = useRef(duration)
  useEffect(() => {
    durationRef.current = duration
  }, [duration])

  const seek = useCallback((fraction: number) => {
    if (Number.isFinite(fraction) && durationRef.current > 0) global.app_event.setProgress(fraction * durationRef.current)
  }, [])
  const { onLayout, onDragStart, onDrag, onDragEnd, onDragCancel } = useDrag(seek, setDragging, setDragProgress)
  const panResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderGrant: (event, gesture) => { onDragStart(gesture.dx, event.nativeEvent.locationX) },
    onPanResponderMove: (_event, gesture) => { onDrag(gesture.dx) },
    onPanResponderRelease: onDragEnd,
    onPanResponderTerminate: () => { onDragCancel() },
  })).current

  return (
    <View
      className={full ? 'h-11 justify-center' : compactTrackLayout}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={t('download_task_progress')}
      accessibilityValue={{ min: 0, max: Math.max(0, duration), now: Math.max(0, Math.min(duration, progress * duration)) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'increment') seek(Math.min(1, progress + 10 / Math.max(1, duration)))
        else if (nativeEvent.actionName === 'decrement') seek(Math.max(0, progress - 10 / Math.max(1, duration)))
      }}
    >
      <Track buffered={buffered} progress={progress} preview={dragging ? dragProgress : undefined} full={full} />
      <View style={[StyleSheet.absoluteFill, full && styles.fullTouchArea]} onLayout={onLayout} {...panResponder.panHandlers} />
    </View>
  )
}

const styles = StyleSheet.create({
  fullTouchArea: {
    left: 6,
    right: 6,
  },
})
