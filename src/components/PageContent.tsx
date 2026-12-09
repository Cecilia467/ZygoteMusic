import { useEffect, useState } from 'react'
import { AppState, Dimensions, Keyboard, Platform, SafeAreaView, View } from 'react-native'
import { getSystemBarInsets } from '@/utils/nativeModules/utils'
import { useTheme } from '@/store/theme/hook'
import SizeView from './SizeView'

interface Props {
  children: React.ReactNode
}

export default ({ children }: Props) => {
  const theme = useTheme()
  const [insets, setInsets] = useState({ left: 0, right: 0, bottom: 0 })
  useEffect(() => {
    if (Platform.OS != 'android') return
    let active = true
    const updateInsets = () => {
      void getSystemBarInsets().then(value => {
        if (active) setInsets({ left: value.left ?? 0, right: value.right ?? 0, bottom: value.bottom ?? 0 })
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
  // iOS owns the notch/home-indicator insets; Android keeps its existing top spacer.
  const ContentView = Platform.OS == 'ios' ? SafeAreaView : View

  return (
    <View style={{ flex: 1, backgroundColor: theme['c-content-background'] }}>
      <SizeView />
      <ContentView style={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: insets.bottom }}>
        {children}
      </ContentView>
    </View>
  )
}
