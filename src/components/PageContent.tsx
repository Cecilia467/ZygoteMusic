import { useLayoutEffect, useSyncExternalStore } from 'react'
import { Platform, SafeAreaView, View } from 'react-native'
import { getLatestSystemBarInsets, getStatusBarPadding, subscribeSystemBarInsets } from '@/utils/nativeModules/utils'
import { setStatusbarHeight } from '@/core/common'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import SizeView from './SizeView'
import DynamicBackground from './DynamicBackground'

interface Props {
  componentId: string
  children: React.ReactNode
}

const safeSpacing = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(64, value)) : 0

export default ({ componentId, children }: Props) => {
  const theme = useTheme()
  const alwaysKeepStatusbarHeight = useSettingValue('common.alwaysKeepStatusbarHeight')
  const extraTop = safeSpacing(useSettingValue('common.safeAreaTop'))
  const extraBottom = safeSpacing(useSettingValue('common.safeAreaBottom'))
  const insets = useSyncExternalStore(subscribeSystemBarInsets, getLatestSystemBarInsets)
  const top = getStatusBarPadding(insets, alwaysKeepStatusbarHeight)

  useLayoutEffect(() => {
    setStatusbarHeight(top)
  }, [top])

  return (
    <View style={{ flex: 1, backgroundColor: theme['c-content-background'] }}>
      <DynamicBackground componentId={componentId} />
      <SizeView />
      {Platform.OS == 'ios'
        ? (
          <SafeAreaView style={{ flex: 1 }}>
            <View style={{ flex: 1, paddingTop: extraTop, paddingBottom: extraBottom }}>{children}</View>
          </SafeAreaView>
          )
        : (
          <View style={{ flex: 1, paddingTop: top + extraTop, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: insets.bottom + extraBottom }}>
            {children}
          </View>
          )}
    </View>
  )
}
