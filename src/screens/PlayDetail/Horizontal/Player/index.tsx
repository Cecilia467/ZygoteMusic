import { memo } from 'react'
import { View } from 'react-native'
import { Separator } from '@/components/ui/separator'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import PlayInfo from '../../components/PlayInfo'
import PlaybackControls from '@/components/player/PlaybackControls'

export default memo(function Player() {
  return (
    <View className="shrink-0 gap-1 px-4 pb-2" nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_player}>
      <Separator />
      <PlayInfo />
      <PlaybackControls landscape />
    </View>
  )
})
