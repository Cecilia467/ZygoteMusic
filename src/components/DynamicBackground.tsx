import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Easing, Platform, StyleSheet, View, useWindowDimensions } from 'react-native'
import { useBgPic } from '@/store/common/hook'
import { defaultHeaders, useImageUri } from './common/Image'
import usePlayerMotion from './player/usePlayerMotion'
import { useForegroundScreen, useMotionOverlayActive } from '@/utils/motionVisibility'

// 先缩小并模糊，再放大到屏幕对角线以上。逐帧只变换图层，不重新解码或计算模糊。
const EDGE = 160
const CYCLE_MS = 24000
const ArtworkLight = memo(({ pic, active }: { pic: string, active: boolean }) => {
  const { width, height } = useWindowDimensions()
  // EdgeHTML/WebView drives Animated in JS (no native driver). Rotating two
  // huge blurred artwork layers every frame made the whole app (not just this
  // screen) feel sluggish, so the web/UWP build keeps the blurred artwork
  // static; Android keeps the native rotation/glow animation.
  const motion = usePlayerMotion() && Platform.OS !== 'web'
  const [ready, setReady] = useState(false)
  const phase = useRef(new Animated.Value(0)).current
  const source = useMemo(() => ({
    uri: pic.startsWith('/') ? `file://${pic}` : pic,
    headers: defaultHeaders,
    cache: 'force-cache' as const,
  }), [pic])
  const scale = Math.hypot(width, height) * 1.22 / EDGE

  useEffect(() => {
    if (!ready || !motion || !active) return
    let cancelled = false
    // 原生循环从当前角度开始转满一圈，返回时不会跳回起点。
    phase.stopAnimation(start => {
      if (cancelled) return
      const offset = start % 1
      phase.setValue(offset)
      Animated.loop(Animated.timing(phase, {
        toValue: offset + 1,
        duration: CYCLE_MS,
        easing: value => Easing.linear(value),
        isInteraction: false,
        useNativeDriver: true,
      })).start()
    })
    return () => {
      cancelled = true
      phase.stopAnimation()
    }
  }, [active, motion, phase, ready])

  const rotate = phase.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  const counter = phase.interpolate({ inputRange: [0, 1], outputRange: ['135deg', '-225deg'] })
  const glow = phase.interpolate({ inputRange: [0, 0.5, 1, 1.5, 2], outputRange: [0.18, 0.55, 0.18, 0.55, 0.18] })

  return (
    <View style={styles.canvas} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Animated.Image
        source={source}
        fadeDuration={0}
        resizeMethod="resize"
        blurRadius={16}
        onLoad={() => { setReady(true) }}
        onError={() => { setReady(false) }}
        style={[styles.image, { opacity: ready ? 1 : 0, transform: [{ scale }, { rotate }] }]}
      />
      {ready && motion && active && (
        <Animated.Image
          source={source}
          fadeDuration={0}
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
  // Web/UWP: remote artwork is fetched through the native bridge and resolved to
  // a data: URL; wait for it before mounting the blurred artwork layers.
  const resolvedPic = useImageUri(pic)
  const foreground = useForegroundScreen()
  const overlayActive = useMotionOverlayActive()
  // 覆盖的栈内页面保留静态壁纸但暂停旋转和流光；返回该页面时恢复当前角度。
  return resolvedPic ? <ArtworkLight key={pic} pic={resolvedPic} active={foreground == componentId && !overlayActive} /> : null
})

const styles = StyleSheet.create({
  canvas: { ...StyleSheet.absoluteFill, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(8, 9, 14, 0.66)' },
  image: { position: 'absolute', width: EDGE, height: EDGE },
})
