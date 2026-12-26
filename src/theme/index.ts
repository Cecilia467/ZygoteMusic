// One palette for both Uniwind and native-only props (SVG, sliders, animations).
const page = '#141414'
const foreground = '#f4f4f4'
const normalLine = 'rgba(255, 255, 255, 0.32)'
const scrim = 'rgba(0, 0, 0, 0.82)'

function createPalette(artwork: boolean) {
  // Translucent mode still needs readable surfaces: the artwork shows through the
  // page/gaps and the backdrop, while headers, cards and buttons keep a local dark
  // backing instead of being fully transparent (text used to sit directly on the
  // blurred artwork, and dialogs/menus could become unreadable).
  const panel = artwork ? 'rgba(20, 20, 20, 0.78)' : page
  const surface = artwork ? 'rgba(28, 28, 28, 0.88)' : '#1e1e1e'
  return {
    // Floating menus need a local backing even over a dimmed list of text.
    'c-content-background': page,
    // Dialogs / menus / popovers must stay opaque enough to read over artwork.
    'c-popover': artwork ? 'rgba(20, 20, 20, 0.98)' : page,
    'c-panel': panel,
    'c-surface': surface,
    'c-overlay': artwork ? scrim : 'rgba(0, 0, 0, 0.10)',
    'c-drawer-overlay': artwork ? scrim : 'rgba(0, 0, 0, 0.45)',
    'c-font': foreground,
    'c-font-label': artwork ? '#dedede' : '#aaaaaa',
    'c-border-background': artwork ? normalLine : '#363636',
    'c-divider': artwork ? 'rgba(255, 255, 255, 0.18)' : 'rgba(54, 54, 54, 0.55)',
    'c-primary': artwork ? 'rgba(244, 244, 244, 0.16)' : foreground,
    'c-primary-foreground': artwork ? foreground : page,
    'c-primary-border': foreground,
    'c-secondary-border': artwork ? foreground : surface,
    'c-selected': artwork ? 'rgba(244, 244, 244, 0.14)' : 'rgba(244, 244, 244, 0.10)',
    'c-selected-border': artwork ? foreground : 'transparent',
    'c-track': 'rgba(244, 244, 244, 0.35)',
  }
}

export const colors = createPalette(false)
export const artworkColors = createPalette(true)
export const cssVariables = (palette: typeof colors) => Object.fromEntries(
  Object.entries(palette).map(([name, value]) => [`--${name}`, value]),
)
