import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, type Ref } from 'react'
import { View, ScrollView, Animated, Easing, StyleSheet, useWindowDimensions } from 'react-native'

import { Text } from '@/components/ui/text'
import { Button } from '@/components/ui/button'
import { CardContent } from '@/components/ui/card'
import { DialogCard } from '@/components/ui/dialog-card'
import { Separator } from '@/components/ui/separator'
import { Backdrop } from '@/components/ui/backdrop'
import { createStyle } from '@/utils/tools'
import type { AlertAction } from '@/utils/alert'
import { getLastPressPoint, type PressPoint } from '@/utils/pressPoint'

const DURATION_IN = 200
const DURATION_OUT = 160

export interface AlertContentType {
  close: (value?: string) => void
}

export interface AlertContentProps {
  title?: string
  message?: string
  actions?: AlertAction[]
  bgClose?: boolean
  /** 点击遮罩 / 返回键关闭时返回的值 */
  cancelValue?: string
  /** 触发弹窗的屏幕坐标，动画以该点为缩放中心 */
  origin?: PressPoint | null
  onClosed: (value?: string) => void
}

/**
 * 弹窗卡片本体（遮罩 + 卡片 + 缩放动画）。
 * 既可用于 RNN overlay，也可直接嵌入 RN Modal，保证两种场景下的观感一致。
 *
 * 注意：缩放动画必须放在铺满窗口、位于 (0, 0) 的容器上，
 * 并用 transformOrigin 指定屏幕坐标作为缩放中心，
 * 否则 RN 默认以视图中心缩放，弹窗会偏移到右下角展开。
 */
export default forwardRef<AlertContentType, AlertContentProps>(({
  title = '',
  message = '',
  actions = [],
  bgClose = true,
  cancelValue,
  origin,
  onClosed,
}, ref: Ref<AlertContentType>) => {
  const anim = useRef(new Animated.Value(0)).current
  const closingRef = useRef(false)
  const windowSize = useWindowDimensions()
  // 优先使用发起请求时记录的触发坐标，避免等待渲染期间触摸点过期
  const pressPoint = useMemo(() => origin ?? getLastPressPoint(600), [origin])
  const originX = pressPoint?.x ?? windowSize.width / 2
  const originY = pressPoint?.y ?? windowSize.height / 2

  // 入场动画：遮罩淡入 + 卡片从触发位置展开
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      Animated.timing(anim, {
        toValue: 1,
        duration: DURATION_IN,
        easing: Easing.out(value => Easing.cubic(value)),
        useNativeDriver: true,
      }).start()
    })
    return () => { cancelAnimationFrame(frame) }
  }, [anim])

  const close = (value?: string) => {
    if (closingRef.current) return
    closingRef.current = true
    Animated.timing(anim, {
      toValue: 0,
      duration: DURATION_OUT,
      easing: Easing.in(value => Easing.cubic(value)),
      useNativeDriver: true,
    }).start(() => {
      // 动画结束后再关闭，避免弹窗“闪现”消失
      onClosed(value)
    })
  }

  useImperativeHandle(ref, () => ({ close }))

  const handleBackdropPress = () => {
    if (!bgClose) return
    close(cancelValue)
  }

  const isColumn = actions.length > 2

  return (
    <View style={styles.root}>
      <Backdrop opacity={anim} onDismiss={handleBackdropPress} />
      <Animated.View
        pointerEvents="box-none"
        style={{
          ...styles.content,
          opacity: anim,
          transformOrigin: [originX, originY, 0],
          transform: [{
            scale: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [0.9, 1],
            }),
          }],
        }}
      >
        <View style={styles.cardFrame} onStartShouldSetResponder={() => true}>
          <DialogCard title={title}>
            <CardContent className="shrink px-4 py-4">
              <ScrollView
                overScrollMode="never"
                bounces={false}
                style={styles.messageBox}
                contentContainerStyle={styles.messageContent}
                keyboardShouldPersistTaps={'always'}
              >
                <Text size={14}>{message}</Text>
              </ScrollView>
            </CardContent>
            {actions.length
              ? (
                  <>
                    <Separator className="opacity-30" />
                    <CardContent className="px-4 py-3">
                      <View style={isColumn ? styles.btnsColumn : styles.btnsRow}>
                        {actions.map((action, index) => (
                          <Button size="compact"
                            key={`${action.text}_${index}`}
                            variant={action.variant ?? 'outline'}
                            style={isColumn ? styles.btnFull : styles.btn}
                            onPress={() => { close(action.value) }}
                          >{action.text}</Button>
                        ))}
                      </View>
                    </CardContent>
                  </>
                )
              : null}
          </DialogCard>
        </View>
      </Animated.View>
    </View>
  )
})

const styles = createStyle({
  root: {
    flex: 1,
  },
  content: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  cardFrame: {
    width: '100%',
    maxWidth: 480,
    flexShrink: 1,
  },
  messageBox: {
    flexGrow: 0,
    flexShrink: 1,
    maxHeight: 360,
  },
  messageContent: {
    paddingRight: 2,
  },
  btnsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  btnsColumn: {
    flexDirection: 'column',
    gap: 8,
  },
  btn: {
    flexGrow: 1,
    flexShrink: 1,
    marginRight: 0,
  },
  btnFull: {
    width: '100%',
    marginRight: 0,
  },
})
