const BLACK = '#000000'
const WHITE = '#ffffff'

const withOpacity = (color: string, opacity: number) => {
  const channel = color === WHITE ? 255 : 0
  return `rgba(${channel}, ${channel}, ${channel}, ${opacity})`
}

export const createSemanticColors = (colors: LX.Theme['config']['themeColors'], isDark: boolean) => {
  const background = isDark ? BLACK : WHITE
  const foreground = isDark ? WHITE : BLACK
  const muted = withOpacity(foreground, 0.10)
  const subdued = withOpacity(foreground, 0.72)
  const border = withOpacity(foreground, 0.28)
  const monochrome = { ...colors }
  for (const key of Object.keys(monochrome) as Array<keyof typeof monochrome>) {
    const tone = /^c-(\d+)$/.exec(key)
    const alpha = /-alpha-(\d+)$/.exec(key)
    const opacity = alpha ? (1000 - Number(alpha[1])) / 1000 : 1
    monochrome[key] = withOpacity(foreground, tone ? Number(tone[1]) / 1000 : opacity)
  }
  return {
    ...monochrome,
    'c-primary': foreground,
    'c-font': foreground,
    'c-font-label': subdued,
    'c-primary-font': foreground,
    'c-primary-font-hover': foreground,
    'c-primary-font-active': foreground,
    'c-primary-background': muted,
    'c-primary-background-hover': muted,
    'c-primary-background-active': muted,
    'c-primary-input-background': background,
    'c-button-font': foreground,
    'c-button-font-selected': background,
    'c-button-background': background,
    'c-button-background-selected': foreground,
    'c-button-background-hover': muted,
    'c-button-background-active': muted,
    'c-list-header-border-bottom': border,
    'c-content-background': background,
    'c-border-background': border,
    'c-app-background': background,
    'c-main-background': background,
    'c-badge-primary': foreground,
    'c-badge-secondary': subdued,
    'c-badge-tertiary': subdued,
  } as const
}
