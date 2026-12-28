// Minimal Node fixture of react-native-paper's MD3DarkTheme (v5.15.5).
// The real theme is imported by src/theme/paper.ts in the app bundle; tests
// cannot load Paper's root because it imports react-native and native peers.
const MD3DarkTheme = {
  dark: true,
  roundness: 4,
  version: 3,
  isV3: true,
  colors: {
    primary: 'rgba(208, 188, 255, 1)',
    primaryContainer: 'rgba(79, 55, 139, 1)',
    secondary: 'rgba(204, 194, 220, 1)',
    secondaryContainer: 'rgba(74, 68, 88, 1)',
    tertiary: 'rgba(239, 184, 200, 1)',
    tertiaryContainer: 'rgba(99, 59, 72, 1)',
    surface: 'rgba(28, 27, 31, 1)',
    surfaceVariant: 'rgba(73, 69, 79, 1)',
    background: 'rgba(28, 27, 31, 1)',
    error: 'rgba(242, 184, 181, 1)',
    onPrimary: 'rgba(56, 30, 114, 1)',
    onPrimaryContainer: 'rgba(234, 221, 255, 1)',
    onSecondary: 'rgba(51, 45, 65, 1)',
    onSecondaryContainer: 'rgba(232, 222, 248, 1)',
    onTertiary: 'rgba(73, 37, 50, 1)',
    onTertiaryContainer: 'rgba(255, 216, 228, 1)',
    onSurface: 'rgba(230, 225, 229, 1)',
    onSurfaceVariant: 'rgba(202, 196, 208, 1)',
    onError: 'rgba(96, 20, 16, 1)',
    outline: 'rgba(147, 143, 153, 1)',
    outlineVariant: 'rgba(73, 69, 79, 1)',
    inverseSurface: 'rgba(230, 225, 229, 1)',
    inverseOnSurface: 'rgba(51, 45, 65, 1)',
    inversePrimary: 'rgba(103, 80, 164, 1)',
    shadow: 'rgba(0, 0, 0, 1)',
    scrim: 'rgba(0, 0, 0, 1)',
    backdrop: 'rgba(73, 69, 79, 0.4)',
    elevation: {
      level0: 'transparent',
      level1: 'rgb(37, 35, 42)',
      level2: 'rgb(44, 40, 49)',
      level3: 'rgb(49, 44, 56)',
      level4: 'rgb(51, 46, 58)',
      level5: 'rgb(52, 49, 63)',
    },
  },
}

module.exports = {
  MD3DarkTheme,
  PaperProvider: 'PaperProvider',
}
