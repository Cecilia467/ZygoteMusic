// One palette for both Uniwind and native-only props (SVG, sliders, animations).
const page = '#141414'
const foreground = '#f4f4f4'
const normalLine = 'rgba(255, 255, 255, 0.32)'
const scrim = 'rgba(0, 0, 0, 0.82)'

export const THEME_STYLES = ['translucent', 'md3e', 'miuix'] as const
export type ThemeStyle = typeof THEME_STYLES[number]
export const DEFAULT_THEME_STYLE: ThemeStyle = 'translucent'

function createTranslucentPalette(artwork: boolean) {
  // 通透模式（壁纸/封面模式）：面板、卡片、输入框、按钮一律无底色，只保留边框线；
  // 背景由壁纸 + 压暗遮罩（DynamicBackground shade / c-overlay scrim）承担。
  // 浮动菜单/对话框保留 0.94 深色底，避免文字直接压在壁纸上不可读。
  // 该调色板同时供 Android 与 Windows/UWP 使用，保证多端设计一致。
  const panel = artwork ? 'transparent' : page
  const surface = artwork ? 'transparent' : '#1e1e1e'
  return {
    // Floating menus need a local backing even over a dimmed list of text.
    'c-content-background': page,
    'c-popover': artwork ? 'rgba(20, 20, 20, 0.94)' : page,
    'c-panel': panel,
    'c-surface': surface,
    'c-overlay': artwork ? scrim : 'rgba(0, 0, 0, 0.10)',
    'c-drawer-overlay': artwork ? scrim : 'rgba(0, 0, 0, 0.45)',
    'c-font': foreground,
    'c-font-label': artwork ? '#dedede' : '#aaaaaa',
    'c-border-background': artwork ? normalLine : '#363636',
    'c-divider': artwork ? 'rgba(255, 255, 255, 0.18)' : 'rgba(54, 54, 54, 0.55)',
    'c-primary': artwork ? 'transparent' : foreground,
    'c-primary-foreground': artwork ? foreground : page,
    'c-primary-border': foreground,
    'c-secondary-border': artwork ? foreground : surface,
    'c-selected': artwork ? 'transparent' : 'rgba(244, 244, 244, 0.10)',
    'c-selected-border': artwork ? foreground : 'transparent',
    'c-track': 'rgba(244, 244, 244, 0.35)',
    // 通透风格保持直角，让封面与描边成为唯一视觉语言。
    'r-card': 0,
    'r-control': 0,
    'r-popover': 0,
  }
}

export type ThemePalette = ReturnType<typeof createTranslucentPalette>

// Material Design 3 Expressive：紫罗兰主色、珊瑚次级描边、大圆角与胶囊控件。
// 动态封面开启时使用带色调的半透明面板，关闭时使用不透明 tonal surface。
function createMd3ePalette(artwork: boolean): ThemePalette {
  return {
    'c-content-background': '#121016',
    'c-popover': artwork ? 'rgba(43, 41, 48, 0.96)' : '#2B2930',
    'c-panel': artwork ? 'rgba(29, 27, 32, 0.74)' : '#1D1B20',
    'c-surface': artwork ? 'rgba(42, 37, 48, 0.84)' : '#2A2530',
    'c-overlay': artwork ? 'rgba(0, 0, 0, 0.55)' : 'rgba(0, 0, 0, 0.48)',
    'c-drawer-overlay': artwork ? 'rgba(0, 0, 0, 0.62)' : 'rgba(0, 0, 0, 0.56)',
    'c-font': artwork ? '#F3EEF7' : '#E6E0E9',
    'c-font-label': artwork ? '#D5CEDC' : '#CAC4D0',
    'c-border-background': artwork ? 'rgba(230, 224, 233, 0.24)' : 'rgba(230, 224, 233, 0.16)',
    'c-divider': artwork ? 'rgba(230, 224, 233, 0.18)' : 'rgba(230, 224, 233, 0.12)',
    'c-primary': '#D0BCFF',
    'c-primary-foreground': '#381E72',
    'c-primary-border': '#D0BCFF',
    'c-secondary-border': '#FFB4A8',
    'c-selected': artwork ? 'rgba(208, 188, 255, 0.20)' : 'rgba(208, 188, 255, 0.16)',
    'c-selected-border': 'rgba(208, 188, 255, 0.78)',
    'c-track': artwork ? 'rgba(208, 188, 255, 0.40)' : 'rgba(208, 188, 255, 0.32)',
    'r-card': 28,
    'r-control': 999,
    'r-popover': 28,
  }
}

// MIUIx / HyperOS 风格：近黑石墨底、HyperOS 蓝强调色、更克制的圆角与填充。
function createMiuixPalette(artwork: boolean): ThemePalette {
  return {
    'c-content-background': '#0B0B0D',
    'c-popover': artwork ? 'rgba(32, 32, 36, 0.96)' : '#202024',
    'c-panel': artwork ? 'rgba(20, 20, 23, 0.72)' : '#141417',
    'c-surface': artwork ? 'rgba(27, 27, 32, 0.84)' : '#1B1B20',
    'c-overlay': artwork ? 'rgba(0, 0, 0, 0.52)' : 'rgba(0, 0, 0, 0.50)',
    'c-drawer-overlay': artwork ? 'rgba(0, 0, 0, 0.60)' : 'rgba(0, 0, 0, 0.58)',
    'c-font': artwork ? '#F7F7FA' : '#F5F5F7',
    'c-font-label': artwork ? '#C4C4CC' : '#A8A8B0',
    'c-border-background': artwork ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.14)',
    'c-divider': artwork ? 'rgba(255, 255, 255, 0.15)' : 'rgba(255, 255, 255, 0.10)',
    'c-primary': '#1F6FEB',
    'c-primary-foreground': '#FFFFFF',
    'c-primary-border': '#5B9BFF',
    'c-secondary-border': artwork ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.16)',
    'c-selected': artwork ? 'rgba(52, 130, 255, 0.24)' : 'rgba(31, 111, 235, 0.18)',
    'c-selected-border': 'rgba(91, 155, 255, 0.82)',
    'c-track': artwork ? 'rgba(91, 155, 255, 0.44)' : 'rgba(91, 155, 255, 0.36)',
    'r-card': 20,
    'r-control': 14,
    'r-popover': 24,
  }
}

export const colors = createTranslucentPalette(false)
export const artworkColors = createTranslucentPalette(true)

const palettes: Record<ThemeStyle, { plain: ThemePalette, artwork: ThemePalette }> = {
  translucent: { plain: colors, artwork: artworkColors },
  md3e: { plain: createMd3ePalette(false), artwork: createMd3ePalette(true) },
  miuix: { plain: createMiuixPalette(false), artwork: createMiuixPalette(true) },
}

export const getThemePalette = (style: ThemeStyle, artwork: boolean): ThemePalette => {
  return (palettes[style] ?? palettes[DEFAULT_THEME_STYLE])[artwork ? 'artwork' : 'plain']
}

export const getThemePageColor = (style: ThemeStyle): string => getThemePalette(style, false)['c-content-background']

const cssVariableCache = new WeakMap<ThemePalette, Record<string, string>>()

export const cssVariables = (palette: ThemePalette): Record<string, string> => {
  const cached = cssVariableCache.get(palette)
  if (cached) return cached
  // 只把颜色令牌交给 Uniwind；圆角是原生数值，由组件直接读取 r-* 令牌。
  const variables = Object.fromEntries(
    Object.entries(palette)
      .filter(([name]) => name.startsWith('c-'))
      .map(([name, value]) => [`--${name}`, String(value)]),
  )
  cssVariableCache.set(palette, variables)
  return variables
}
