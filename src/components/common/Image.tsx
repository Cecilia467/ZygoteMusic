import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import { type ComponentProps, memo, useCallback, useEffect, useMemo, useState } from 'react'
import { View, type ViewProps, StyleSheet, Image as FastImage } from 'react-native'
import { Icon } from '@/components/ui/icon'
import { useLayout } from '@/utils/hooks'
import { BILI_REQUEST_HEADERS } from '@/utils/musicSdk/bili/headers'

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

const biliImageHostRxp = /(?:^|[/.])(?:hdslb\.com|bilivideo\.com|biliimg\.com)(?:[:/]|$)/i

/**
 * Bilibili's image CDN rejects requests without the desktop UA/Referer pair on
 * some mirrors. Use the same headers as playback/download for Bilibili covers,
 * and the shared default headers for every other source.
 */
export const getImageHeaders = (url?: string | null) => {
  const value = String(url ?? '')
  return biliImageHostRxp.test(value) ? { ...defaultHeaders, ...BILI_REQUEST_HEADERS } : defaultHeaders
}

/** Resolve an image URL, upgrading protocol-relative URLs and converting local `/path` values to `file://` URIs. */
export const resolveImageUri = (url?: string | number | null): string | undefined => {
  if (typeof url == 'number') return FastImage.resolveAssetSource(url)?.uri
  if (!url) return undefined
  // Protocol-relative artwork URLs (Bilibili returns `//i0.hdslb.com/...`)
  // must be upgraded to https instead of being treated as local file paths.
  if (url.startsWith('//')) return `https:${url}`
  return url.startsWith('/') ? 'file://' + url : url
}

export const useImageUri = (url?: string | number | null): string | undefined => {
  return useMemo(() => resolveImageUri(url), [url])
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
  const uri = useImageUri(url)
  const showDefault = useMemo(() => !uri || isError, [isError, uri])
  return (
    showDefault ? <EmptyPic style={style} nativeID={nativeID} thumbnailSize={thumbnailSize} />
      : (
          <FastImage
            style={style}
            source={{
              uri: uri!,
              headers: getImageHeaders(uri),
              cache: cache === false ? 'reload' : 'force-cache',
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
export default Image

const styles = createStyle({
  emptyPic: {
    alignItems: 'center',
    justifyContent: 'center',
  },
})
