import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Animated, PanResponder, type StyleProp, type ViewStyle } from 'react-native'
import { getSwipeFollowOffset, isSwipeStart, isSwipeTriggered, type SwipeDirection } from '@/utils/swipeGesture'

interface Props {
  direction: SwipeDirection
  onSwipe: () => void
  enabled?: boolean
  /**
   * 拖动期间让页面按主方向 1:1 跟随手指，未达阈值时回弹。
   * 达到阈值后保留当前位移，交给调用方的 pop 动画继续离场。
   */
  follow?: boolean
  children: ReactNode
  style?: StyleProp<ViewStyle>
}

/**
 * Full-area swipe detector for page-level navigation. It never claims a touch
 * on touch-down, so vertical lists and horizontal pager/scroll children keep
 * their native gesture priority.
 */
export default function SwipeGestureView({ direction, onSwipe, enabled = true, follow = false, children, style }: Props) {
  const onSwipeRef = useRef(onSwipe)
  onSwipeRef.current = onSwipe
  const translate = useRef(new Animated.Value(0)).current
  const animationRef = useRef<Animated.CompositeAnimation | null>(null)

  useEffect(() => () => {
    animationRef.current?.stop()
    animationRef.current = null
  }, [])

  const panResponder = useMemo(() => {
    const settle = () => {
      animationRef.current?.stop()
      const animation = Animated.spring(translate, {
        toValue: 0,
        speed: 20,
        bounciness: 4,
        useNativeDriver: true,
      })
      animationRef.current = animation
      animation.start(({ finished }) => {
        if (finished && animationRef.current === animation) animationRef.current = null
      })
    }
    const followFinger = (dx: number, dy: number) => {
      translate.setValue(getSwipeFollowOffset(direction, dx, dy))
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gesture) => {
        if (!enabled) return false
        return isSwipeStart(direction, gesture.dx, gesture.dy)
      },
      onPanResponderGrant: (_, gesture) => {
        if (!follow) return
        animationRef.current?.stop()
        animationRef.current = null
        followFinger(gesture.dx, gesture.dy)
      },
      onPanResponderMove: (_, gesture) => {
        if (follow) followFinger(gesture.dx, gesture.dy)
      },
      onPanResponderRelease: (_, gesture) => {
        if (isSwipeTriggered(direction, gesture.dx, gesture.dy, gesture.vx, gesture.vy)) {
          // follow 模式保留手指松开的位移；原生 pop 会在此基础上继续把页面移出屏幕。
          onSwipeRef.current()
          return
        }
        if (follow) settle()
      },
      onPanResponderTerminate: () => {
        if (follow) settle()
      },
    })
  }, [direction, enabled, follow, translate])

  const followStyle = !follow
    ? undefined
    : direction === 'right'
      ? { transform: [{ translateX: translate }] }
      : { transform: [{ translateY: translate }] }

  return <Animated.View style={[{ flex: 1 }, style, followStyle]} {...panResponder.panHandlers}>{children}</Animated.View>
}
