import { MD3E_ROLES, MD3E_SHAPE } from './md3e'
import { MD3DarkTheme, PAPER_SHAPE } from './paper'
import { darkColors as miuixDark, radius as miuixRadius } from './vendor/miuix/tokens'
import { hyperosWallpaperTokens } from './vendor/miuix/wallpaper'

// One palette for both Uniwind and native-only props (SVG, sliders, animations).
const page = '#141414'
const foreground = '#f4f4f4'
const normalLine = 'rgba(255, 255, 255, 0.32)'
const scrim = 'rgba(0, 0, 0, 0.82)'

export const THEME_STYLES = ['translucent', 'md3', 'md3e', 'miuix'] as const
export type ThemeStyle = typeof THEME_STYLES[number]
export const DEFAULT_THEME_STYLE: ThemeStyle = 'translucent'

const rgba = (color: string, alpha: number) => {
  let red = 0
  let green = 0
  let blue = 0
  if (color.startsWith('#')) {
    const value = color.replace('#', '')
    red = parseInt(value.slice(0, 2), 16)
    green = parseInt(value.slice(2, 4), 16)
    blue = parseInt(value.slice(4, 6), 16)
  } else {
    const channels = color.match(/rgba?\(([^)]+)\)/)?.[1].split(',').map(Number) ?? [0, 0, 0]
    ;[red, green, blue] = channels
  }
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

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
    'r-input': 0,
    'r-popover': 0,
  }
}

export type ThemePalette = ReturnType<typeof createTranslucentPalette>

// MD3：直接使用 react-native-paper 的 MD3DarkTheme 颜色与 elevation；
// 圆角按 Paper 自身的 roundness 倍率推导（Card 3×、Button 5×、Input 1×、Dialog 7×）。
function createMd3Palette(artwork: boolean): ThemePalette {
  const colors = MD3DarkTheme.colors
  const elevation = colors.elevation
  return {
    'c-content-background': colors.background,
    'c-popover': artwork ? rgba(elevation.level5, 0.96) : elevation.level3,
    'c-panel': artwork ? rgba(elevation.level1, 0.78) : elevation.level1,
    'c-surface': artwork ? rgba(elevation.level2, 0.86) : elevation.level2,
    'c-overlay': rgba(colors.scrim, artwork ? 0.55 : 0.48),
    'c-drawer-overlay': rgba(colors.scrim, artwork ? 0.62 : 0.56),
    'c-font': colors.onSurface,
    'c-font-label': colors.onSurfaceVariant,
    'c-border-background': artwork ? rgba(colors.outline, 0.65) : colors.outline,
    'c-divider': rgba(colors.outlineVariant, artwork ? 0.72 : 0.85),
    'c-primary': colors.primary,
    'c-primary-foreground': colors.onPrimary,
    'c-primary-border': colors.primary,
    'c-secondary-border': colors.secondary,
    'c-selected': artwork ? rgba(colors.secondaryContainer, 0.72) : colors.secondaryContainer,
    'c-selected-border': colors.primary,
    'c-track': rgba(colors.primary, artwork ? 0.40 : 0.32),
    'r-card': PAPER_SHAPE.card,
    'r-control': PAPER_SHAPE.control,
    'r-input': PAPER_SHAPE.input,
    'r-popover': PAPER_SHAPE.popover,
  }
}

// MD3E：颜色由 Google material-color-utilities 的 SchemeExpressive 生成（见 md3e.ts），
// 不再手写十六进制值；这里只把官方角色映射到应用的语义令牌，并为动态封面派生半透明表面。
function createMd3ePalette(artwork: boolean): ThemePalette {
  const roles = MD3E_ROLES
  return {
    'c-content-background': roles.background,
    'c-popover': artwork ? rgba(roles.surfaceContainerHighest, 0.96) : roles.surfaceContainerHighest,
    'c-panel': artwork ? rgba(roles.surfaceContainer, 0.78) : roles.surfaceContainer,
    'c-surface': artwork ? rgba(roles.surfaceContainerHigh, 0.86) : roles.surfaceContainerHigh,
    'c-overlay': rgba(roles.scrim, artwork ? 0.55 : 0.48),
    'c-drawer-overlay': rgba(roles.scrim, artwork ? 0.62 : 0.56),
    'c-font': roles.onSurface,
    'c-font-label': roles.onSurfaceVariant,
    'c-border-background': artwork ? rgba(roles.outline, 0.65) : roles.outlineVariant,
    'c-divider': rgba(roles.outlineVariant, artwork ? 0.72 : 0.85),
    'c-primary': roles.primary,
    'c-primary-foreground': roles.onPrimary,
    'c-primary-border': roles.primary,
    'c-secondary-border': roles.tertiary,
    'c-selected': artwork ? rgba(roles.primaryContainer, 0.72) : roles.primaryContainer,
    'c-selected-border': roles.primary,
    'c-track': rgba(roles.primary, artwork ? 0.40 : 0.32),
    'r-card': MD3E_SHAPE.card,
    'r-control': MD3E_SHAPE.control,
    'r-input': 16,
    'r-popover': MD3E_SHAPE.popover,
  }
}

// MIUIx：直接采用 react-native-hyper-ui 从 Miuix Colors.kt / TextStyles.kt 移植的令牌
// （MIT，见 vendor/miuix/LICENSE）。动态封面开启时改用其 HyperOS 壁纸半透明表面。
function createMiuixPalette(artwork: boolean): ThemePalette {
  const colors = miuixDark
  const wallpaper = hyperosWallpaperTokens.colors.dark
  return {
    'c-content-background': colors.surface,
    'c-popover': artwork ? wallpaper.surfaceContainerHighest : colors.surfaceContainer,
    'c-panel': artwork ? wallpaper.surfaceVariant : colors.surface,
    'c-surface': artwork ? wallpaper.surfaceContainer : colors.surfaceContainer,
    'c-overlay': colors.windowDimming,
    'c-drawer-overlay': colors.windowDimming,
    'c-font': artwork ? colors.onGlass : colors.onSurface,
    'c-font-label': artwork ? colors.onGlassSecondary : colors.onSurfaceVariantSummary,
    'c-border-background': artwork ? wallpaper.outline : colors.outline,
    'c-divider': artwork ? wallpaper.dividerLine : colors.dividerLine,
    'c-primary': colors.primary,
    'c-primary-foreground': colors.onPrimary,
    'c-primary-border': colors.sliderKeyPointForeground,
    'c-secondary-border': artwork ? wallpaper.border : colors.outline,
    'c-selected': artwork ? rgba(colors.tertiaryContainer, 0.8) : colors.tertiaryContainer,
    'c-selected-border': colors.primary,
    'c-track': colors.sliderBackground,
    'r-card': miuixRadius.component,
    'r-control': miuixRadius.component,
    'r-input': miuixRadius.component,
    'r-popover': miuixRadius.bottomSheet,
  }
}

export const colors = createTranslucentPalette(false)
export const artworkColors = createTranslucentPalette(true)

const palettes: Record<ThemeStyle, { plain: ThemePalette, artwork: ThemePalette }> = {
  translucent: { plain: colors, artwork: artworkColors },
  md3: { plain: createMd3Palette(false), artwork: createMd3Palette(true) },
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
