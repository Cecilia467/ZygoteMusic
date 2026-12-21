import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { View, Animated, Easing } from 'react-native'
import { Backdrop } from '@/components/ui/backdrop'
import { createStyle } from '@/utils/tools'
import { DialogCard } from '@/components/ui/dialog-card'

const DURATION_IN = 200
const DURATION_OUT = 160

interface Props {
  title: string
  children: React.ReactNode
}

export interface ModalContentType {
  /** 先播放收起动画，再执行回调（例如关闭 overlay） */
  hide: (then?: () => void) => void
}

export default forwardRef<ModalContentType, Props>(({ title, children }, ref) => {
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
      <Backdrop opacity={anim} />
      <Animated.View style={{
        ...styles.modalView,
        opacity: anim,
        transform: [{
          scale: anim.interpolate({
            inputRange: [0, 1],
            outputRange: [0.94, 1],
          }),
        }],
      }}>
        <DialogCard title={title}>{children}</DialogCard>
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
    overflow: 'hidden',
  },
})
