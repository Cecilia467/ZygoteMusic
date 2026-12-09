import { useEffect } from 'react'
import { useTheme } from '@/store/theme/hook'
import { StatusBar as RNStatusBar } from 'react-native'
import { setNavigationBarStyle } from '@/utils/nativeModules/utils'

const StatusBar = function() {
  const theme = useTheme()
  const statusBarStyle = theme.isDark ? 'light-content' : 'dark-content'
  useEffect(() => { setNavigationBarStyle(!theme.isDark) }, [theme.isDark])
  return <RNStatusBar barStyle={statusBarStyle} />
}

StatusBar.currentHeight = RNStatusBar.currentHeight ?? 0
StatusBar.setBarStyle = (...args: Parameters<typeof RNStatusBar.setBarStyle>) => {
  RNStatusBar.setBarStyle(...args)
  setNavigationBarStyle(args[0] == 'dark-content')
}

export default StatusBar
