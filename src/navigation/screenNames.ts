export const HOME_SCREEN = 'lxm.HomeScreen'
export const PLAY_DETAIL_SCREEN = 'lxm.PlayDetailScreen'
export const SONGLIST_DETAIL_SCREEN = 'lxm.SonglistDetailScreen'
export const COMMENT_SCREEN = 'lxm.CommentScreen'
export const PACT_MODAL = 'lxm.PactModal'
export const ALERT_DIALOG = 'lxm.AlertDialog'

// Only real pages may become the "foreground screen" used to pause the
// animated wallpaper. Overlays (licence / fallback alert) also emit
// componentDidAppear, but dismissing them does not re-emit appear for the
// page underneath, so treating an overlay id as foreground would freeze the
// wallpaper permanently after the overlay closes.
const FOREGROUND_SCREEN_NAMES: readonly string[] = [
  HOME_SCREEN,
  PLAY_DETAIL_SCREEN,
  SONGLIST_DETAIL_SCREEN,
  COMMENT_SCREEN,
]

export const isForegroundScreenName = (componentName?: string | null): boolean => {
  return typeof componentName === 'string' && FOREGROUND_SCREEN_NAMES.includes(componentName)
}
