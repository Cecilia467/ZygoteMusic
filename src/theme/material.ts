import {
  MaterialDynamicColors,
  hexFromArgb,
  type DynamicColor,
  type DynamicScheme,
} from '@material/material-color-utilities'

/**
 * Resolve the Material 3 role set from any DynamicScheme (TonalSpot, Content,
 * Expressive...). Both the static MD3E palette and seeded dynamic palettes use
 * this so colour roles stay consistent across every Material style.
 */
export const materialRolesFromScheme = (scheme: DynamicScheme) => {
  const role = (color: DynamicColor) => hexFromArgb(color.getArgb(scheme))
  return {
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
  }
}

export type MaterialRoles = ReturnType<typeof materialRolesFromScheme>
