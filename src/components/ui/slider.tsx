import { memo, useMemo, useRef, useState } from 'react'
import { PanResponder, View } from 'react-native'
import { useTheme } from '@/store/theme/hook'

export interface SliderProps {
  value?: number
  minimumValue?: number
  maximumValue?: number
  onSlidingStart?: (value: number) => void
  onSlidingComplete?: (value: number) => void
  onValueChange?: (value: number) => void
  step?: number
  style?: object
  accessibilityLabel?: string
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * Theme-aware slider. Geometry follows each design system instead of the
 * platform control: MD3 circular thumb on a 4dp track, MD3E capsule handle on
 * a 16dp track, MIUIx white knob on a 28dp capsule track, default thin track.
 */
export const Slider = memo(({
  value = 0,
  minimumValue = 0,
  maximumValue = 1,
  onSlidingStart,
  onSlidingComplete,
  onValueChange,
  step,
  style,
  accessibilityLabel,
}: SliderProps) => {
  const theme = useTheme()
  const [width, setWidth] = useState(0)
  const [dragValue, setDragValue] = useState<number | null>(null)
  const currentRef = useRef(value)
  const dragRef = useRef({ active: false, base: 0 })
  const propsRef = useRef({ minimumValue, maximumValue, step, onSlidingStart, onSlidingComplete, onValueChange })
  propsRef.current = { minimumValue, maximumValue, step, onSlidingStart, onSlidingComplete, onValueChange }

  const round = (raw: number) => {
    const { minimumValue: min, maximumValue: max, step: stepValue } = propsRef.current
    const clamped = clamp(raw, min, max)
    if (!stepValue || stepValue <= 0) return clamped
    return clamp(Math.round((clamped - min) / stepValue) * stepValue + min, min, max)
  }
  const update = (next: number) => {
    const rounded = round(next)
    currentRef.current = rounded
    setDragValue(rounded)
    propsRef.current.onValueChange?.(rounded)
  }

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (event) => {
      if (width <= 0) return
      const { minimumValue: min, maximumValue: max } = propsRef.current
      const base = round(min + (event.nativeEvent.locationX / width) * (max - min))
      dragRef.current = { active: true, base }
      currentRef.current = base
      setDragValue(base)
      propsRef.current.onSlidingStart?.(base)
      propsRef.current.onValueChange?.(base)
    },
    onPanResponderMove: (_, gesture) => {
      if (!dragRef.current.active || width <= 0) return
      const { minimumValue: min, maximumValue: max } = propsRef.current
      update(dragRef.current.base + (gesture.dx / width) * (max - min))
    },
    onPanResponderRelease: () => {
      if (!dragRef.current.active) return
      dragRef.current.active = false
      setDragValue(null)
      propsRef.current.onSlidingComplete?.(currentRef.current)
    },
    onPanResponderTerminate: () => {
      if (!dragRef.current.active) return
      dragRef.current.active = false
      setDragValue(null)
      propsRef.current.onSlidingComplete?.(currentRef.current)
    },
  }), [width])

  const current = dragValue ?? value
  const progress = maximumValue > minimumValue
    ? clamp((current - minimumValue) / (maximumValue - minimumValue), 0, 1)
    : 0
  const trackHeight = theme['s-slider-track']
  const thumbWidth = theme['s-slider-thumb-w']
  const thumbHeight = theme['s-slider-thumb-h']
  const height = theme['s-slider-height']
  // Accessibility increment/decrement is a complete interaction, not a drag
  // frame: consumers persist/apply values in onSlidingComplete, so fire the
  // same lifecycle as a touch drag and leave no lingering drag state.
  const commitAccessibilityStep = (delta: number) => {
    const base = dragValue ?? value
    const next = round(base + delta)
    currentRef.current = next
    dragRef.current.active = false
    propsRef.current.onSlidingStart?.(base)
    propsRef.current.onValueChange?.(next)
    propsRef.current.onSlidingComplete?.(next)
    setDragValue(null)
  }
  const accessibilityStep = step && step > 0 ? step : (maximumValue - minimumValue) / 20

  return (
    <View
      style={[{ height, flex: 1, justifyContent: 'center' }, style]}
      onLayout={event => { setWidth(event.nativeEvent.layout.width) }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: minimumValue, max: maximumValue, now: current }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'increment') commitAccessibilityStep(accessibilityStep)
        else if (nativeEvent.actionName === 'decrement') commitAccessibilityStep(-accessibilityStep)
      }}
      {...panResponder.panHandlers}
    >
      <View style={{ height: trackHeight, borderRadius: trackHeight / 2, backgroundColor: theme['c-slider-inactive'] }}>
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${progress * 100}%`, borderRadius: trackHeight / 2, backgroundColor: theme['c-slider-active'] }} />
      </View>
      {width > 0 ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: progress * width,
            top: (height - thumbHeight) / 2,
            width: thumbWidth,
            height: thumbHeight,
            marginLeft: -thumbWidth / 2,
            borderRadius: theme['r-slider-thumb'],
            backgroundColor: theme['c-slider-thumb'],
          }}
        />
      ) : null}
    </View>
  )
})
