import { useEffect } from 'react'
import { ScopedVariables } from 'uniwind'
import { artworkColors, colors, cssVariables } from '@/theme'
import { useBgPic } from '../common/hook'
import { ThemeContext } from '../theme/state'

const variables = cssVariables(colors)
const artworkVariables = cssVariables(artworkColors)

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  const artwork = useBgPic()
  // Portalled UI (react-native-web Modal → Dialog / Alert / Menu / Popup) is
  // appended to <body>, outside the per-screen ScopedVariables wrapper. Without
  // a document-level copy of the palette those dialogs resolve `var(--c-popover)`
  // to nothing → transparent cards and missing text colours. Mirror the active
  // palette on <html> so portals inherit the same variables as the screens.
  useEffect(() => {
    const doc = (globalThis as any).document
    if (!doc?.documentElement) return
    const style = doc.documentElement.style
    const palette = artwork ? artworkVariables : variables
    for (const [name, value] of Object.entries(palette)) style.setProperty(name, value)
  }, [artwork])
  return (
    <ThemeContext.Provider value={artwork ? artworkColors : colors}>
      <ScopedVariables variables={artwork ? artworkVariables : variables}>{children}</ScopedVariables>
    </ThemeContext.Provider>
  )
}
