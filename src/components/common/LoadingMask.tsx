import { useState, useCallback, useMemo, useRef, forwardRef, useImperativeHandle } from 'react'
import { Animated } from 'react-native'
import { Backdrop } from '@/components/ui/backdrop'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import Loading from './Loading'

export interface LoadingMaskType {
  setVisible: (visible: boolean) => void
}

export default forwardRef<LoadingMaskType, {}>((_, ref) => {
  const t = useI18n()
  const animFade = useRef(new Animated.Value(0)).current
  const [maskVisible, setMaskVisible] = useState(false)
  const visibleRef = useRef(false)

  useImperativeHandle(ref, () => ({
    setVisible(visible: boolean) {
      if (visibleRef.current == visible) return
      visibleRef.current = visible
      visible ? handleShow() : handleHide()
    },
  }))

  const handleShow = useCallback(() => {
    setMaskVisible(true)

    Animated.timing(animFade, {
      toValue: 1,
      duration: 200,
      useNativeDriver: true,
    }).start()
  }, [animFade])

  const handleHide = useCallback(() => {
    Animated.timing(animFade, {
      toValue: 0,
      duration: 300,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished || visibleRef.current) return
      setMaskVisible(false)
    })
  }, [animFade])


  const maskComponent = useMemo(() => (
    <Animated.View style={{ ...styles.container, opacity: animFade }}>
      <Backdrop opacity={1} />
      <Loading size={25} label={t('list_loading')} />
    </Animated.View>
  ), [animFade, t])

  return maskVisible ? maskComponent : null
})

const styles = createStyle({
  container: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100%',
    height: '100%',
    zIndex: 10,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
  },
})
