import { useEffect, useState } from 'react'
import Image, { getSize } from '@/components/common/Image'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { scaleSizeH } from '@/utils/pixelRatio'
import { useTheme } from '@/store/theme/hook'

const MAX_IMAGE_HEIGHT = scaleSizeH(260)


export default ({ url, maxWidth }: { url: string, maxWidth: number }) => {
  const [show, setShow] = useState(false)
  const [wh, setWH] = useState({ width: 0, height: 0 })
  const theme = useTheme()

  useEffect(() => {
    getSize(url, (realWidth, realHeight) => {
      let w = 0
      let h = 0

      if (w && !h) {
        h = realHeight * (w / realWidth)
      } else if (!w && h) {
        w = realWidth * (h / realHeight)
      } else {
        if (maxWidth && realWidth > maxWidth) {
          w = maxWidth
          h = realHeight * (w / realWidth)

          if (MAX_IMAGE_HEIGHT && h > MAX_IMAGE_HEIGHT) {
            w = realWidth * (MAX_IMAGE_HEIGHT / realHeight)
            h = MAX_IMAGE_HEIGHT
          }
        } else if (MAX_IMAGE_HEIGHT && realHeight > MAX_IMAGE_HEIGHT) {
          w = realWidth * (h / realHeight)
          h = MAX_IMAGE_HEIGHT
        }
      }
      setWH({ width: w || realWidth, height: h || realHeight })
    })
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
