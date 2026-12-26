// Web/UWP placeholder for NativeModules.LyricModule.
//
// The app's desktop-lyric wrapper is redirected to the player shim
// (`windows/web/shims/player/lyricDesktop.ts`), so this module is only a
// defensive fallback for code that still reaches for NativeModules.LyricModule.
// It resolves every call as a harmless no-op.
export function installLyricModule(NativeModules: Record<string, any>): void {
  if (NativeModules.LyricModule) return
  const noop = async() => undefined
  const target: Record<string, any> = {
    addListener() {},
    removeListeners() {},
    setSendLyricTextEvent: noop,
    showDesktopLyric: noop,
    hideDesktopLyric: noop,
    play: noop,
    pause: noop,
    setLyric: noop,
    setPlaybackRate: noop,
    toggleTranslation: noop,
    toggleRoma: noop,
    toggleLock: noop,
    setColor: noop,
    setAlpha: noop,
    setTextSize: noop,
    setShowToggleAnima: noop,
    setSingleLine: noop,
    setPosition: noop,
    setMaxLineNum: noop,
    setWidth: noop,
    setLyricTextPosition: noop,
    checkOverlayPermission: noop,
    openOverlayPermissionActivity: noop,
  }
  NativeModules.LyricModule = new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop as string]
      return noop
    },
  })
}
