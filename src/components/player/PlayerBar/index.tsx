import { memo } from 'react'
import { View } from 'react-native'
import { Separator } from '@/components/ui/separator'
import { useKeyboard } from '@/utils/hooks'
import useWideLayout from '@/utils/hooks/useWideLayout'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import Pic from './components/Pic'
import Title from './components/Title'
import PlayInfo from './components/PlayInfo'
import ControlBtn from './components/ControlBtn'

export default memo(({ isHome = false }: { isHome?: boolean }) => {
  const { keyboardShown } = useKeyboard()
  const autoHidePlayBar = useSettingValue('common.autoHidePlayBar')
  const isWide = useWideLayout()
  const theme = useTheme()
  const barRadius = theme['r-playerbar']

  if (autoHidePlayBar && keyboardShown) return null

  return (
    <View
      className="w-full"
      style={{
        backgroundColor: theme['c-playerbar'],
        borderTopLeftRadius: barRadius,
        borderTopRightRadius: barRadius,
        overflow: barRadius > 0 ? 'hidden' : 'visible',
      }}
    >
      <Separator />
      <View
        className="flex-row items-center gap-3 px-4 py-2"
        style={isWide ? styles.wideRow : undefined}
      >
        <Pic isHome={isHome} />
        <View className="min-w-0 flex-1">
          <Title isHome={isHome} />
          <PlayInfo isHome={isHome} />
        </View>
        <ControlBtn />
      </View>
    </View>
  )
})

const styles = {
  wideRow: {
    width: '100%' as const,
    maxWidth: 1200,
    alignSelf: 'center' as const,
  },
}
