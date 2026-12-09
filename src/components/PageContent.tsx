import { useEffect, useState } from 'react'
import { AppState, Dimensions, Keyboard, Platform, SafeAreaView, StatusBar, View } from 'react-native'
import { getSystemBarInsets } from '@/utils/nativeModules/utils'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import { setStatusbarHeight } from '@/core/common'
import SizeView from './SizeView'

interface Props {
  children: React.ReactNode
}

const safeSpacing = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(64, value)) : 0

export default ({ children }: Props) => {
  const theme = useTheme()
  const extraTop = safeSpacing(useSettingValue('common.safeAreaTop'))
  const extraBottom = safeSpacing(useSettingValue('common.safeAreaBottom'))
  const [insets, setInsets] = useState({ left: 0, right: 0, bottom: 0 })
  useEffect(() => {
    if (Platform.OS != 'android') {
      setStatusbarHeight(0)
      return
    }
    let active = true
    let revision = 0
    const updateInsets = () => {
      const request = ++revision
      void getSystemBarInsets().then(value => {
        if (!active || request != revision) return
        // Headers own the top spacer; use the current window's status/cutout inset.
        setStatusbarHeight(Math.max(0, value.top ?? StatusBar.currentHeight ?? 0))
        setInsets({ left: value.left ?? 0, right: value.right ?? 0, bottom: value.bottom ?? 0 })
      }).catch(() => {
        if (active && request == revision) setStatusbarHeight(StatusBar.currentHeight ?? 0)
      })
    }
    updateInsets()
    const subscriptions = [
      Dimensions.addEventListener('change', updateInsets),
      AppState.addEventListener('change', state => { if (state == 'active') updateInsets() }),
      Keyboard.addListener('keyboardDidShow', updateInsets),
      Keyboard.addListener('keyboardDidHide', updateInsets),
    ]
    return () => {
      active = false
      subscriptions.forEach(subscription => { subscription.remove() })
    }
  }, [])
  const ContentView = Platform.OS == 'ios' ? SafeAreaView : View

  return (
    <View style={{ flex: 1, backgroundColor: theme['c-content-background'] }}>
      <SizeView />
      <ContentView style={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: insets.bottom }}>
        <View style={{ flex: 1, paddingTop: extraTop, paddingBottom: extraBottom }}>
          {children}
        </View>
      </ContentView>
    </View>
  )
}
