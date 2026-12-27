// One palette for both Uniwind and native-only props (SVG, sliders, animations).
const page = '#141414'
const foreground = '#f4f4f4'
const normalLine = 'rgba(255, 255, 255, 0.32)'
const scrim = 'rgba(0, 0, 0, 0.82)'

function createPalette(artwork: boolean) {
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
  }
}

export const colors = createPalette(false)
export const artworkColors = createPalette(true)
export const cssVariables = (palette: typeof colors) => Object.fromEntries(
  Object.entries(palette).map(([name, value]) => [`--${name}`, value]),
)
