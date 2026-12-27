import { useMemo, useRef, type ReactNode } from 'react'
import { PanResponder, View, type StyleProp, type ViewStyle } from 'react-native'
import { isSwipeStart, isSwipeTriggered, type SwipeDirection } from '@/utils/swipeGesture'

interface Props {
  direction: SwipeDirection
  onSwipe: () => void
  enabled?: boolean
  children: ReactNode
  style?: StyleProp<ViewStyle>
}

/**
 * Full-area swipe detector for page-level navigation. It never claims a touch
 * on touch-down, so vertical lists and horizontal pager/scroll children keep
 * their native gesture priority.
 */
export default function SwipeGestureView({ direction, onSwipe, enabled = true, children, style }: Props) {
  const onSwipeRef = useRef(onSwipe)
  onSwipeRef.current = onSwipe

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_, gesture) => {
      if (!enabled) return false
      return isSwipeStart(direction, gesture.dx, gesture.dy)
    },
    onPanResponderRelease: (_, gesture) => {
      if (isSwipeTriggered(direction, gesture.dx, gesture.dy, gesture.vx, gesture.vy)) onSwipeRef.current()
    },
  }), [direction, enabled])

  return <View style={[{ flex: 1 }, style]} {...panResponder.panHandlers}>{children}</View>
}
