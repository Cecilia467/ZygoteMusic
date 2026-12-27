// Web implementation of src/components/common/Image.tsx.
//
// The original is built around React Native's Image plus FastImage-specific
// fields (`headers`, `cache`, `resizeMethod`, `fadeDuration`). react-native-web
// renders a plain <img>, so this shim keeps the same public API, theme-aware
// empty state and error fallback, while loading remote artwork normally.
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import { type ComponentProps, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, type ViewProps, StyleSheet, Image as RNImage } from 'react-native'
import { Icon } from '@/components/ui/icon'
import { useLayout } from '@/utils/hooks'
import { bridge } from '@web/bridge'
import {
  clearRemoteImageCache,
  getCachedRemoteImage,
  isRemoteImage,
  loadRemoteImage,
  releaseRemoteImage,
  retainRemoteImage,
} from './image-loader'

// Uniwind adds `className` support to RNW's View at build time; the RN type
// definitions used for editor IntelliSense do not know about it.
const ClassNameView = View as any

export interface ImageProps extends ViewProps {
  style: ComponentProps<typeof RNImage>['style']
  url?: string | number | null
  cache?: boolean
  thumbnailSize?: number
  resizeMode?: ComponentProps<typeof RNImage>['resizeMode']
  onError?: (url: string | number) => void
}

export const defaultHeaders = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
}

const EmptyPic = memo(({ style, nativeID, thumbnailSize }: Pick<ImageProps, 'style' | 'nativeID' | 'thumbnailSize'>) => {
  const theme = useTheme()
  const { onLayout, width } = useLayout()
  const size = (thumbnailSize ?? width) * 0.46

  return (
    <ClassNameView className="bg-muted" style={StyleSheet.compose(styles.emptyPic, style)} onLayout={thumbnailSize == null ? onLayout : undefined} nativeID={nativeID}>
      {size > 0 ? <Icon name="album" rawSize={size} color={theme['c-font-label']} /> : null}
    </ClassNameView>
  )
})

const toUri = (url: string | number | null | undefined) => {
  if (typeof url === 'number') return undefined
  if (!url) return undefined
  if (url.startsWith('/')) return 'file://' + url
  return url
}

// UWP WebView: direct <img src="http://…"> requests to third-party cover hosts are
// unreliable (mixed-content / AppContainer network behaviour), while the native
// HTTP bridge reaches them fine. Load remote images through the bridge, turn the
// bytes into a short blob: URL (far lighter for the DOM and EdgeHTML's style
// engine than a 100–300 KB base64 data: URL per image) and cache it. The loader
// (./image-loader.ts) goes through the fetch-proxy transport policy (HTTP-first
// for safe GETs, bounded TLS fallback) with a small concurrency limit so a
// 38-row result list cannot fire 38 image requests at once. Local files, data:
// and blob: URLs pass through unchanged; plain browsers keep the original URL.
const loadRemote = (uri: string) => loadRemoteImage(uri, { headers: defaultHeaders })

/**
 * Resolve an image URL to something the WebView can render. In UWP remote images
 * are fetched by the native bridge and returned as blob: URLs; elsewhere this is
 * the plain URL (with the same `/path → file://` rule as before).
 *
 * `onLoadError` is called once when the bridged fetch fails, so callers can run
 * their error fallback (e.g. comment avatar → default avatar) even though no
 * <img> was ever rendered (audit S-13).
 */
export const useImageUri = (url?: string | number | null, onLoadError?: (url: string | number) => void): string | undefined => {
  const uri = useMemo(() => toUri(url), [url])
  const shouldBridge = !!uri && bridge.available && isRemoteImage(uri)
  const onLoadErrorRef = useRef(onLoadError)
  onLoadErrorRef.current = onLoadError
  const [resolved, setResolved] = useState<string | undefined>(() => {
    if (!uri) return undefined
    if (!shouldBridge) return uri
    return getCachedRemoteImage(uri)
  })
  useEffect(() => {
    if (!uri) { setResolved(undefined); return }
    if (!bridge.available || !isRemoteImage(uri)) { setResolved(uri); return }
    const cached = getCachedRemoteImage(uri)
    if (cached) { setResolved(cached); return }
    let cancelled = false
    setResolved(undefined)
    loadRemote(uri).then(dataUrl => {
      if (!cancelled) setResolved(dataUrl)
    }).catch(() => {
      // Keep the placeholder and notify the caller so its error fallback runs.
      if (cancelled) return
      setResolved(undefined)
      if (url != null) onLoadErrorRef.current?.(url)
    })
    return () => { cancelled = true }
  }, [uri])
  // Track who is displaying a blob URL so evicted/cleared blobs are revoked only
  // after the last <Image> using them has gone away.
  useEffect(() => {
    if (!resolved || !bridge.available || !isRemoteImage(uri || '') || resolved === uri) return
    if (resolved.indexOf('blob:') !== 0) return
    retainRemoteImage(resolved)
    return () => { releaseRemoteImage(resolved) }
  }, [resolved, uri])
  return resolved
}

const Image = memo(({ url, cache: _cache, resizeMode = 'cover', thumbnailSize, style, onError, nativeID }: ImageProps) => {
  const [isError, setError] = useState(false)
  const handleError = useCallback(() => {
    setError(true)
    onError?.(url!)
  }, [onError, url])
  useEffect(() => {
    setError(false)
  }, [url])
  // A bridged fetch failure happens before <img> renders; route it through the
  // same error path so `onError` fires once and the placeholder is shown.
  const uri = useImageUri(url, handleError)
  const showDefault = useMemo(() => !uri || isError, [isError, uri])
  return (
    showDefault ? <EmptyPic style={style} nativeID={nativeID} thumbnailSize={thumbnailSize} />
      : (
          <RNImage
            style={style}
            source={{ uri: uri! }}
            onError={handleError}
            resizeMode={resizeMode === 'contain' ? 'contain' : resizeMode === 'stretch' ? 'stretch' : resizeMode === 'center' ? 'center' : 'cover'}
            nativeID={nativeID}
          />
        )
  )
})

export const getSize = (uri: string, success: (width: number, height: number) => void, failure?: (error: any) => void) => {
  if (typeof window === 'undefined' || typeof window.Image === 'undefined') {
    failure?.(new Error('Image size is unavailable'))
    return
  }
  const measure = (src: string, release?: () => void) => {
    const img = new window.Image()
    const done = (fn: () => void) => { release?.(); fn() }
    img.onload = () => done(() => success(img.naturalWidth || img.width, img.naturalHeight || img.height))
    img.onerror = (event) => done(() => failure?.(event))
    img.src = src
  }
  // Comment images are remote too; measure the bridged blob URL instead of
  // hitting the unreliable direct <img> path on UWP.
  if (bridge.available && isRemoteImage(uri)) {
    loadRemote(uri).then(blobUrl => {
      if (blobUrl.indexOf('blob:') !== 0) { measure(blobUrl); return }
      retainRemoteImage(blobUrl)
      measure(blobUrl, () => { releaseRemoteImage(blobUrl) })
    }).catch((err) => { failure?.(err) })
    return
  }
  measure(uri)
}
export const clearMemoryCache = async() => {
  await clearRemoteImageCache()
}
export default Image

const styles = createStyle({
  emptyPic: {
    alignItems: 'center',
    justifyContent: 'center',
  },
})
