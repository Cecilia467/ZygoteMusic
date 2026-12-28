import { forwardRef, memo, useEffect, useImperativeHandle, useState } from 'react'
import { View } from 'react-native'
import ButtonBar from './ActionBar'
import { useNavigationComponentDidAppear } from '@/navigation'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { scaleSizeW } from '@/utils/pixelRatio'
import { AnimatedText, Text } from '@/components/ui/text'
import { useTheme } from '@/store/theme/hook'
import Image from '@/components/common/Image'
import { useListInfo } from './state'
import { useAnimateOnecNumber } from '@/utils/hooks/useAnimateNumber'

const IMAGE_WIDTH = scaleSizeW(70)

const CountText = memo(({ count }: { count: string }) => {
  const theme = useTheme()
  const [animFade] = useAnimateOnecNumber(0, 1, 250)
  const [animTranslateY] = useAnimateOnecNumber(10, 0, 250)
  return (
    <AnimatedText size={12} className="absolute inset-x-0 bottom-0 px-1 text-foreground" style={{
      textShadowColor: theme['c-content-background'],
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 3,
      opacity: animFade,
      transform: [{ translateY: animTranslateY }],
    }} numberOfLines={1}>{count}</AnimatedText>
  )
})

const Pic = ({ componentId, playCount, imgUrl }: {
  componentId: string
  playCount: string
  imgUrl?: string
}) => {
  const theme = useTheme()
  const [pic, setPic] = useState(imgUrl)
  const [animated, setAnimated] = useState(false)
  const info = useListInfo()
  useEffect(() => {
    if (animated) setPic(imgUrl)
  }, [imgUrl, animated])

  useNavigationComponentDidAppear(componentId, () => {
    setAnimated(true)
  })

  return (
    <View className="shrink-0 overflow-hidden" style={{ width: IMAGE_WIDTH, height: IMAGE_WIDTH, borderRadius: theme['r-artwork'] }}>
      <Image nativeID={`${NAV_SHEAR_NATIVE_IDS.songlistDetail_pic}_to_${info.id}`} url={pic} style={{ flex: 1 }} />
      {playCount && animated ? <CountText count={playCount} /> : null}
    </View>
  )
}

export interface HeaderProps {
  componentId: string
}

export interface HeaderType {
  setInfo: (info: DetailInfo) => void
}
export interface DetailInfo {
  name: string
  desc: string
  playCount: string
  imgUrl?: string
}

export default forwardRef<HeaderType, HeaderProps>(({ componentId }, ref) => {
  const theme = useTheme()
  const info = useListInfo()
  const [detailInfo, setDetailInfo] = useState<DetailInfo>({ name: '', desc: '', playCount: '', imgUrl: info.img })

  useImperativeHandle(ref, () => ({
    setInfo(info) {
      setDetailInfo(info)
    },
  }), [])

  return (
    <View style={{ backgroundColor: theme['c-appbar'], borderBottomWidth: theme['b-header-border'], borderBottomColor: theme['c-appbar-border'] }}>
      <View className="flex-row items-center gap-4 px-4 py-4">
        <Pic componentId={componentId} playCount={detailInfo.playCount} imgUrl={detailInfo.imgUrl} />
        <View className="min-w-0 flex-1 gap-1" nativeID={NAV_SHEAR_NATIVE_IDS.songlistDetail_title}>
          <Text size={18} className="font-semibold" numberOfLines={2}>{detailInfo.name}</Text>
          <Text size={12} className="shrink text-muted-foreground/75" numberOfLines={4}>{detailInfo.desc}</Text>
        </View>
      </View>
      <ButtonBar />
    </View>
  )
})
