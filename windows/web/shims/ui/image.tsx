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

const Image = memo(({ url, cache: _cache, resizeMode = 'cover', thumbnailSize, style, onError, nativeID }: ImageProps) => {
  const [isError, setError] = useState(false)
  const handleError = useCallback(() => {
    setError(true)
    onError?.(url!)
  }, [onError, url])
  useEffect(() => {
    setError(false)
  }, [url])
  const uri = useMemo(() => toUri(url), [url])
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
  const img = new window.Image()
  img.onload = () => success(img.naturalWidth || img.width, img.naturalHeight || img.height)
  img.onerror = (event) => failure?.(event)
  img.src = uri
}
export const clearMemoryCache = async() => {}
export default Image

const styles = createStyle({
  emptyPic: {
    alignItems: 'center',
    justifyContent: 'center',
  },
})
