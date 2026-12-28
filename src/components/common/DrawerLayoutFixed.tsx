import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentRef } from 'react'
import {
  Animated,
  BackHandler,
  Dimensions,
  Easing,
  Keyboard,
  PanResponder,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { type COMPONENT_IDS } from '@/config/constant'
import { useTheme } from '@/store/theme/hook'
import { Backdrop } from '@/components/ui/backdrop'
import { addMotionOverlay } from '@/utils/motionVisibility'

interface Props {
  visibleNavNames: COMPONENT_IDS[]
  widthPercentage: number
  widthPercentageMax?: number
  drawerPosition?: 'left' | 'right'
  renderNavigationView: () => React.ReactNode
  style?: StyleProp<ViewStyle>
  children: React.ReactNode
  /** Wide screens (tablet / desktop): show the navigation view as a fixed sidebar instead of an overlay drawer. */
  pinned?: boolean
  /** Width of the fixed sidebar when `pinned` is true. */
  pinnedWidth?: number
}

export interface DrawerLayoutFixedType {
  openDrawer: () => void
  closeDrawer: () => void
  fixWidth: () => void
}

const DRAWER_DURATION = 220
const EDGE_SIZE = 24

/** Absolute pageX is compared against the container origin, not screen x=0. */
export const isDrawerEdgeStart = (
  drawerPosition: 'left' | 'right',
  touchPageX: number,
  containerPageX: number,
  containerWidth: number,
  edgeSize: number = EDGE_SIZE,
) => {
  if (drawerPosition === 'left') return touchPageX <= containerPageX + edgeSize
  return touchPageX >= containerPageX + containerWidth - edgeSize
}

const DrawerLayoutFixed = forwardRef<DrawerLayoutFixedType, Props>(({
  widthPercentage,
  widthPercentageMax,
  drawerPosition = 'left',
  renderNavigationView,
  style,
  children,
  pinned = false,
  pinnedWidth = 260,
}, ref) => {
  const theme = useTheme()
  const [containerWidth, setContainerWidth] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const animatedValue = useRef(new Animated.Value(0)).current
  const containerRef = useRef<ComponentRef<typeof View>>(null)
  // PageContent may inset the whole drawer container (cutout/safe area).
  // Edge gestures compare against absolute pageX, so keep the container's
  // on-screen origin and add it to the width thresholds below.
  const containerPageXRef = useRef(0)
  const prevPositionRef = useRef(drawerPosition)
  // PanResponder 的 gestureState.x0 只会在 onResponderGrant 时赋值，
  // 在 onMoveShouldSetPanResponder 阶段恒为 0，无法用来判断触摸起点是否位于屏幕边缘，
  // 因此需要自己在触摸开始（捕获阶段）记录起点坐标
  const touchStartXRef = useRef(0)

  const drawerWidth = useMemo(() => {
    if (!containerWidth) return 0
    const wp = Math.floor(containerWidth * widthPercentage)
    return widthPercentageMax ? Math.min(wp, widthPercentageMax) : wp
  }, [containerWidth, widthPercentage, widthPercentageMax])
  // Opening/closing only toggles local state; keep the rendered navigation tree stable
  // so a heavy drawer list is not re-rendered on the animation's first frame.
  const navigationView = useMemo(renderNavigationView, [renderNavigationView])

  const openDrawer = useCallback(() => {
    if (pinned) return
    Keyboard.dismiss()
    setIsOpen(true)
    animatedValue.stopAnimation()
    Animated.timing(animatedValue, {
      toValue: 1,
      duration: DRAWER_DURATION,
      easing: Easing.out(value => Easing.cubic(value)),
      useNativeDriver: true,
    }).start()
  }, [animatedValue, pinned])

  const closeDrawer = useCallback(() => {
    if (pinned) return
    animatedValue.stopAnimation()
    Animated.timing(animatedValue, {
      toValue: 0,
      duration: DRAWER_DURATION,
      easing: Easing.in(value => Easing.cubic(value)),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setIsOpen(false)
    })
  }, [animatedValue, pinned])

  // 页面内切换方向时原地关闭抽屉，布局会按新的方向重新计算，无需重挂页面
  useEffect(() => {
    if (prevPositionRef.current == drawerPosition) return
    prevPositionRef.current = drawerPosition
    closeDrawer()
  }, [drawerPosition, closeDrawer])

  // 打开状态下切到宽屏（固定侧栏）再切回窄屏时，抽屉不应保持“已打开”状态。
  useEffect(() => {
    if (!pinned) return
    animatedValue.stopAnimation()
    animatedValue.setValue(0)
    setIsOpen(false)
  }, [animatedValue, pinned])

  useEffect(() => {
    if (!isOpen || pinned) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeDrawer()
      return true
    })
    return () => { subscription.remove() }
  }, [isOpen, closeDrawer, pinned])

  useEffect(() => {
    if (!isOpen || pinned) return
    return addMotionOverlay()
  }, [isOpen, pinned])

  useImperativeHandle(ref, () => ({
    openDrawer,
    closeDrawer,
    fixWidth() {
      // 自定义抽屉会在布局变化时自动重新计算宽度，这里仅保留原有接口
      setContainerWidth(width => width)
    },
  }), [openDrawer, closeDrawer])

  const handleLayout = useCallback((e: LayoutChangeEvent) => {
    const width = e.nativeEvent.layout.width
    setContainerWidth(prev => prev == width ? prev : width)
    containerRef.current?.measureInWindow((x) => {
      containerPageXRef.current = x
    })
  }, [])

  const edgePan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onStartShouldSetPanResponderCapture: (e) => {
      // 记录触摸起点，供后面的边缘判断使用
      touchStartXRef.current = e.nativeEvent.pageX
      return false
    },
    onMoveShouldSetPanResponder: (_, gesture) => {
      if (isOpen || !drawerWidth) return false
      if (Math.abs(gesture.dx) < 12 || Math.abs(gesture.dx) < Math.abs(gesture.dy)) return false
      const screenWidth = containerWidth || Dimensions.get('window').width
      const isEdgeStart = isDrawerEdgeStart(
        drawerPosition,
        touchStartXRef.current,
        containerPageXRef.current,
        screenWidth,
      )
      if (drawerPosition == 'left') return isEdgeStart && gesture.dx > 0
      return isEdgeStart && gesture.dx < 0
    },
    onPanResponderGrant: () => {
      animatedValue.stopAnimation()
      setIsOpen(true)
      animatedValue.setValue(0)
    },
    onPanResponderMove: (_, gesture) => {
      const dx = drawerPosition == 'left' ? gesture.dx : -gesture.dx
      animatedValue.setValue(drawerWidth ? Math.max(0, Math.min(1, dx / drawerWidth)) : 0)
    },
    onPanResponderRelease: (_, gesture) => {
      const dx = drawerPosition == 'left' ? gesture.dx : -gesture.dx
      const vx = drawerPosition == 'left' ? gesture.vx : -gesture.vx
      if (dx > drawerWidth * 0.35 || vx > 0.3) openDrawer()
      else closeDrawer()
    },
    onPanResponderTerminate: () => { closeDrawer() },
  }), [isOpen, drawerWidth, drawerPosition, containerWidth, animatedValue, openDrawer, closeDrawer])

  const panelPan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_, gesture) => {
      return isOpen && Math.abs(gesture.dx) > 8 && Math.abs(gesture.dx) > Math.abs(gesture.dy)
    },
    onPanResponderGrant: () => {
      animatedValue.stopAnimation()
    },
    onPanResponderMove: (_, gesture) => {
      const dx = drawerPosition == 'left' ? gesture.dx : -gesture.dx
      animatedValue.setValue(drawerWidth ? Math.max(0, Math.min(1, 1 + dx / drawerWidth)) : 1)
    },
    onPanResponderRelease: (_, gesture) => {
      const dx = drawerPosition == 'left' ? gesture.dx : -gesture.dx
      if (drawerWidth && 1 + dx / drawerWidth < 0.65) closeDrawer()
      else openDrawer()
    },
    onPanResponderTerminate: () => { openDrawer() },
  }), [isOpen, drawerWidth, drawerPosition, animatedValue, openDrawer, closeDrawer])

  const translateX = useMemo(() => animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [drawerPosition == 'left' ? -drawerWidth : drawerWidth, 0],
  }), [animatedValue, drawerPosition, drawerWidth])

  if (pinned) {
    return (
      <View ref={containerRef} style={styles.container} onLayout={handleLayout}>
        <View style={styles.pinnedRow}>
          <View style={[styles.pinnedNav, { width: pinnedWidth, borderRightColor: theme['c-border-background'] }]}>
            {navigationView}
          </View>
          <View style={styles.content}>{children}</View>
        </View>
      </View>
    )
  }

  return (
    <View ref={containerRef} style={styles.container} onLayout={handleLayout}>
      <View style={styles.content} {...edgePan.panHandlers}>
        {children}
      </View>
      <View style={styles.overlay} pointerEvents={isOpen ? 'auto' : 'none'}>
        {/* Keep the backdrop pressable only while open so it cannot swallow page touches. */}
        <Backdrop drawer opacity={animatedValue} onDismiss={isOpen ? closeDrawer : undefined} />
        <Animated.View
          {...panelPan.panHandlers}
          pointerEvents={isOpen ? 'auto' : 'none'}
          style={[
            styles.drawer,
            {
              width: drawerWidth,
              left: drawerPosition == 'left' ? 0 : undefined,
              right: drawerPosition == 'right' ? 0 : undefined,
              backgroundColor: theme['c-drawer'],
              borderWidth: theme['c-drawer-border'] === 'transparent' ? 0 : 1,
              borderColor: theme['c-drawer-border'],
              borderTopLeftRadius: drawerPosition == 'right' ? theme['r-drawer'] : 0,
              borderBottomLeftRadius: drawerPosition == 'right' ? theme['r-drawer'] : 0,
              borderTopRightRadius: drawerPosition == 'left' ? theme['r-drawer'] : 0,
              borderBottomRightRadius: drawerPosition == 'left' ? theme['r-drawer'] : 0,
              transform: [{ translateX }],
            },
            style,
          ]}
        >
          {navigationView}
        </Animated.View>
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
  },
  content: {
    flex: 1,
    minWidth: 0,
  },
  pinnedRow: {
    flex: 1,
    flexDirection: 'row',
    minWidth: 0,
  },
  pinnedNav: {
    flexShrink: 0,
    flexGrow: 0,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 20,
  },
  drawer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    zIndex: 1,
  },
})

export default DrawerLayoutFixed
