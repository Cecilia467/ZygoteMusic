/**
 * `@react-native-community/slider` alias target for the web port.
 *
 * src/components/ui/slider.tsx wraps this component and passes:
 *   value, minimumValue, maximumValue, step, style,
 *   onValueChange, onSlidingStart, onSlidingComplete,
 *   minimumTrackTintColor, maximumTrackTintColor, thumbTintColor,
 *   accessibilityLabel
 *
 * The native slider is "semi-controlled": `value` is the initial/current value,
 * but while the user drags the native thumb follows the finger even if the
 * parent only commits on onSlidingComplete (which is exactly what the settings
 * screens do). This shim keeps an internal value while dragging and re-syncs
 * from `value` whenever the parent updates it.
 *
 * Implemented as a custom DOM slider with Pointer Events (supported by
 * EdgeHTML 15 for mouse, pen and touch) instead of <input type=range> so that
 * the track/thumb colours and the 40px touch target can match the native
 * component on every engine. Keyboard arrows / Home / End also work.
 */

import * as React from 'react'
import { rnStyleToCss } from './style'

export interface SliderProps {
  value?: number
  minimumValue?: number
  maximumValue?: number
  step?: number
  disabled?: boolean
  style?: any
  minimumTrackTintColor?: string
  maximumTrackTintColor?: string
  thumbTintColor?: string
  onValueChange?: (value: number) => void
  onSlidingStart?: (value: number) => void
  onSlidingComplete?: (value: number) => void
  accessibilityLabel?: string
  testID?: string
  [key: string]: any
}

const DEFAULT_MIN_TRACK = '#009688'
const DEFAULT_MAX_TRACK = '#d3d3d3'
const DEFAULT_THUMB = '#009688'

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

const normalize = (raw: number, min: number, max: number, step: number): number => {
  let value = Number(raw)
  if (!Number.isFinite(value)) value = min
  if (max < min) return min
  value = clamp(value, min, max)
  if (step > 0) {
    const steps = Math.round((value - min) / step)
    value = min + steps * step
    // Avoid 0.30000000000000004 style noise leaking into settings.
    value = Math.round(value * 1e6) / 1e6
    value = clamp(value, min, max)
  }
  return value
}

interface DragState {
  active: boolean
  pointerId: number
  lastValue: number
}

interface LatestProps {
  min: number
  max: number
  step: number
  disabled: boolean
  onValueChange?: (value: number) => void
  onSlidingStart?: (value: number) => void
  onSlidingComplete?: (value: number) => void
}

export const Slider = React.forwardRef<HTMLDivElement, SliderProps>(function Slider(props, forwardedRef) {
  const {
    value,
    minimumValue = 0,
    maximumValue = 1,
    step = 0,
    disabled = false,
    style,
    minimumTrackTintColor = DEFAULT_MIN_TRACK,
    maximumTrackTintColor = DEFAULT_MAX_TRACK,
    thumbTintColor = DEFAULT_THUMB,
    onValueChange,
    onSlidingStart,
    onSlidingComplete,
    accessibilityLabel,
    testID,
    ...rest
  } = props

  const min = Number.isFinite(minimumValue) ? minimumValue : 0
  const max = Number.isFinite(maximumValue) ? maximumValue : 1
  const stepSize = Number.isFinite(step) && step > 0 ? step : 0
  const valueProp = normalize(value ?? min, min, max, stepSize)

  const trackRef = React.useRef<HTMLDivElement | null>(null)
  const dragRef = React.useRef<DragState>({ active: false, pointerId: -1, lastValue: valueProp })
  const latestRef = React.useRef<LatestProps>({
    min, max, step: stepSize, disabled, onValueChange, onSlidingStart, onSlidingComplete,
  })
  latestRef.current = { min, max, step: stepSize, disabled, onValueChange, onSlidingStart, onSlidingComplete }

  const [inner, setInner] = React.useState<number>(valueProp)

  // Re-sync from the controlled prop whenever the user is not dragging.
  React.useEffect(() => {
    if (!dragRef.current.active) setInner(valueProp)
  }, [valueProp])

  const setTrackRef = React.useCallback((node: HTMLDivElement | null) => {
    trackRef.current = node
    if (typeof forwardedRef === 'function') forwardedRef(node)
    else if (forwardedRef) (forwardedRef as any).current = node
  }, [forwardedRef])

  const valueFromClientX = React.useCallback((clientX: number, fallback: number): number => {
    const el = trackRef.current
    const latest = latestRef.current
    if (!el) return fallback
    const rect = el.getBoundingClientRect()
    if (!rect || rect.width <= 0) return fallback
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)
    return normalize(latest.min + ratio * (latest.max - latest.min), latest.min, latest.max, latest.step)
  }, [])

  const emitChange = React.useCallback((next: number) => {
    const drag = dragRef.current
    if (next === drag.lastValue) return
    drag.lastValue = next
    setInner(next)
    latestRef.current.onValueChange?.(next)
  }, [])

  // Stable pointer handlers installed on window while a drag is active. Window
  // listeners are used instead of pointer capture so the drag keeps working if
  // the pointer leaves the (short) slider track.
  const handleMove = React.useCallback((event: PointerEvent) => {
    const drag = dragRef.current
    if (!drag.active || event.pointerId !== drag.pointerId) return
    emitChange(valueFromClientX(event.clientX, drag.lastValue))
  }, [emitChange, valueFromClientX])

  const finishDrag = React.useCallback((event: PointerEvent, cancelled: boolean) => {
    const drag = dragRef.current
    if (!drag.active || event.pointerId !== drag.pointerId) return
    drag.active = false
    drag.pointerId = -1
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', handleUp)
    window.removeEventListener('pointercancel', handleCancel)
    if (cancelled) {
      latestRef.current.onSlidingComplete?.(drag.lastValue)
      return
    }
    const next = valueFromClientX(event.clientX, drag.lastValue)
    if (next !== drag.lastValue) {
      drag.lastValue = next
      setInner(next)
      latestRef.current.onValueChange?.(next)
    }
    latestRef.current.onSlidingComplete?.(next)
  }, [handleMove, valueFromClientX])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handleUp = React.useCallback((event: PointerEvent) => { finishDrag(event, false) }, [finishDrag])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handleCancel = React.useCallback((event: PointerEvent) => { finishDrag(event, true) }, [finishDrag])

  React.useEffect(() => {
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleCancel)
    }
  }, [handleMove, handleUp, handleCancel])

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const latest = latestRef.current
    if (latest.disabled) return
    // Ignore secondary mouse buttons.
    if (typeof event.button === 'number' && event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const startValue = valueFromClientX(event.clientX, normalize(valueProp, latest.min, latest.max, latest.step))
    const drag = dragRef.current
    drag.active = true
    drag.pointerId = event.pointerId
    drag.lastValue = startValue
    setInner(startValue)
    try { trackRef.current?.focus({ preventScroll: true } as any) } catch { /* older engines */ }
    latest.onSlidingStart?.(startValue)
    latest.onValueChange?.(startValue)
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleCancel)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const latest = latestRef.current
    if (latest.disabled) return
    const current = dragRef.current.active ? dragRef.current.lastValue : inner
    const unit = latest.step > 0 ? latest.step : (latest.max - latest.min) / 100
    let next: number | null = null
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
      case 'Right':
      case 'Up':
        next = current + unit
        break
      case 'ArrowLeft':
      case 'ArrowDown':
      case 'Left':
      case 'Down':
        next = current - unit
        break
      case 'PageUp':
        next = current + unit * 10
        break
      case 'PageDown':
        next = current - unit * 10
        break
      case 'Home':
        next = latest.min
        break
      case 'End':
        next = latest.max
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
    next = normalize(next, latest.min, latest.max, latest.step)
    if (next === current) return
    dragRef.current.lastValue = next
    setInner(next)
    latest.onSlidingStart?.(current)
    latest.onValueChange?.(next)
    latest.onSlidingComplete?.(next)
  }

  const range = max - min
  const ratio = range > 0 ? clamp((inner - min) / range, 0, 1) : 0
  const percent = `${(ratio * 100).toFixed(4)}%`

  const baseStyle: React.CSSProperties = {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '0%',
    minWidth: '40px',
    height: '40px',
    display: 'flex',
    alignItems: 'center',
    position: 'relative',
    cursor: disabled ? 'default' : 'pointer',
    touchAction: 'none',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    outline: 'none',
    opacity: disabled ? 0.5 : 1,
    boxSizing: 'border-box',
  }
  const userStyle = rnStyleToCss(style)
  // Ensure `flex` from the user style still works with our default sizing.
  const mergedStyle: React.CSSProperties = { ...baseStyle, ...userStyle }

  return (
    <div
      {...rest}
      ref={setTrackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={accessibilityLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={inner}
      aria-disabled={disabled ? true : undefined}
      data-testid={testID}
      data-zygote-slider="true"
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      style={mergedStyle}
    >
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: '50%',
          height: '4px',
          marginTop: '-2px',
          borderRadius: '2px',
          background: maximumTrackTintColor,
          pointerEvents: 'none',
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 0,
          top: '50%',
          height: '4px',
          marginTop: '-2px',
          width: percent,
          borderRadius: '2px',
          background: minimumTrackTintColor,
          pointerEvents: 'none',
        }}
      />
      <div
        aria-hidden="true"
        data-zygote-slider-thumb="true"
        style={{
          position: 'absolute',
          top: '50%',
          left: percent,
          width: '18px',
          height: '18px',
          marginLeft: '-9px',
          marginTop: '-9px',
          borderRadius: '50%',
          background: thumbTintColor,
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.35)',
          pointerEvents: 'none',
        }}
      />
    </div>
  )
})

Slider.displayName = 'Slider'

export default Slider
