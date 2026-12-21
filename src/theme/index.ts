// One palette for both Uniwind and native-only props (SVG, sliders, animations).
const page = '#141414'
const foreground = '#f4f4f4'
const normalLine = 'rgba(255, 255, 255, 0.32)'
const scrim = 'rgba(0, 0, 0, 0.82)'

function createPalette(artwork: boolean) {
  const panel = artwork ? 'transparent' : page
  const surface = artwork ? 'transparent' : '#1e1e1e'
  return {
    // Only the page behind the artwork stays opaque. Floating controls use a
    // separate full-screen scrim so underlying labels never compete with them.
    'c-content-background': page,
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
    'c-ghost-border': artwork ? normalLine : 'transparent',
    'c-selected': artwork ? 'transparent' : 'rgba(244, 244, 244, 0.10)',
    'c-selected-border': artwork ? foreground : 'transparent',
    'c-track': 'rgba(244, 244, 244, 0.35)',
  }
}

export const colors = createPalette(false)
export const artworkColors = createPalette(true)
export const cssVariables = (palette: typeof colors) => Object.fromEntries(
  Object.entries(palette).map(([name, value]) => [`--${name}`, value]),
)
