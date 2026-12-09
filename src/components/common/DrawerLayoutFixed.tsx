import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import {
  Animated,
  BackHandler,
  Dimensions,
  Easing,
  Keyboard,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { type COMPONENT_IDS } from '@/config/constant'

interface Props {
  visibleNavNames: COMPONENT_IDS[]
  widthPercentage: number
  widthPercentageMax?: number
  drawerPosition?: 'left' | 'right'
  renderNavigationView: () => React.ReactNode
  drawerBackgroundColor?: string
  style?: StyleProp<ViewStyle>
  children: React.ReactNode
}

export interface DrawerLayoutFixedType {
  openDrawer: () => void
  closeDrawer: () => void
  fixWidth: () => void
}

const DRAWER_DURATION = 220
const EDGE_SIZE = 24

const DrawerLayoutFixed = forwardRef<DrawerLayoutFixedType, Props>(({
  widthPercentage,
  widthPercentageMax,
  drawerPosition = 'left',
  renderNavigationView,
  drawerBackgroundColor = 'white',
  style,
  children,
}, ref) => {
  const [containerWidth, setContainerWidth] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const animatedValue = useRef(new Animated.Value(0)).current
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

  const openDrawer = useCallback(() => {
    Keyboard.dismiss()
    setIsOpen(true)
    animatedValue.stopAnimation()
    Animated.timing(animatedValue, {
      toValue: 1,
      duration: DRAWER_DURATION,
      easing: Easing.out(value => Easing.cubic(value)),
      useNativeDriver: false,
    }).start()
  }, [animatedValue])

  const closeDrawer = useCallback(() => {
    animatedValue.stopAnimation()
    Animated.timing(animatedValue, {
      toValue: 0,
      duration: DRAWER_DURATION,
      easing: Easing.in(value => Easing.cubic(value)),
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) setIsOpen(false)
    })
  }, [animatedValue])

  // 页面内切换方向时原地关闭抽屉，布局会按新的方向重新计算，无需重挂页面
  useEffect(() => {
    if (prevPositionRef.current == drawerPosition) return
    prevPositionRef.current = drawerPosition
    closeDrawer()
  }, [drawerPosition, closeDrawer])

  useEffect(() => {
    if (!isOpen) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeDrawer()
      return true
    })
    return () => { subscription.remove() }
  }, [isOpen, closeDrawer])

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
      if (drawerPosition == 'left') return touchStartXRef.current <= EDGE_SIZE && gesture.dx > 0
      return touchStartXRef.current >= screenWidth - EDGE_SIZE && gesture.dx < 0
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
      if (dx > drawerWidth * 0.35 || gesture.vx > 0.3) openDrawer()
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
      animatedValue.setValue(drawerWidth ? Math.max(0, Math.min(1, 1 - dx / drawerWidth)) : 1)
    },
    onPanResponderRelease: (_, gesture) => {
      const dx = drawerPosition == 'left' ? gesture.dx : -gesture.dx
      if (drawerWidth && 1 - dx / drawerWidth < 0.65) closeDrawer()
      else openDrawer()
    },
    onPanResponderTerminate: () => { openDrawer() },
  }), [isOpen, drawerWidth, drawerPosition, animatedValue, openDrawer, closeDrawer])

  const translateX = useMemo(() => animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [drawerPosition == 'left' ? -drawerWidth : drawerWidth, 0],
  }), [animatedValue, drawerPosition, drawerWidth])

  const scrimOpacity = useMemo(() => animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.45],
  }), [animatedValue])

  return (
    <View style={styles.container} onLayout={handleLayout}>
      <View style={styles.content} {...edgePan.panHandlers}>
        {children}
      </View>
      <View style={styles.overlay} pointerEvents={isOpen ? 'auto' : 'none'}>
        <Animated.View style={[styles.scrim, { opacity: scrimOpacity }]}>
          <Pressable style={styles.scrimPress} onPress={closeDrawer} />
        </Animated.View>
        <Animated.View
          {...panelPan.panHandlers}
          style={[
            styles.drawer,
            {
              width: drawerWidth,
              left: drawerPosition == 'left' ? 0 : undefined,
              right: drawerPosition == 'right' ? 0 : undefined,
              backgroundColor: drawerBackgroundColor,
              transform: [{ translateX }],
            },
            style,
          ]}
        >
          {renderNavigationView()}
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
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 20,
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#000',
  },
  scrimPress: {
    flex: 1,
  },
  drawer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    zIndex: 1,
  },
})

export default DrawerLayoutFixed
