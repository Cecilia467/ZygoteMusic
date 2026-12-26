import { useEffect, useImperativeHandle, forwardRef, useState, useMemo, useRef, type ComponentProps } from 'react'
import { Modal, TouchableWithoutFeedback, View, Animated, Easing, StyleSheet, useWindowDimensions, type ModalProps as _ModalProps } from 'react-native'
import { getLastPressPoint, setLastPressPoint } from '@/utils/pressPoint'
import { addModalLayer, removeModalLayer } from '@/utils/modalLayer'
import { addMotionOverlay } from '@/utils/motionVisibility'
import { closeAlertForLayer, hasAlertForLayer } from '@/utils/alert'
import ModalAlertHost from './ModalAlertHost'
import { Backdrop } from '@/components/ui/backdrop'

export type ModalAnimation = 'fade' | 'scale' | 'slide-top' | 'slide-bottom' | 'slide-left' | 'slide-right' | 'none'

export interface ModalProps extends Omit<_ModalProps, 'visible' | 'animationType'> {
  onHide?: () => void
  /**
   * 按返回键是否隐藏
   */
  keyHide?: boolean
  /**
   * 点击背景是否隐藏
   */
  bgHide?: boolean
  /**
   * 弹出/收起动画。收起时严格按出现方向返回，避免突兀的淡出或横移
   */
  animationType?: ModalAnimation
  /**
   * scale 动画的缩放中心（屏幕坐标），默认为屏幕中心。
   * 菜单等控件传入触发点的坐标，实现“从触发处展开、收回触发处”
   */
  animationOrigin?: { x: number, y: number }
  /**
   * 是否作为确认弹窗的宿主。弹窗打开时确认框会渲染在同一个窗口内，
   * 保证不会被该弹窗遮挡；菜单等临时弹窗应设为 false。
   */
  alertHost?: boolean
}


export interface ModalType {
  setVisible: (visible: boolean, origin?: { x: number, y: number }) => void
}

const DURATION_IN = 220
const DURATION_OUT = 180

export default forwardRef<ModalType, ModalProps>(({
  onHide = () => {},
  keyHide = true,
  bgHide = true,
  animationType = 'fade',
  animationOrigin,
  alertHost = true,
  children,
  ...props
}: ModalProps, ref) => {
  const [visible, setVisible] = useState(false)
  const [origin, setOrigin] = useState<{ x: number, y: number } | null>(null)
  const animatedValue = useRef(new Animated.Value(0)).current
  const layerIdRef = useRef<string | null>(null)
  const overlayReleaseRef = useRef<(() => void) | null>(null)
  const visibleRef = useRef(false)
  const closingRef = useRef(false)
  const startedRef = useRef(false)
  const windowSize = useWindowDimensions()

  const startShowAnimation = () => {
    closingRef.current = false
    startedRef.current = true
    Animated.timing(animatedValue, {
      toValue: 1,
      duration: DURATION_IN,
      easing: Easing.out(value => Easing.cubic(value)),
      useNativeDriver: true,
    }).start()
  }

  const show = (originOverride?: { x: number, y: number }) => {
    if (visibleRef.current && !closingRef.current) return
    // 注册为确认弹窗宿主，让弹窗内的确认框渲染在同一个窗口内
    if (layerIdRef.current == null && alertHost) layerIdRef.current = addModalLayer()
    // 弹窗或菜单显示期间暂停壁纸动画，把 GPU 留给弹窗自身的动画
    overlayReleaseRef.current ??= addMotionOverlay()
    // 在打开瞬间记录缩放中心：优先使用调用方传入的坐标，其次使用触发位置
    setOrigin(originOverride ?? animationOrigin ?? getLastPressPoint() ?? null)
    if (visibleRef.current) {
      // 收起动画尚未结束时再次打开：从当前位置直接回到完全展开，不丢这次打开请求
      animatedValue.stopAnimation()
      startShowAnimation()
      return
    }
    visibleRef.current = true
    closingRef.current = false
    startedRef.current = false
    animatedValue.setValue(0)
    setVisible(true)
    // 原生 Dialog 挂载并完成首次布局后，再由 onLayout 启动动画，
    // 避免在窗口尚未显示时就开始计时，用户只看到动画的尾巴。
  }

  const handleContentLayout = () => {
    if (!visibleRef.current || closingRef.current || startedRef.current) return
    startShowAnimation()
  }

  const hide = () => {
    if (!visibleRef.current || closingRef.current) return
    closingRef.current = true
    // 先注销层级，这样弹窗内待确认的确认框会迁移到下一个宿主，不会随窗口关闭一起消失
    if (layerIdRef.current != null) {
      removeModalLayer(layerIdRef.current)
      layerIdRef.current = null
    }
    animatedValue.stopAnimation()
    Animated.timing(animatedValue, {
      toValue: 0,
      duration: DURATION_OUT,
      easing: Easing.in(value => Easing.cubic(value)),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) return
      visibleRef.current = false
      closingRef.current = false
      startedRef.current = false
      overlayReleaseRef.current?.()
      overlayReleaseRef.current = null
      setVisible(false)
      onHide()
    })
  }

  const handleRequestClose = () => {
    // 有确认框时，返回键先关闭确认框
    if (layerIdRef.current != null && closeAlertForLayer(layerIdRef.current)) return
    if (keyHide) hide()
  }
  const handleBgClose = () => {
    // 有确认框时，不关闭底下的弹窗
    if (layerIdRef.current != null && hasAlertForLayer(layerIdRef.current)) return
    if (bgHide) hide()
  }

  useImperativeHandle(ref, () => ({
    setVisible(_visible, origin) {
      if (_visible) show(origin)
      else hide()
    },
  }))

  useEffect(() => () => {
    if (layerIdRef.current != null) {
      removeModalLayer(layerIdRef.current)
      layerIdRef.current = null
    }
    overlayReleaseRef.current?.()
    overlayReleaseRef.current = null
    animatedValue.stopAnimation()
  }, [animatedValue])

  // 内容只做位移/缩放，遮罩单独淡入淡出，避免整个屏幕（含遮罩）跟着滑动
  const originX = origin?.x ?? windowSize.width / 2
  const originY = origin?.y ?? windowSize.height / 2
  const contentStyle = useMemo<ComponentProps<typeof Animated.View>['style']>(() => {
    switch (animationType) {
      case 'none':
        return null
      case 'scale':
        return {
          opacity: animatedValue,
          // 直接指定屏幕坐标系下的缩放中心，避免默认以视图中心缩放导致从右下角展开
          transformOrigin: [originX, originY, 0],
          transform: [{
            scale: animatedValue.interpolate({
              inputRange: [0, 1],
              outputRange: [0.85, 1],
            }),
          }],
        }
      case 'slide-top':
        return {
          transform: [{
            translateY: animatedValue.interpolate({
              inputRange: [0, 1],
              outputRange: [-windowSize.height, 0],
            }),
          }],
        }
      case 'slide-bottom':
        return {
          transform: [{
            translateY: animatedValue.interpolate({
              inputRange: [0, 1],
              outputRange: [windowSize.height, 0],
            }),
          }],
        }
      case 'slide-left':
        return {
          transform: [{
            translateX: animatedValue.interpolate({
              inputRange: [0, 1],
              outputRange: [-windowSize.width, 0],
            }),
          }],
        }
      case 'slide-right':
        return {
          transform: [{
            translateX: animatedValue.interpolate({
              inputRange: [0, 1],
              outputRange: [windowSize.width, 0],
            }),
          }],
        }
      case 'fade':
      default:
        return null
    }
  }, [animationType, animatedValue, originX, originY, windowSize.height, windowSize.width])

  const backdropOpacity = animationType == 'fade' ? animatedValue : animatedValue.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, 1, 1],
  })

  const layerId = layerIdRef.current

  return (
    <Modal
      transparent={true}
      hardwareAccelerated={true}
      statusBarTranslucent={true}
      visible={visible}
      onRequestClose={handleRequestClose}
      {...props}
      animationType="none"
    >
      <TouchableWithoutFeedback onPress={handleBgClose}>
        <View
          style={{ flex: 1 }}
          onStartShouldSetResponderCapture={(e) => {
            // 弹窗是独立的窗口，屏幕根节点收不到这里的触摸，
            // 在这里记录，保证从弹窗内再打开的弹窗也能从触发位置展开
            const { pageX, pageY } = e.nativeEvent
            setLastPressPoint(pageX, pageY)
            return false
          }}
        >
          <Backdrop opacity={backdropOpacity} />
          <Animated.View style={[{ flex: 1 }, contentStyle]} onLayout={handleContentLayout}>
            {children}
          </Animated.View>
        </View>
      </TouchableWithoutFeedback>
      {layerId != null
        ? (
            <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
              <ModalAlertHost layerId={layerId} />
            </View>
          )
        : null}
    </Modal>
  )
})
