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
    <View className="shrink-0 px-6 pb-3" nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_player}>
      <View className="gap-0.5 pb-2">
        <Text variant="h1" className="text-left text-[28px] font-bold leading-8 tracking-tight" numberOfLines={1}>{musicInfo.name}</Text>
        <Text className="text-sm opacity-70" numberOfLines={1}>{musicInfo.singer}</Text>
      </View>
      <PlayInfo />
      <View className="py-3"><ControlBtn /></View>
      <Separator className="opacity-30" />
      <MoreBtn />
    </View>
  )
})
