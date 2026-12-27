// Web/UWP implementation of the Android UtilsModule (NativeModules.UtilsModule).
// Native capabilities (keep-awake, share, exit, clipboard, device info) go
// through the UWP bridge when present; browser fallbacks keep local
// development and the Playwright smoke tests working.
import { DeviceEventEmitter } from 'react-native'
import { bridge } from '@web/bridge'

const isUwpHost = (): boolean => {
  try {
    const host = (globalThis as any).__ZYGOTE_UWP__
    return !!(host && host.platform === 'uwp')
  } catch {
    return false
  }
}

const getPhysicalWindowSize = () => {
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
  return {
    width: Math.round((typeof window !== 'undefined' ? window.innerWidth : 0) * dpr),
    height: Math.round((typeof window !== 'undefined' ? window.innerHeight : 0) * dpr),
  }
}

const localeFromTag = (tag: string): string => {
  const lang = String(tag || 'en-US').toLowerCase().replace('_', '-')
  // The app's i18n catalog keys are `zh_cn`, `zh_tw`, `en_us` (underscores).
  if (lang === 'zh-tw' || lang === 'zh-hk' || lang === 'zh-mo' || lang.startsWith('zh-hant')) return 'zh_tw'
  if (lang.startsWith('zh')) return 'zh_cn'
  return 'en_us'
}

const browserShare = async(title: string, text: string) => {
  try {
    const nav = navigator as any
    if (nav.share) {
      await nav.share({ title, text })
      return
    }
  } catch {}
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
  } catch {}
}

const deviceInfoCache: { value: Record<string, any> | null } = { value: null }
const getDeviceInfo = async(): Promise<Record<string, any>> => {
  if (deviceInfoCache.value) return deviceInfoCache.value
  if (!bridge.available) return {}
  try {
    deviceInfoCache.value = await bridge.device.info()
    return deviceInfoCache.value || {}
  } catch {
    return {}
  }
}

let visibilityBound = false
const emitScreenState = (state: 'ON' | 'OFF') => {
  DeviceEventEmitter.emit('screen-state', { state })
}
const bindVisibility = () => {
  if (visibilityBound || typeof document === 'undefined') return
  visibilityBound = true
  document.addEventListener('visibilitychange', () => {
    emitScreenState(document.visibilityState === 'visible' ? 'ON' : 'OFF')
  })
}

const windowResizeBound = { value: false }
const bindWindowResize = () => {
  if (windowResizeBound.value || typeof window === 'undefined') return
  windowResizeBound.value = true
  window.addEventListener('resize', () => {
    // On UWP Mobile the DOM viewport/devicePixelRatio can disagree with the
    // native window bounds. Use the native `window.resized` event instead
    // (wired by shims/native/index.ts) so layout never sees the wrong size.
    if (isUwpMobileHost()) return
    DeviceEventEmitter.emit('screen-size-changed', getPhysicalWindowSize())
  })
}

// ---------------------------------------------------------------------------------------------
// U-5: Linking-like global for UWP deep links / file activations.
//   window.__ZYGOTE_UWP_LAUNCH__.getInitialURL() -> Promise<string|null>
//   window.__ZYGOTE_UWP_LAUNCH__.addEventListener('url', handler) -> { remove() }
// Backed by the bridge RPC `app.getLaunchInfo` (cold start + every activation since startup)
// and the native event `app.launch` (warm activations). URLs are protocol URIs verbatim
// (lxmusic://..., xyplayer://...) or file:/// URIs for file associations.
// ---------------------------------------------------------------------------------------------
interface UwpLaunchItem {
  kind?: string
  uri?: string
  filePath?: string
  handle?: string
  name?: string
  ext?: string
  argument?: string
}

const launchKeyOf = (item: UwpLaunchItem | null | undefined): string => {
  if (!item) return ''
  return [item.kind || '', item.uri || '', item.filePath || '', item.argument || ''].join('|')
}

const launchUrlOf = (item: UwpLaunchItem | null | undefined): string => {
  if (!item) return ''
  if (item.kind === 'file') {
    if (item.uri) return String(item.uri)
    if (item.filePath) return 'file:///' + String(item.filePath).replace(/\\/g, '/')
    return ''
  }
  if (item.uri) return String(item.uri)
  if (item.argument && /^(lxmusic|xyplayer|file):\/\//i.test(item.argument)) return String(item.argument)
  return ''
}

const launchGlobalState: {
  installed: boolean
  seen: Set<string>
  urls: string[]
  listeners: Set<(event: { url: string }) => void>
  initialPromise: Promise<string | null> | null
  errors: string[]
} = {
  installed: false,
  seen: new Set<string>(),
  urls: [],
  listeners: new Set<(event: { url: string }) => void>(),
  initialPromise: null,
  errors: [],
}

const ingestInitialLaunch = (item: UwpLaunchItem): void => {
  const key = launchKeyOf(item)
  if (!key || launchGlobalState.seen.has(key)) return
  launchGlobalState.seen.add(key)
  const url = launchUrlOf(item)
  if (url) launchGlobalState.urls.push(url)
}

const deliverLiveLaunch = (item: UwpLaunchItem): void => {
  const key = launchKeyOf(item)
  if (!key || launchGlobalState.seen.has(key)) return
  launchGlobalState.seen.add(key)
  const url = launchUrlOf(item)
  if (!url) return
  launchGlobalState.urls.push(url)
  launchGlobalState.listeners.forEach((listener) => {
    try { listener({ url }) } catch (err) {
      launchGlobalState.errors.push(String(err))
    }
  })
}

const ensureUwpLaunchInfo = (): Promise<string | null> => {
  if (launchGlobalState.initialPromise) return launchGlobalState.initialPromise
  launchGlobalState.initialPromise = (async() => {
    if (!bridge.available) return null
    try {
      const res: any = await bridge.request('app.getLaunchInfo', {}, { timeoutMs: 6000 })
      const list: UwpLaunchItem[] = res && Array.isArray(res.launches) ? res.launches : []
      for (const item of list) ingestInitialLaunch(item)
    } catch (err) {
      launchGlobalState.errors.push(String(err))
    }
    return launchGlobalState.urls.length ? launchGlobalState.urls[0] : null
  })()
  return launchGlobalState.initialPromise
}

const installUwpLaunchGlobal = (): void => {
  if (typeof window === 'undefined' || launchGlobalState.installed) return
  const w = window as any
  if (!w.__ZYGOTE_UWP__ || w.__ZYGOTE_UWP__.platform !== 'uwp') return
  launchGlobalState.installed = true
  try {
    // Live activations while the app is already running. Registered before the initial
    // getLaunchInfo call; duplicates between the two are filtered by launchKeyOf().
    bridge.on('app.launch', (payload: any) => {
      if (payload && typeof payload === 'object') deliverLiveLaunch(payload as UwpLaunchItem)
    })
  } catch {}
  w.__ZYGOTE_UWP_LAUNCH__ = {
    getInitialURL(): Promise<string | null> {
      return ensureUwpLaunchInfo()
    },
    getLaunchInfo(): Promise<{ launches: UwpLaunchItem[] }> {
      return bridge.request('app.getLaunchInfo', {}, { timeoutMs: 6000 })
    },
    addEventListener(type: string, handler: (event: { url: string }) => void): { remove: () => void } {
      if (type === 'url' && typeof handler === 'function') launchGlobalState.listeners.add(handler)
      return {
        remove: () => {
          launchGlobalState.listeners.delete(handler)
        },
      }
    },
    removeEventListener(type: string, handler: (event: { url: string }) => void): void {
      if (type === 'url') launchGlobalState.listeners.delete(handler)
    },
    getUrls(): string[] {
      return launchGlobalState.urls.slice()
    },
    _diagnostics(): { seen: number, urls: string[], listeners: number, errors: string[] } {
      return {
        seen: launchGlobalState.seen.size,
        urls: launchGlobalState.urls.slice(),
        listeners: launchGlobalState.listeners.size,
        errors: launchGlobalState.errors.slice(),
      }
    },
  }
  // Kick off the cold-start query immediately so the initial URL is ready by the time the app
  // initialises its deep-link layer.
  void ensureUwpLaunchInfo()
}

// U-8: status bar colour/visibility for Windows 10 Mobile (no-op on desktop). Called at startup
// and whenever the native shell reports a system theme change. The native side keeps the
// status bar height in ApplicationView.VisibleBounds; app.getSystemBarInsets exposes it.
const isUwpMobileHost = (): boolean => {
  try {
    return typeof window !== 'undefined' && !!(window as any).__ZYGOTE_UWP__ && !!(window as any).__ZYGOTE_UWP__.isMobile
  } catch {
    return false
  }
}

const applyUwpStatusBar = (dark: boolean): void => {
  if (!bridge.available || !isUwpMobileHost()) return
  void bridge.app.setStatusBar({
    visible: true,
    color: dark ? '#0B0B0F' : '#F5F5F5',
    foreground: dark ? '#FFFFFF' : '#000000',
  }).catch(() => {})
}

export function installUtilsModule(NativeModules: Record<string, any>): void {
  const UtilsModule: Record<string, any> = {
    addListener(_eventName?: string) {},
    removeListeners(_count?: number) {},
    exitApp() {
      if (bridge.available) {
        void bridge.app.exit().catch(() => {})
        return
      }
      try { window.close() } catch {}
    },
    async getSupportedAbis(): Promise<string[]> {
      const info = await getDeviceInfo()
      return [String(info.arch || 'x64')]
    },
    async installApk(_filePath: string, _authority?: string): Promise<never> {
      throw new Error('Installing APK packages is not supported on Windows')
    },
    screenkeepAwake() {
      if (bridge.available) void bridge.app.setKeepAwake(true).catch(() => {})
    },
    screenUnkeepAwake() {
      if (bridge.available) void bridge.app.setKeepAwake(false).catch(() => {})
    },
    async getWIFIIPV4Address(): Promise<string> {
      const info = await getDeviceInfo()
      return String(info.ipv4 || info.ip || '')
    },
    async getDeviceName(): Promise<string> {
      const info = await getDeviceInfo()
      return String(info.name || info.deviceName || 'Windows')
    },
    async isNotificationsEnabled(): Promise<boolean> {
      // UWP apps can raise toasts without a runtime permission prompt, and
      // the web/UWP port does not gate playback behind an Android-style
      // notification permission dialog. Treat notifications as available so
      // the first play starts immediately (as it does on Android when granted).
      return true
    },
    async openNotificationPermissionActivity(): Promise<boolean> {
      return true
    },
    shareText(shareTitle: string, title: string, text: string) {
      if (bridge.available) {
        void bridge.share.text({ title: title || shareTitle, text }).catch(() => {})
        return
      }
      void browserShare(title || shareTitle, text)
    },
    async getSystemLocales(): Promise<string> {
      if (bridge.available) {
        try {
          const res = await bridge.locale.get()
          if (res?.language) return localeFromTag(res.language)
        } catch {}
      }
      try {
        return localeFromTag(navigator.language || 'en-US')
      } catch {
        return 'en-us'
      }
    },
    async getSystemBarInsets(): Promise<{
      left: number
      right: number
      bottom: number
      statusBarTop: number
      stableStatusBarTop: number
      cutoutTop: number
    }> {
      // U-8: wired to the native shell. Desktop returns all zeros (no system bars overlapping the
      // app window); Windows 10 Mobile derives statusBarTop/stableStatusBarTop from
      // ApplicationView.VisibleBounds.Top (after app.setStatusBar / fullscreen changes).
      if (bridge.available) {
        try {
          const res: any = await bridge.request('app.getSystemBarInsets', {}, { timeoutMs: 5000 })
          if (res && typeof res === 'object') {
            const safe = (value: unknown) => {
              const n = Number(value)
              return Number.isFinite(n) && n > 0 ? n : 0
            }
            return {
              left: safe(res.left),
              right: safe(res.right),
              bottom: safe(res.bottom),
              statusBarTop: safe(res.statusBarTop),
              stableStatusBarTop: safe(res.stableStatusBarTop),
              cutoutTop: safe(res.cutoutTop),
            }
          }
        } catch {}
      }
      return { left: 0, right: 0, bottom: 0, statusBarTop: 0, stableStatusBarTop: 0, cutoutTop: 0 }
    },
    setNavigationBarStyle(darkIcons: boolean) {
      // Android-only API; on UWP Mobile map it to the status-bar foreground colour.
      if (bridge.available && isUwpMobileHost()) {
        void bridge.app.setStatusBar({
          visible: true,
          foreground: darkIcons ? '#000000' : '#FFFFFF',
        }).catch(() => {})
      }
    },
    async getWindowSize(): Promise<{ width: number, height: number }> {
      if (bridge.available && isUwpHost()) {
        try {
          const info: any = await bridge.window.getInfo()
          const width = Number(info && info.width) || 0
          const height = Number(info && info.height) || 0
          const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
          if (width > 0 && height > 0) {
            // windowSizeTools divides by Dimensions.scale (devicePixelRatio), so
            // return native DIPs in the same physical-pixel contract as Android.
            return { width: Math.round(width * dpr), height: Math.round(height * dpr) }
          }
        } catch {}
      }
      return getPhysicalWindowSize()
    },
    listenWindowSizeChanged() {
      bindWindowResize()
    },
    async isIgnoringBatteryOptimization(): Promise<boolean> {
      return true
    },
    async requestIgnoreBatteryOptimization(): Promise<boolean> {
      return true
    },
  }
  NativeModules.UtilsModule = UtilsModule
  bindVisibility()
  installUwpLaunchGlobal()
  // U-8: paint the mobile status bar in the app palette and follow system theme changes.
  if (isUwpMobileHost()) {
    let dark = true
    try {
      dark = !(window as any).__ZYGOTE_UWP__ || (window as any).__ZYGOTE_UWP__.theme !== 'light'
    } catch {}
    applyUwpStatusBar(dark)
    try {
      DeviceEventEmitter.addListener('theme-changed', (payload: any) => {
        applyUwpStatusBar(!(payload && payload.theme === 'light'))
      })
    } catch {}
    // U-8: re-query insets after window / fullscreen / status-bar changes and notify listeners
    // through the same event name the Android module uses.
    try {
      bridge.on('window.resized', () => {
        void UtilsModule.getSystemBarInsets().then((value: any) => {
          if (value) DeviceEventEmitter.emit('system-bar-insets-changed', value)
        })
      })
    } catch {}
  }
}
