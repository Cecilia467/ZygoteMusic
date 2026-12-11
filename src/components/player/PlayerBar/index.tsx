import { memo } from 'react'
import { View } from 'react-native'
import { Separator } from '@/components/ui/separator'
import { useKeyboard } from '@/utils/hooks'
import { useSettingValue } from '@/store/setting/hook'
import Pic from './components/Pic'
import Title from './components/Title'
import PlayInfo from './components/PlayInfo'
import ControlBtn from './components/ControlBtn'

export default memo(({ isHome = false }: { isHome?: boolean }) => {
  const { keyboardShown } = useKeyboard()
  const autoHidePlayBar = useSettingValue('common.autoHidePlayBar')

  if (autoHidePlayBar && keyboardShown) return null

  return (
    <View className="w-full bg-background">
      <Separator />
      <View className="flex-row items-center gap-3 px-4 py-2">
        <Pic isHome={isHome} />
        <View className="min-w-0 flex-1">
          <Title />
          <PlayInfo isHome={isHome} />
        </View>
        <ControlBtn />
      </View>
    </View>
  )
})
