import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { View, Animated, Easing, StyleSheet } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import { OVERLAY_COLOR } from '@/config/constant'
// import { useWindowSize } from '@/utils/hooks'
const HEADER_HEIGHT = 20

const DURATION_IN = 200
const DURATION_OUT = 160

interface Props {
  children: React.ReactNode
}

export interface ModalContentType {
  /** 先播放收起动画，再执行回调（例如关闭 overlay） */
  hide: (then?: () => void) => void
}

export default forwardRef<ModalContentType, Props>(({ children }, ref) => {
  const theme = useTheme()
  const anim = useRef(new Animated.Value(0)).current
  const hiddenRef = useRef(false)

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

  useImperativeHandle(ref, () => ({
    hide(then) {
      if (hiddenRef.current) return
      hiddenRef.current = true
      Animated.timing(anim, {
        toValue: 0,
        duration: DURATION_OUT,
        easing: Easing.in(value => Easing.cubic(value)),
        useNativeDriver: true,
      }).start(() => { then?.() })
    },
  }))

  return (
    <View style={styles.centeredView}>
      <Animated.View
        pointerEvents="none"
        style={{ ...StyleSheet.absoluteFill, backgroundColor: OVERLAY_COLOR, opacity: anim }}
      />
      <Animated.View style={{
        ...styles.modalView,
        backgroundColor: theme['c-content-background'],
        borderColor: theme['c-border-background'],
        opacity: anim,
        transform: [{
          scale: anim.interpolate({
            inputRange: [0, 1],
            outputRange: [0.94, 1],
          }),
        }],
      }}>
        <View style={styles.header}></View>
        {children}
      </Animated.View>
    </View>
  )
})


const styles = createStyle({
  centeredView: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalView: {
    maxWidth: '90%',
    minWidth: '60%',
    maxHeight: '78%',
    borderRadius: 0,
    borderWidth: 1,
    elevation: 3,
  },
  header: {
    flexGrow: 0,
    flexShrink: 0,
    flexDirection: 'row',
    height: HEADER_HEIGHT,
  },
})
