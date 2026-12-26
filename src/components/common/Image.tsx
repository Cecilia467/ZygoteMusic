import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import { type ComponentProps, memo, useCallback, useEffect, useMemo, useState } from 'react'
import { View, type ViewProps, StyleSheet, Image as FastImage } from 'react-native'
// import FastImage, { type FastImageProps } from 'react-native-fast-image'
import { Icon } from '@/components/ui/icon'
import { useLayout } from '@/utils/hooks'
// export type { OnLoadEvent } from 'react-native-fast-image'

export interface ImageProps extends ViewProps {
  style: ComponentProps<typeof FastImage>['style']
  url?: string | number | null
  cache?: boolean
  thumbnailSize?: number
  resizeMode?: ComponentProps<typeof FastImage>['resizeMode']
  onError?: (url: string | number) => void
}


export const defaultHeaders = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
}

/**
 * Resolve an image URL for the current platform. On Android this is the plain
 * URL (with the `/path → file://` rule); the web/UWP shim overrides this module
 * and routes remote images through the native HTTP bridge.
 */
export const useImageUri = (url?: string | number | null): string | undefined => {
  return useMemo(() => {
    if (typeof url == 'number') return FastImage.resolveAssetSource(url)?.uri
    if (!url) return undefined
    return url.startsWith('/') ? 'file://' + url : url
  }, [url])
}

const EmptyPic = memo(({ style, nativeID, thumbnailSize }: Pick<ImageProps, 'style' | 'nativeID' | 'thumbnailSize'>) => {
  const theme = useTheme()
  const { onLayout, width } = useLayout()
  const size = (thumbnailSize ?? width) * 0.46

  return (
    <View className="bg-muted" style={StyleSheet.compose(styles.emptyPic, style)} onLayout={thumbnailSize == null ? onLayout : undefined} nativeID={nativeID}>
      {size > 0 ? <Icon name="album" rawSize={size} color={theme['c-font-label']} /> : null}
    </View>
  )
})

const Image = memo(({ url, cache, resizeMode = 'cover', thumbnailSize, style, onError, nativeID }: ImageProps) => {
  const [isError, setError] = useState(false)
  const handleError = useCallback(() => {
    setError(true)
    onError?.(url!)
  }, [onError, url])
  useEffect(() => {
    setError(false)
  }, [url])
  let uri = typeof url == 'number'
    ? FastImage.resolveAssetSource(url)?.uri
    : url?.startsWith('/')
      ? 'file://' + url
      : url
  const showDefault = useMemo(() => !uri || isError, [isError, uri])
  return (
    showDefault ? <EmptyPic style={style} nativeID={nativeID} thumbnailSize={thumbnailSize} />
      : (
          <FastImage
            style={style}
            source={{
              uri: uri!,
              headers: defaultHeaders,
              cache: cache === false ? 'reload' : 'force-cache',
              // priority: FastImage.priority.normal,
              // cache: cache === false ? 'web' : 'immutable',
            }}
            onError={handleError}
            resizeMode={resizeMode}
            resizeMethod={thumbnailSize == null ? undefined : 'resize'}
            fadeDuration={thumbnailSize == null ? undefined : 0}
            nativeID={nativeID}
          />
        )
  )
})

export const getSize = (uri: string, success: (width: number, height: number) => void, failure?: (error: any) => void) => {
  FastImage.getSize(uri, success, failure)
}
export const clearMemoryCache = async() => {
  // return Promise.all([FastImage.clearMemoryCache(), FastImage.clearDiskCache()])
}
export default Image

const styles = createStyle({
  emptyPic: {
    alignItems: 'center',
    justifyContent: 'center',
  },
})
