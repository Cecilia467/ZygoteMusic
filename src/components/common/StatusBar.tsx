import { useTheme } from '@/store/theme/hook'
import { StatusBar as RNStatusBar } from 'react-native'

const StatusBar = function() {
  const theme = useTheme()
  const statusBarStyle = theme.isDark ? 'light-content' : 'dark-content'
  return <RNStatusBar barStyle={statusBarStyle} />
}

StatusBar.currentHeight = RNStatusBar.currentHeight ?? 0
StatusBar.setBarStyle = (...args: Parameters<typeof RNStatusBar.setBarStyle>) => { RNStatusBar.setBarStyle(...args) }

export default StatusBar
