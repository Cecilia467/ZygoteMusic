// Web implementation of src/components/common/Image.tsx.
//
// The original is built around React Native's Image plus FastImage-specific
// fields (`headers`, `cache`, `resizeMethod`, `fadeDuration`). react-native-web
// renders a plain <img>, so this shim keeps the same public API, theme-aware
// empty state and error fallback, while loading remote artwork normally.
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import { type ComponentProps, memo, useCallback, useEffect, useMemo, useState } from 'react'
import { View, type ViewProps, StyleSheet, Image as RNImage } from 'react-native'
import { Icon } from '@/components/ui/icon'
import { useLayout } from '@/utils/hooks'
import { bridge } from '@web/bridge'
import { base64ToBytes } from '@web/bridge/codec'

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
// engine than a 100–300 KB base64 data: URL per image) and cache it. A small
// concurrency limit keeps a 38-row result list from firing 38 image requests at
// once. Local files, data: and blob: URLs pass through unchanged; plain browsers
// keep the original URL.
const REMOTE_IMAGE_CACHE = new Map<string, string>()
const PENDING_IMAGES = new Map<string, Promise<string>>()
const REMOTE_IMAGE_REFS = new Map<string, number>()
const PENDING_REVOKE = new Set<string>()
const REMOTE_IMAGE_LIMIT = 100
const REMOTE_IMAGE_CONCURRENCY = 4
let activeRemoteImageLoads = 0
const remoteImageQueue: Array<() => void> = []
const isRemoteImage = (uri: string) => /^https?:\/\//i.test(uri)

const revokeIfUnused = (url: string) => {
  if (!PENDING_REVOKE.has(url)) return
  if ((REMOTE_IMAGE_REFS.get(url) || 0) > 0) return
  PENDING_REVOKE.delete(url)
  try { URL.revokeObjectURL(url) } catch {}
}
const retainRemoteImage = (url: string) => {
  REMOTE_IMAGE_REFS.set(url, (REMOTE_IMAGE_REFS.get(url) || 0) + 1)
}
const releaseRemoteImage = (url: string) => {
  const next = (REMOTE_IMAGE_REFS.get(url) || 0) - 1
  if (next > 0) REMOTE_IMAGE_REFS.set(url, next)
  else {
    REMOTE_IMAGE_REFS.delete(url)
    revokeIfUnused(url)
  }
}

const pumpRemoteImageQueue = () => {
  while (activeRemoteImageLoads < REMOTE_IMAGE_CONCURRENCY && remoteImageQueue.length) {
    const run = remoteImageQueue.shift()!
    activeRemoteImageLoads++
    run()
  }
}

const loadRemoteImage = (uri: string): Promise<string> => {
  const cached = REMOTE_IMAGE_CACHE.get(uri)
  if (cached) return Promise.resolve(cached)
  const pending = PENDING_IMAGES.get(uri)
  if (pending) return pending
  const task = new Promise<string>((resolve, reject) => {
    const run = () => {
      bridge.http.fetch({
        url: uri,
        responseType: 'base64',
        timeoutMs: 20000,
        headers: defaultHeaders,
      }).then(res => {
        if (!res || !res.ok || !res.body) throw new Error('image fetch failed')
        const contentType = res.contentType || 'image/jpeg'
        let url: string
        try {
          const bytes = base64ToBytes(res.body)
          const blob = new Blob([bytes as any], { type: contentType })
          url = URL.createObjectURL(blob)
        } catch {
          // Fallback for hosts without Blob/object URLs.
          url = `data:${contentType};base64,${res.body}`
        }
        REMOTE_IMAGE_CACHE.set(uri, url)
        if (REMOTE_IMAGE_CACHE.size > REMOTE_IMAGE_LIMIT) {
          const oldest = REMOTE_IMAGE_CACHE.keys().next().value
          if (oldest !== undefined) {
            const oldUrl = REMOTE_IMAGE_CACHE.get(oldest)
            REMOTE_IMAGE_CACHE.delete(oldest)
            if (oldUrl && oldUrl.indexOf('blob:') === 0) {
              PENDING_REVOKE.add(oldUrl)
              revokeIfUnused(oldUrl)
            }
          }
        }
        PENDING_IMAGES.delete(uri)
        resolve(url)
      }).catch(err => {
        PENDING_IMAGES.delete(uri)
        reject(err)
      }).finally(() => {
        activeRemoteImageLoads = Math.max(0, activeRemoteImageLoads - 1)
        pumpRemoteImageQueue()
      })
    }
    remoteImageQueue.push(run)
    pumpRemoteImageQueue()
  })
  PENDING_IMAGES.set(uri, task)
  return task
}

/**
 * Resolve an image URL to something the WebView can render. In UWP remote images
 * are fetched by the native bridge and returned as data: URLs; elsewhere this is
 * the plain URL (with the same `/path → file://` rule as before).
 */
export const useImageUri = (url?: string | number | null): string | undefined => {
  const uri = useMemo(() => toUri(url), [url])
  const shouldBridge = !!uri && bridge.available && isRemoteImage(uri)
  const [resolved, setResolved] = useState<string | undefined>(() => {
    if (!uri) return undefined
    if (!shouldBridge) return uri
    return REMOTE_IMAGE_CACHE.get(uri)
  })
  useEffect(() => {
    if (!uri) { setResolved(undefined); return }
    if (!bridge.available || !isRemoteImage(uri)) { setResolved(uri); return }
    const cached = REMOTE_IMAGE_CACHE.get(uri)
    if (cached) { setResolved(cached); return }
    let cancelled = false
    setResolved(undefined)
    loadRemoteImage(uri).then(dataUrl => {
      if (!cancelled) setResolved(dataUrl)
    }).catch(() => {
      // Keep the placeholder; the caller shows its themed empty state.
      if (!cancelled) setResolved(undefined)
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
  const uri = useImageUri(url)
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
    loadRemoteImage(uri).then(blobUrl => {
      if (blobUrl.indexOf('blob:') !== 0) { measure(blobUrl); return }
      retainRemoteImage(blobUrl)
      measure(blobUrl, () => { releaseRemoteImage(blobUrl) })
    }).catch((err) => { failure?.(err) })
    return
  }
  measure(uri)
}
export const clearMemoryCache = async() => {
  for (const [uri, url] of REMOTE_IMAGE_CACHE) {
    REMOTE_IMAGE_CACHE.delete(uri)
    if (url.indexOf('blob:') === 0) {
      PENDING_REVOKE.add(url)
      revokeIfUnused(url)
    }
  }
}
export default Image

const styles = createStyle({
  emptyPic: {
    alignItems: 'center',
    justifyContent: 'center',
  },
})
