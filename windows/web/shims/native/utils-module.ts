// Web/UWP implementation of the Android UtilsModule (NativeModules.UtilsModule).
// Native capabilities (keep-awake, share, exit, clipboard, device info) go
// through the UWP bridge when present; browser fallbacks keep local
// development and the Playwright smoke tests working.
import { DeviceEventEmitter } from 'react-native'
import { bridge } from '@web/bridge'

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
    DeviceEventEmitter.emit('screen-size-changed', getPhysicalWindowSize())
  })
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
    async getSystemBarInsets(): Promise<null> {
      return null
    },
    setNavigationBarStyle(_darkIcons: boolean) {},
    async getWindowSize(): Promise<{ width: number, height: number }> {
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
}
