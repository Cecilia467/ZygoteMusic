import { createContext } from 'react'

import themes from '@/theme/themes/themes'
import { createSemanticColors } from '@/theme/themes/semantic'

interface InitState {
  shouldUseDarkColors: boolean
  theme: LX.ActiveTheme
}

const defaultTheme = themes.find(theme => theme.id == 'black')!

const theme: LX.ActiveTheme = {
  id: defaultTheme.id,
  name: defaultTheme.name,
  isDark: defaultTheme.isDark,
  ...defaultTheme.config.extInfo,
  ...createSemanticColors(defaultTheme.config.themeColors, defaultTheme.isDark),
  'bg-image': undefined,
}

const state: InitState = {
  shouldUseDarkColors: true,
  theme,
}

export const ThemeContext = createContext(state.theme)

export default state
