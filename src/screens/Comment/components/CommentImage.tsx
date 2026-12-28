import { useEffect, useState } from 'react'
import Image, { getSize } from '@/components/common/Image'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { scaleSizeH } from '@/utils/pixelRatio'
import { useTheme } from '@/store/theme/hook'

const MAX_IMAGE_HEIGHT = scaleSizeH(260)

/**
 * Fit an image into the comment column while preserving its aspect ratio.
 * Exported for the regression tests.
 */
export const getCommentImageSize = (
  realWidth: number,
  realHeight: number,
  maxWidth: number,
  maxHeight: number = MAX_IMAGE_HEIGHT,
) => {
  if (!(realWidth > 0) || !(realHeight > 0)) return { width: 0, height: 0 }
  let width = realWidth
  let height = realHeight
  if (maxWidth > 0 && realWidth > maxWidth) {
    width = maxWidth
    height = realHeight * (width / realWidth)
    if (maxHeight > 0 && height > maxHeight) {
      height = maxHeight
      width = realWidth * (height / realHeight)
    }
  } else if (maxHeight > 0 && realHeight > maxHeight) {
    height = maxHeight
    width = realWidth * (height / realHeight)
  }
  return { width, height }
}

export default ({ url, maxWidth }: { url: string, maxWidth: number }) => {
  const [show, setShow] = useState(false)
  const [wh, setWH] = useState({ width: 0, height: 0 })
  const theme = useTheme()

  useEffect(() => {
    let cancelled = false
    const fallback = { width: maxWidth > 0 ? Math.min(maxWidth, 240) : 160, height: 160 }
    const applySize = (size: { width: number, height: number }) => {
      if (cancelled) return
      setWH(size.width > 0 && size.height > 0 ? size : fallback)
    }
    getSize(
      url,
      (realWidth, realHeight) => {
        applySize(getCommentImageSize(realWidth, realHeight, maxWidth, MAX_IMAGE_HEIGHT))
      },
      // A failed metadata request must not leave a permanent blank comment
      // image. Show a sized "show image" button; the Image component itself
      // falls back to the album placeholder if the actual load also fails.
      () => { applySize(fallback) },
    )
    return () => { cancelled = true }
  }, [maxWidth, url])

  return (
    wh.width ? (
      show ? (
        <Image url={url} style={[wh, { borderRadius: theme['r-artwork'] }]} />
      ) : (
        <Button variant="outline" className="border-dashed p-0" style={[wh, { borderRadius: theme['r-artwork'] }]} onPress={() => { setShow(true) }}>
          <Text size={13}>{global.i18n.t('comment_show_image')}</Text>
        </Button>
      )
    ) : null
  )
}
