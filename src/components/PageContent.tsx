import { useLayoutEffect, useSyncExternalStore } from 'react'
import { Platform, SafeAreaView, View } from 'react-native'
import { getLatestSystemBarInsets, getStatusBarPadding, subscribeSystemBarInsets } from '@/utils/nativeModules/utils'
import { setStatusbarHeight } from '@/core/common'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import SizeView from './SizeView'

interface Props {
  children: React.ReactNode
}

export default ({ children }: Props) => {
  const theme = useTheme()
  const alwaysKeepStatusbarHeight = useSettingValue('common.alwaysKeepStatusbarHeight')
  const insets = useSyncExternalStore(subscribeSystemBarInsets, getLatestSystemBarInsets)
  const top = getStatusBarPadding(insets, alwaysKeepStatusbarHeight)

  useLayoutEffect(() => {
    setStatusbarHeight(top)
  }, [top])

  return (
    <View style={{ flex: 1, backgroundColor: theme['c-content-background'] }}>
      <SizeView />
      {Platform.OS == 'ios'
        ? <SafeAreaView style={{ flex: 1 }}>{children}</SafeAreaView>
        : (
          <View style={{ flex: 1, paddingTop: top, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: insets.bottom }}>
            {children}
          </View>
          )}
    </View>
  )
}
