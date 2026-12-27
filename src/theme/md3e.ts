import {
  Hct,
  MaterialDynamicColors,
  SchemeExpressive,
  argbFromHex,
  hexFromArgb,
  type DynamicColor,
} from '@material/material-color-utilities'

/**
 * MD3E colours come from Google's reference implementation instead of hand-picked hexes.
 *
 * Source: material-foundation/material-color-utilities (Apache-2.0)
 * SchemeExpressive + MaterialDynamicColors, dark mode, standard contrast, baseline M3 seed.
 * The expressive recipe rotates the primary hue away from the seed, so the baseline seed
 * produces the teal / pink / violet palette Google's expressive scheme defines.
 */
export const MD3E_SEED = '#6750A4'

const scheme = new SchemeExpressive(Hct.fromInt(argbFromHex(MD3E_SEED)), true, 0)
const role = (color: DynamicColor) => hexFromArgb(color.getArgb(scheme))

export const MD3E_ROLES = {
  primary: role(MaterialDynamicColors.primary),
  onPrimary: role(MaterialDynamicColors.onPrimary),
  primaryContainer: role(MaterialDynamicColors.primaryContainer),
  onPrimaryContainer: role(MaterialDynamicColors.onPrimaryContainer),
  secondary: role(MaterialDynamicColors.secondary),
  onSecondary: role(MaterialDynamicColors.onSecondary),
  secondaryContainer: role(MaterialDynamicColors.secondaryContainer),
  onSecondaryContainer: role(MaterialDynamicColors.onSecondaryContainer),
  tertiary: role(MaterialDynamicColors.tertiary),
  onTertiary: role(MaterialDynamicColors.onTertiary),
  tertiaryContainer: role(MaterialDynamicColors.tertiaryContainer),
  onTertiaryContainer: role(MaterialDynamicColors.onTertiaryContainer),
  error: role(MaterialDynamicColors.error),
  onError: role(MaterialDynamicColors.onError),
  background: role(MaterialDynamicColors.background),
  onBackground: role(MaterialDynamicColors.onBackground),
  surface: role(MaterialDynamicColors.surface),
  onSurface: role(MaterialDynamicColors.onSurface),
  surfaceVariant: role(MaterialDynamicColors.surfaceVariant),
  onSurfaceVariant: role(MaterialDynamicColors.onSurfaceVariant),
  surfaceContainerLow: role(MaterialDynamicColors.surfaceContainerLow),
  surfaceContainer: role(MaterialDynamicColors.surfaceContainer),
  surfaceContainerHigh: role(MaterialDynamicColors.surfaceContainerHigh),
  surfaceContainerHighest: role(MaterialDynamicColors.surfaceContainerHighest),
  outline: role(MaterialDynamicColors.outline),
  outlineVariant: role(MaterialDynamicColors.outlineVariant),
  inverseSurface: role(MaterialDynamicColors.inverseSurface),
  inverseOnSurface: role(MaterialDynamicColors.inverseOnSurface),
  scrim: role(MaterialDynamicColors.scrim),
} as const

/**
 * Material 3 Expressive shape steps used by the app:
 * extra-large = 28dp for cards / popovers, full = 9999dp for pill controls.
 * Values mirror the Material Web shape tokens vendored by jonyfs/material-design.
 */
export const MD3E_SHAPE = {
  card: 28,
  control: 9999,
  popover: 28,
} as const
