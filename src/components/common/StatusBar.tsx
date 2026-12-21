import { useEffect } from 'react'
import { StatusBar as RNStatusBar } from 'react-native'
import { setNavigationBarStyle } from '@/utils/nativeModules/utils'

const StatusBar = function() {
  useEffect(() => { setNavigationBarStyle(false) }, [])
  return <RNStatusBar barStyle="light-content" />
}

StatusBar.currentHeight = RNStatusBar.currentHeight ?? 0
StatusBar.setBarStyle = (...args: Parameters<typeof RNStatusBar.setBarStyle>) => {
  RNStatusBar.setBarStyle(...args)
  setNavigationBarStyle(args[0] == 'dark-content')
}

export default StatusBar
