import { memo } from 'react'
import { View } from 'react-native'
import { Text } from '@/components/ui/text'
import { Separator } from '@/components/ui/separator'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { usePlayerMusicInfo } from '@/store/player/hook'
import MoreBtn from './components/MoreBtn'
import PlayInfo from './components/PlayInfo'
import ControlBtn from './components/ControlBtn'

export default memo(function Player() {
  const musicInfo = usePlayerMusicInfo()

  return (
    <View className="shrink-0 px-6 pb-4" nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_player}>
      <View className="gap-1 pb-3">
        <Text variant="h1" className="text-left text-[32px] font-semibold leading-10 tracking-tight text-[#eeeeeb]" numberOfLines={1}>{musicInfo.name}</Text>
        <Text className="text-sm tracking-wide text-[#a7a7a2]" numberOfLines={1}>{musicInfo.singer}</Text>
      </View>
      <PlayInfo />
      <View className="py-4"><ControlBtn /></View>
      <Separator className="bg-[#393939]" />
      <MoreBtn />
    </View>
  )
})
