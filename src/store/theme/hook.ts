import { useContext } from 'react'
import { useFontSize } from '@/store/common/hook'
import { ThemeContext } from './state'

export const useTheme = () => {
  // `global.lx.fontSize` is updated by core, but every component that reads
  // scaled tokens through useTheme must also re-render when the app font size
  // changes. Subscribing here covers Text/Input, list rows and all layout
  // metrics that derive from scaleSize*/setSpText in one place.
  useFontSize()
  return useContext(ThemeContext)
}
