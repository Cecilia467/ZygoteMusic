import { useEffect } from 'react'
import { ScopedVariables } from 'uniwind'
import { cssVariables, getThemePalette } from '@/theme'
import { getPaperTheme, PaperProvider } from '../../theme/paper'
import { useBgPic, useThemeSeed } from '../common/hook'
import { useSettingValue } from '../setting/hook'
import { ThemeContext } from '../theme/state'

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  const artwork = useBgPic()
  const themeSeed = useThemeSeed()
  const style = useSettingValue('theme.style')
  const dynamicColor = useSettingValue('theme.dynamicColor')
  const dynamicColorSource = useSettingValue('theme.dynamicColorSource')
  const isMaterial = style === 'md3' || style === 'md3e'
  const activeSeed = dynamicColor && isMaterial ? themeSeed : null
  const palette = getThemePalette(style, style === 'translucent' && Boolean(artwork), activeSeed, dynamicColorSource)
  const variables = cssVariables(palette)
  const paperTheme = getPaperTheme(style, palette, Boolean(activeSeed))
  // Portalled UI (react-native-web Modal → Dialog / Alert / Menu / Popup) is
  // appended to <body>, outside the per-screen ScopedVariables wrapper. Without
  // a document-level copy of the palette those dialogs resolve `var(--c-popover)`
  // to nothing → transparent cards and missing text colours. Mirror the active
  // palette on <html> so portals inherit the same variables as the screens.
  useEffect(() => {
    const doc = (globalThis as any).document
    if (!doc?.documentElement) return
    const rootStyle = doc.documentElement.style
    for (const [name, value] of Object.entries(variables)) rootStyle.setProperty(name, value)
  }, [variables])
  return (
    <PaperProvider theme={paperTheme}>
      <ThemeContext.Provider value={palette}>
        <ScopedVariables variables={variables}>{children}</ScopedVariables>
      </ThemeContext.Provider>
    </PaperProvider>
  )
}
