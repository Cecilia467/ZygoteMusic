import { memo } from 'react'
import { View } from 'react-native'
import { Separator } from '@/components/ui/separator'
import { useKeyboard } from '@/utils/hooks'
import { useSettingValue } from '@/store/setting/hook'
import PlaybackSignal from '../PlaybackSignal'
import Pic from './components/Pic'
import Title from './components/Title'
import PlayInfo from './components/PlayInfo'
import ControlBtn from './components/ControlBtn'

export default memo(({ isHome = false }: { isHome?: boolean }) => {
  const { keyboardShown } = useKeyboard()
  const autoHidePlayBar = useSettingValue('common.autoHidePlayBar')

  if (autoHidePlayBar && keyboardShown) return null

  return (
    <View className="w-full bg-[#202020]">
      <Separator className="bg-[#515151]" />
      <View className="flex-row items-center gap-3 px-3 py-3">
        <View className="absolute bottom-0 left-0 top-0 w-0.5 bg-[#eeeeeb]" />
        <Pic isHome={isHome} />
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-2">
            <View className="min-w-0 flex-1"><Title /></View>
            <PlaybackSignal compact />
          </View>
          <PlayInfo isHome={isHome} />
        </View>
        <ControlBtn />
      </View>
    </View>
  )
})
