import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import Image from '@/components/common/Image'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { useNavigationComponentDidAppear } from '@/navigation'
import commonState from '@/store/common/state'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useLayout, useWindowSize } from '@/utils/hooks'
import { useStatusbarHeight } from '@/store/common/hook'

export default function Artwork({ componentId, landscape = false }: { componentId: string, landscape?: boolean }) {
  const musicInfo = usePlayerMusicInfo()
  const { width: windowWidth, height: windowHeight } = useWindowSize()
  const statusBarHeight = useStatusbarHeight()
  const { onLayout, width, height } = useLayout()
  const availableHeight = height || Math.max(0, windowHeight - statusBarHeight - (landscape ? 96 : 180))
  const availableWidth = width || (landscape ? windowWidth * 0.44 - 56 : windowWidth)
  const [appeared, setAppeared] = useState(!!commonState.componentIds.playDetail)
  const [pic, setPic] = useState(musicInfo.pic)
  useEffect(() => {
    if (appeared) setPic(musicInfo.pic)
  }, [musicInfo.pic, appeared])

  useNavigationComponentDidAppear(componentId, () => { setAppeared(true) })

  const edge = Math.max(0, Math.min(availableWidth - (landscape ? 12 : 48), availableHeight - (landscape ? 8 : 16), landscape ? 280 : 420) - 2)
  const imageStyle = useMemo(() => ({ width: edge, height: edge, borderRadius: 0 }), [edge])

  return (
    <View className="min-w-0 flex-1 items-center justify-center" onLayout={onLayout}>
      <View className="border border-border">
        <Image url={pic} nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_pic} style={imageStyle} />
      </View>
    </View>
  )
}
