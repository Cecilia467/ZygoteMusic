// Web/UWP alias target for `@/utils/nativeModules/lyricDesktop`.
//
// The Android-only desktop lyric window has no direct web equivalent; this
// re-exports the guarded no-op/bridge implementation from
// ./lyric-desktop.mjs (inside the player shim directory so the player engine
// owns the whole playback/lyric-native surface).
//
// Without a host bridge every setter resolves as a silent no-op, while
// `showDesktopLyricView` / `setSendLyricTextEvent` reject with
// `desktop_lyric_unavailable` so the app's own `.catch()` handlers turn the
// setting back off instead of pretending a lyric window exists.
//
// Optional UWP bridge: `globalThis.__ZYGOTE_DESKTOP_LYRIC__`; see
// ./README.md ("Desktop lyric bridge") for the method/event contract.
export {
  setSendLyricTextEvent,
  showDesktopLyricView,
  hideDesktopLyricView,
  play,
  pause,
  seek,
  setLyric,
  setPlaybackRate,
  toggleTranslation,
  toggleRoma,
  toggleLock,
  setColor,
  setAlpha,
  setTextSize,
  setShowToggleAnima,
  setSingleLine,
  setPosition,
  setMaxLineNum,
  setWidth,
  setLyricTextPosition,
  checkOverlayPermission,
  openOverlayPermissionActivity,
  onPositionChange,
  onLyricLinePlay,
} from './lyric-desktop.mjs'
