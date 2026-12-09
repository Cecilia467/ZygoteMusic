type ThemeColors = LX.Theme['config']['themeColors']
type ExtInfo = LX.Theme['config']['extInfo']

/**
 * 设计色板：与个人主页 globals.css 中的 shadcn token 一一对应。
 * 这是界面配色的唯一真源，主题生成器只负责提供兼容用的衍生色阶。
 * 浅色「Zygote 白」/ 深色「Zygote 灰」，全站 0px 圆角。
 */
export const DESIGN_TOKENS = {
  light: {
    background: 'rgb(249, 247, 241)',
    foreground: 'rgb(27, 24, 19)',
    card: 'rgb(254, 253, 249)',
    primary: 'rgb(39, 35, 30)',
    primaryForeground: 'rgb(251, 250, 246)',
    secondary: 'rgb(239, 237, 229)',
    muted: 'rgb(241, 238, 232)',
    mutedForeground: 'rgb(110, 105, 99)',
    border: 'rgb(227, 224, 217)',
    ring: 'rgb(161, 158, 152)',
    destructive: 'rgb(231, 0, 11)',
  },
  dark: {
    background: 'rgb(10, 10, 10)',
    foreground: 'rgb(250, 250, 250)',
    card: 'rgb(23, 23, 23)',
    primary: 'rgb(229, 229, 229)',
    primaryForeground: 'rgb(23, 23, 23)',
    secondary: 'rgb(38, 38, 38)',
    muted: 'rgb(38, 38, 38)',
    mutedForeground: 'rgb(161, 161, 161)',
    border: 'rgba(255, 255, 255, 0.10)',
    ring: 'rgb(115, 115, 115)',
    destructive: 'rgb(255, 100, 103)',
  },
} as const

/** 正文灰阶，按个人主页的 foreground / muted 两档做线性插值 */
const GRAY_SCALE = {
  light: {
    'c-1000': 'rgb(27, 24, 19)',
    'c-850': 'rgb(57, 53, 47)',
    'c-650': 'rgb(110, 105, 99)',
    'c-600': 'rgb(120, 114, 108)',
    'c-550': 'rgb(130, 124, 117)',
    'c-500': 'rgb(141, 134, 127)',
    'c-450': 'rgb(152, 145, 137)',
    'c-400': 'rgb(162, 155, 147)',
    'c-350': 'rgb(173, 165, 157)',
    'c-300': 'rgb(184, 176, 167)',
    'c-250': 'rgb(195, 187, 178)',
  },
  dark: {
    'c-1000': 'rgb(250, 250, 250)',
    'c-850': 'rgb(212, 212, 212)',
    'c-650': 'rgb(161, 161, 161)',
    'c-600': 'rgb(150, 150, 150)',
    'c-550': 'rgb(139, 139, 139)',
    'c-500': 'rgb(128, 128, 128)',
    'c-450': 'rgb(117, 117, 117)',
    'c-400': 'rgb(106, 106, 106)',
    'c-350': 'rgb(95, 95, 95)',
    'c-300': 'rgb(84, 84, 84)',
    'c-250': 'rgb(73, 73, 73)',
  },
} as const

export const createSemanticColors = (colors: ThemeColors, extInfo: ExtInfo, isDark: boolean) => {
  const tokens = isDark ? DESIGN_TOKENS.dark : DESIGN_TOKENS.light
  const gray = isDark ? GRAY_SCALE.dark : GRAY_SCALE.light
  return {
    ...gray,
    'c-font': tokens.foreground,
    'c-font-label': tokens.mutedForeground,
    'c-primary-font': tokens.primary,
    'c-primary-font-hover': tokens.primary,
    'c-primary-font-active': tokens.primary,
    'c-primary-background': tokens.secondary,
    'c-primary-background-hover': tokens.muted,
    'c-primary-background-active': tokens.secondary,
    'c-primary-input-background': tokens.secondary,
    'c-button-font': tokens.foreground,
    'c-button-font-selected': tokens.primaryForeground,
    'c-button-background': tokens.secondary,
    'c-button-background-selected': tokens.primary,
    'c-button-background-hover': tokens.muted,
    'c-button-background-active': tokens.border,
    'c-list-header-border-bottom': tokens.border,
    'c-content-background': tokens.card,
    'c-border-background': tokens.border,
    'c-app-background': tokens.background,
    'c-main-background': tokens.card,
    'c-badge-primary': tokens.primary,
    'c-badge-secondary': tokens.mutedForeground,
    'c-badge-tertiary': tokens.mutedForeground,
  } as const
}
