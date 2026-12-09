const BACKGROUND = '#141414'
const SURFACE = '#1e1e1e'
const SURFACE_HOVER = '#252525'
const FOREGROUND = '#f4f4f4'
const MUTED_FOREGROUND = '#aaaaaa'
const BORDER = '#363636'

const withOpacity = (color: string, opacity: number) => {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color)
  const channels = match
    ? [Number.parseInt(match[1], 16), Number.parseInt(match[2], 16), Number.parseInt(match[3], 16)]
    : [244, 244, 244]
  return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${opacity})`
}

export const createSemanticColors = (colors: LX.Theme['config']['themeColors'], _isDark: boolean) => {
  const monochrome = { ...colors }
  for (const key of Object.keys(monochrome) as Array<keyof typeof monochrome>) {
    const tone = /^c-(\d+)$/.exec(key)
    const alpha = /-alpha-(\d+)$/.exec(key)
    const opacity = alpha ? (1000 - Number(alpha[1])) / 1000 : 1
    monochrome[key] = withOpacity(FOREGROUND, tone ? Number(tone[1]) / 1000 : opacity)
  }
  return {
    ...monochrome,
    'c-primary': FOREGROUND,
    'c-font': FOREGROUND,
    'c-font-label': MUTED_FOREGROUND,
    'c-primary-font': FOREGROUND,
    'c-primary-font-hover': FOREGROUND,
    'c-primary-font-active': FOREGROUND,
    'c-primary-background': SURFACE,
    'c-primary-background-hover': SURFACE_HOVER,
    'c-primary-background-active': SURFACE_HOVER,
    'c-primary-input-background': SURFACE,
    'c-button-font': FOREGROUND,
    'c-button-font-selected': FOREGROUND,
    'c-button-background': SURFACE,
    'c-button-background-selected': SURFACE_HOVER,
    'c-button-background-hover': SURFACE_HOVER,
    'c-button-background-active': SURFACE_HOVER,
    'c-list-header-border-bottom': BORDER,
    'c-content-background': BACKGROUND,
    'c-border-background': BORDER,
    'c-app-background': BACKGROUND,
    'c-main-background': BACKGROUND,
    'c-badge-primary': FOREGROUND,
    'c-badge-secondary': MUTED_FOREGROUND,
    'c-badge-tertiary': MUTED_FOREGROUND,
  } as const
}
