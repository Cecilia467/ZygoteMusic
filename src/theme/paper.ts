import { MD3DarkTheme, PaperProvider, type MD3Theme } from 'react-native-paper'
import type { ThemePalette, ThemeStyle } from './index'

export { MD3DarkTheme, PaperProvider }
export type { MD3Theme }

/**
 * Paper's MD3 theme is the source of truth for the MD3 style.
 *
 * - Colours and elevation come from `MD3DarkTheme.colors`.
 * - Roundness follows Paper's own multipliers: Card = 3 × roundness,
 *   Button = 5 × roundness, TextInput = roundness, Dialog = 7 × roundness.
 */
const roundness = MD3DarkTheme.roundness
export const PAPER_SHAPE = {
  card: 3 * roundness,
  control: 5 * roundness,
  input: roundness,
  popover: 7 * roundness,
} as const

const derivedThemes = new WeakMap<ThemePalette, MD3Theme>()

/**
 * PaperProvider always receives a valid Paper theme. MD3 uses Paper's own
 * `MD3DarkTheme` untouched; the other styles derive a compatible Paper theme
 * from the app palette so Paper components never fall back to MD3 colours.
 */
export const getPaperTheme = (style: ThemeStyle, palette: ThemePalette, dynamic = false): MD3Theme => {
  if (style === 'md3' && !dynamic) return MD3DarkTheme
  const cached = derivedThemes.get(palette)
  if (cached) return cached
  const surface = palette['c-surface'] === 'transparent' ? palette['c-content-background'] : palette['c-surface']
  const panel = palette['c-panel'] === 'transparent' ? palette['c-content-background'] : palette['c-panel']
  const primary = palette['c-primary'] === 'transparent' ? palette['c-primary-border'] : palette['c-primary']
  const theme: MD3Theme = {
    ...MD3DarkTheme,
    colors: {
      ...MD3DarkTheme.colors,
      primary,
      onPrimary: palette['c-primary-foreground'],
      primaryContainer: palette['c-selected'],
      onPrimaryContainer: palette['c-font'],
      secondary: palette['c-secondary-border'],
      onSecondary: palette['c-primary-foreground'],
      secondaryContainer: palette['c-selected'],
      onSecondaryContainer: palette['c-font'],
      tertiary: palette['c-secondary-border'],
      onTertiary: palette['c-primary-foreground'],
      tertiaryContainer: palette['c-selected'],
      onTertiaryContainer: palette['c-font'],
      background: palette['c-content-background'],
      onBackground: palette['c-font'],
      surface,
      onSurface: palette['c-font'],
      surfaceVariant: panel,
      onSurfaceVariant: palette['c-font-label'],
      outline: palette['c-border-background'],
      outlineVariant: palette['c-divider'],
      inverseSurface: palette['c-font'],
      inverseOnSurface: palette['c-content-background'],
      inversePrimary: palette['c-primary-border'],
      scrim: palette['c-overlay'],
      backdrop: palette['c-overlay'],
      elevation: {
        level0: 'transparent',
        level1: panel,
        level2: surface,
        level3: surface,
        level4: surface,
        level5: surface,
      },
    },
  }
  derivedThemes.set(palette, theme)
  return theme
}
