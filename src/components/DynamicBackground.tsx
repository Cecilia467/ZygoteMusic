import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native'
import { useBgPic } from '@/store/common/hook'
import { useNavigationComponentDidAppear, useNavigationComponentDidDisappear } from '@/navigation/hooks'
import { defaultHeaders } from './common/Image'
import usePlayerMotion from './player/usePlayerMotion'

// 先缩小并模糊，再放大到屏幕对角线以上。逐帧只变换图层，不重新解码或计算模糊。
const EDGE = 160
const ArtworkLight = memo(({ pic }: { pic: string }) => {
  const { width, height } = useWindowDimensions()
  const motion = usePlayerMotion()
  const [ready, setReady] = useState(false)
  const phase = useRef(new Animated.Value(0)).current
  const source = useMemo(() => ({
    uri: pic.startsWith('/') ? `file://${pic}` : pic,
    headers: defaultHeaders,
    cache: 'force-cache' as const,
  }), [pic])
  const scale = Math.hypot(width, height) * 1.22 / EDGE

  useEffect(() => {
    if (!ready || !motion) return
    const loop = Animated.loop(Animated.timing(phase, {
      toValue: 1,
      duration: 48000,
      easing: value => Easing.linear(value),
      isInteraction: false,
      useNativeDriver: true,
    }))
    loop.start()
    return () => {
      loop.stop()
      phase.setValue(0)
    }
  }, [motion, phase, ready])

  const rotate = phase.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  const counter = phase.interpolate({ inputRange: [0, 1], outputRange: ['135deg', '-225deg'] })
  const glow = phase.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.18, 0.55, 0.18] })

  return (
    <View style={styles.canvas} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Animated.Image
        source={source}
        resizeMethod="resize"
        blurRadius={16}
        onLoad={() => { setReady(true) }}
        onError={() => { setReady(false) }}
        style={[styles.image, { opacity: ready ? 1 : 0, transform: [{ scale }, { rotate }] }]}
      />
      {ready && motion && (
        <Animated.Image
          source={source}
          resizeMethod="resize"
          blurRadius={16}
          style={[styles.image, { opacity: glow, transform: [{ scale: scale * 1.18 }, { rotate: counter }] }]}
        />
      )}
      {ready && <View style={styles.shade} />}
    </View>
  )
})

export default memo(function DynamicBackground({ componentId }: { componentId: string }) {
  const pic = useBgPic()
  const [visible, setVisible] = useState(true)
  useNavigationComponentDidAppear(componentId, useCallback(() => { setVisible(true) }, []))
  useNavigationComponentDidDisappear(componentId, useCallback(() => { setVisible(false) }, []))
  return visible && pic ? <ArtworkLight key={pic} pic={pic} /> : null
})

const styles = StyleSheet.create({
  canvas: { ...StyleSheet.absoluteFill, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(8, 9, 14, 0.66)' },
  image: { position: 'absolute', width: EDGE, height: EDGE },
})
