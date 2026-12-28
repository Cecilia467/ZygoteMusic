import { createElement, memo, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Easing, Platform, StyleSheet, View, useWindowDimensions } from 'react-native'
import { useBgPic } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { resolveThemeStyle } from '@/theme/switch'
import { getImageHeaders, useImageUri } from '@/components/common/Image'
import usePlayerMotion from './player/usePlayerMotion'
import { useForegroundScreen, useMotionOverlayActive } from '@/utils/motionVisibility'

// 先缩小并模糊，再放大到屏幕对角线以上。逐帧只变换图层，不重新解码或计算模糊。
const EDGE = 160
const CYCLE_MS = 24000

// 比最初的 16dp / 48px 采样更重，背景更接近柔和色块，同时保留缓慢流动的层次。
export const BACKGROUND_BLUR = {
  nativeRadius: 28,
  webSampleSize: 32,
  webBoxPasses: [3, 2] as const,
} as const

const NativeArtworkLight = memo(({ pic, active }: { pic: string, active: boolean }) => {
  const { width, height } = useWindowDimensions()
  const motion = usePlayerMotion()
  const [ready, setReady] = useState(false)
  const phase = useRef(new Animated.Value(0)).current
  const source = useMemo(() => ({
    uri: pic.startsWith('//') ? `https:${pic}` : pic.startsWith('/') ? `file://${pic}` : pic,
    headers: getImageHeaders(pic),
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
        blurRadius={BACKGROUND_BLUR.nativeRadius}
        onLoad={() => { setReady(true) }}
        onError={() => { setReady(false) }}
        style={[styles.image, { opacity: ready ? 1 : 0, transform: [{ scale }, { rotate }] }]}
      />
      {ready && motion && active && (
        <Animated.Image
          source={source}
          fadeDuration={0}
          resizeMethod="resize"
          blurRadius={BACKGROUND_BLUR.nativeRadius}
          style={[styles.image, { opacity: glow, transform: [{ scale: scale * 1.18 }, { rotate: counter }] }]}
        />
      )}
      {ready && <View style={styles.shade} />}
    </View>
  )
})

// ---------------------------------------------------------------------------
// Web / UWP (EdgeHTML): CSS `filter: blur()` is not supported by EdgeHTML
// (CSS.supports('filter','blur(16px)') === false), so RNW's blurRadius did
// nothing and the background showed a hard, sharp artwork. EdgeHTML also has
// no native Animated driver, so rotating two huge layers from JS every frame
// was expensive. Instead we pre-blur the artwork once in a small canvas
// (downscale + box blur + smooth upscale) and animate the already-blurred
// layers with CSS keyframes (compositor friendly, zero per-frame JS).
// ---------------------------------------------------------------------------

const BLUR_STYLES_ID = 'zygote-dynamic-bg-styles'
const ensureBlurStyles = () => {
  const doc = (globalThis as any).document
  if (!doc || doc.getElementById(BLUR_STYLES_ID)) return
  const style = doc.createElement('style')
  style.id = BLUR_STYLES_ID
  style.textContent = [
    '@keyframes zygote-bg-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}',
    '@keyframes zygote-bg-spin-rev{from{transform:rotate(135deg)}to{transform:rotate(-225deg)}}',
    '@keyframes zygote-bg-glow{0%{opacity:0.18}50%{opacity:0.55}100%{opacity:0.18}}',
  ].join('\n')
  doc.head.appendChild(style)
}

const boxBlur = (data: Uint8ClampedArray, width: number, height: number, radius: number) => {
  const source = new Uint8ClampedArray(data)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0; let g = 0; let b = 0; let a = 0; let count = 0
      for (let dy = -radius; dy <= radius; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= height) continue
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= width) continue
          const i = (ny * width + nx) * 4
          r += source[i]
          g += source[i + 1]
          b += source[i + 2]
          a += source[i + 3]
          count++
        }
      }
      const o = (y * width + x) * 4
      data[o] = r / count
      data[o + 1] = g / count
      data[o + 2] = b / count
      data[o + 3] = a / count
    }
  }
}

/** Draw the artwork into a tiny canvas, blur it and return a small PNG data URL. */
const createBlurredArtwork = async(sourceUrl: string): Promise<string> => new Promise((resolve, reject) => {
  const doc = (globalThis as any).document
  const img = new (globalThis as any).Image()
  // Ask for CORS so the blurred canvas is not tainted by remote covers that
  // send `Access-Control-Allow-Origin`. Without this every cross-origin cover
  // makes `getImageData` throw and the background silently falls back to an
  // unblurred image. Covers without CORS fail `onerror` and use the CSS-blur
  // fallback below instead of a sharp wallpaper.
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    try {
      const SW = BACKGROUND_BLUR.webSampleSize
      const SH = BACKGROUND_BLUR.webSampleSize
      const naturalW = Number(img.naturalWidth || img.width)
      const naturalH = Number(img.naturalHeight || img.height)
      if (!naturalW || !naturalH) throw new Error('empty image')
      const crop = Math.min(naturalW, naturalH)
      const sx = (naturalW - crop) / 2
      const sy = (naturalH - crop) / 2
      const small = doc.createElement('canvas')
      small.width = SW
      small.height = SH
      const sctx = small.getContext('2d')
      if (!sctx) throw new Error('2d context unavailable')
      sctx.imageSmoothingEnabled = true
      sctx.drawImage(img, sx, sy, crop, crop, 0, 0, SW, SH)
      const imageData = sctx.getImageData(0, 0, SW, SH) as { data: Uint8ClampedArray }
      // 更小的采样画布加上两遍更强的 box blur，让 Web 预模糊与原生观感接近。
      for (const radius of BACKGROUND_BLUR.webBoxPasses) boxBlur(imageData.data, SW, SH, radius)
      sctx.putImageData(imageData, 0, 0)
      const out = doc.createElement('canvas')
      out.width = EDGE
      out.height = EDGE
      const octx = out.getContext('2d')
      if (!octx) throw new Error('2d context unavailable')
      octx.imageSmoothingEnabled = true
      octx.drawImage(small, 0, 0, EDGE, EDGE)
      resolve(String(out.toDataURL('image/png')))
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  }
  img.onerror = () => { reject(new Error('background image load failed')) }
  img.src = sourceUrl
})

const WebArtworkLight = memo(({ pic, active }: { pic: string, active: boolean }) => {
  const { width, height } = useWindowDimensions()
  const motion = usePlayerMotion()
  const [blurredUri, setBlurredUri] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    ensureBlurStyles()
  }, [])

  useEffect(() => {
    let cancelled = false
    setBlurredUri(null)
    setFailed(false)
    void createBlurredArtwork(pic).then(url => {
      if (!cancelled) setBlurredUri(url)
    }).catch(() => {
      if (!cancelled) setFailed(true)
    })
    return () => { cancelled = true }
  }, [pic])

  const scale = Math.hypot(width, height) * 1.22 / EDGE
  const animate = motion && active
  const background = blurredUri
    ? `url("${blurredUri}")`
    : failed ? `url("${pic}")` : undefined
  // `blurredUri` is already pre-blurred; when the canvas path fails (remote
  // cover without CORS) blur the raw image with CSS so the fallback still looks
  // like a background instead of a sharp cover.
  const fallbackBlur = failed ? { filter: 'blur(24px)' } : undefined

  return (
    <View style={styles.canvas} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {background ? (
        createElement('div', { style: { position: 'absolute', width: EDGE, height: EDGE, transform: `scale(${scale})` } as any },
          createElement('div', {
            style: {
              width: '100%',
              height: '100%',
              backgroundImage: background,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              animation: animate ? 'zygote-bg-spin 64s linear infinite' : 'none',
              willChange: 'transform',
              ...fallbackBlur,
            } as any,
          }),
        )
      ) : null}
      {background && blurredUri && animate ? (
        createElement('div', { style: { position: 'absolute', width: EDGE, height: EDGE, transform: `scale(${scale * 1.18})` } as any },
          createElement('div', {
            style: {
              width: '100%',
              height: '100%',
              backgroundImage: background,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              animation: 'zygote-bg-spin-rev 44s linear infinite, zygote-bg-glow 8s ease-in-out infinite',
              willChange: 'transform, opacity',
            } as any,
          }),
        )
      ) : null}
      {background && <View style={styles.shade} />}
    </View>
  )
})

const ArtworkLight = memo((props: { pic: string, active: boolean }) => {
  return Platform.OS === 'web' ? <WebArtworkLight {...props} /> : <NativeArtworkLight {...props} />
})

export default memo(function DynamicBackground({ componentId }: { componentId: string }) {
  const pic = useBgPic()
  // Web/UWP: remote artwork is fetched through the native bridge and resolved to
  // a blob: URL; wait for it before mounting the blurred artwork layers.
  const resolvedPic = useImageUri(pic)
  const foreground = useForegroundScreen()
  const overlayActive = useMotionOverlayActive()
  const themeStyle = useSettingValue('theme.style')
  const themeSwitching = useSettingValue('theme.switch')
  // 动态封面仅默认（通透）主题可用；实验主题始终使用纯色/实心表面。
  if (resolveThemeStyle(themeStyle, themeSwitching) !== 'translucent') return null
  // 被覆盖的栈内页面保留静态壁纸但暂停旋转和流光；返回该页面时恢复当前角度。
  return resolvedPic ? <ArtworkLight key={pic} pic={resolvedPic} active={foreground == componentId && !overlayActive} /> : null
})

const styles = StyleSheet.create({
  canvas: { ...StyleSheet.absoluteFill, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(8, 9, 14, 0.66)' },
  image: { position: 'absolute', width: EDGE, height: EDGE },
})
