import { memo, useEffect, useState } from 'react'
import { ScopedTheme } from 'uniwind'

import themeState, { ThemeContext } from '../theme/state'


export default memo(({ children }: {
  children: React.ReactNode
}) => {
  const [theme, setTheme] = useState(themeState.theme)

  useEffect(() => {
    const handleUpdateTheme = (theme: LX.ActiveTheme) => {
      requestAnimationFrame(() => {
        setTheme(theme)
      })
    }
    global.state_event.on('themeUpdated', handleUpdateTheme)
    return () => {
      global.state_event.off('themeUpdated', handleUpdateTheme)
    }
  }, [])

  return (
    <ThemeContext.Provider value={theme}>
      <ScopedTheme theme={theme.isDark ? 'dark' : 'light'}>
        {children}
      </ScopedTheme>
    </ThemeContext.Provider>
  )
})
