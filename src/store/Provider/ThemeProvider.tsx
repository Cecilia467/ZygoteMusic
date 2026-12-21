import { ScopedVariables } from 'uniwind'
import { artworkColors, colors, cssVariables } from '@/theme'
import { useBgPic } from '../common/hook'
import { ThemeContext } from '../theme/state'

const variables = cssVariables(colors)
const artworkVariables = cssVariables(artworkColors)

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  const artwork = useBgPic()
  return (
    <ThemeContext.Provider value={artwork ? artworkColors : colors}>
      <ScopedVariables variables={artwork ? artworkVariables : variables}>{children}</ScopedVariables>
    </ThemeContext.Provider>
  )
}
