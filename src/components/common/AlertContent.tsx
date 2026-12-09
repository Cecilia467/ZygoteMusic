import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, type Ref } from 'react'
import { View, Pressable, ScrollView, Animated, Easing, StyleSheet, useWindowDimensions } from 'react-native'

import Text from '@/components/common/Text'
import ButtonPrimary from '@/components/common/ButtonPrimary'
import { Card, CardContent } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import type { AlertAction } from '@/utils/alert'
import { getLastPressPoint, type PressPoint } from '@/utils/pressPoint'
import { OVERLAY_COLOR } from '@/config/constant'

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
  const theme = useTheme()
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
    <Pressable style={styles.root} onPress={handleBackdropPress}>
      <Animated.View
        pointerEvents="none"
        style={{ ...StyleSheet.absoluteFill, backgroundColor: OVERLAY_COLOR, opacity: anim }}
      />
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
        <Pressable style={styles.cardFrame} onPress={() => {
          // 阻止点击卡片时触发遮罩关闭
        }}>
          <Card className="shrink gap-0 rounded-none border py-0 shadow-none" style={{
            backgroundColor: theme['c-content-background'],
            borderColor: theme['c-border-background'],
          }}>
            {title
              ? (
                  <>
                    <CardContent className="px-4 py-3">
                      <Text role="heading" style={styles.title} size={16} color={theme['c-font']}>{title}</Text>
                    </CardContent>
                    <Separator className="opacity-30" />
                  </>
                )
              : null}
            <CardContent className="shrink px-4 py-4">
              <ScrollView style={styles.messageBox} contentContainerStyle={styles.messageContent} keyboardShouldPersistTaps={'always'}>
                <Text size={14} color={theme['c-font']}>{message}</Text>
              </ScrollView>
            </CardContent>
            {actions.length
              ? (
                  <>
                    <Separator className="opacity-30" />
                    <CardContent className="px-4 py-3">
                      <View style={isColumn ? styles.btnsColumn : styles.btnsRow}>
                        {actions.map((action, index) => (
                          <ButtonPrimary
                            key={`${action.text}_${index}`}
                            variant={action.variant ?? 'outline'}
                            style={isColumn ? styles.btnFull : styles.btn}
                            onPress={() => { close(action.value) }}
                          >{action.text}</ButtonPrimary>
                        ))}
                      </View>
                    </CardContent>
                  </>
                )
              : null}
          </Card>
        </Pressable>
      </Animated.View>
    </Pressable>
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
  title: {
    fontWeight: '600',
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
