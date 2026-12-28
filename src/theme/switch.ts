import type { ThemeStyle } from './index'

export const DEFAULT_THEME_STYLE: ThemeStyle = 'translucent'

/**
 * Theme switching is a Lab feature. When it is disabled every consumer must
 * fall back to the default theme even if a Material/MIUI style is still stored
 * in settings (the stored choice is kept so re-enabling restores it).
 */
export const resolveThemeStyle = (style: ThemeStyle, enabled: boolean): ThemeStyle => {
  return enabled ? style : DEFAULT_THEME_STYLE
}
