// Safety net used while the full native-module shims are being loaded, and as
// a last-resort browser implementation if a module is missing. `main.tsx` only
// installs these when `installNativeModules` did not provide the real module.
import { DeviceEventEmitter } from 'react-native'
import { bridge } from '@web/bridge'

const callBridge = async<T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  if (!bridge.available) return fallback
  try {
    return await fn()
  } catch {
    return fallback
  }
}

const getPhysicalWindowSize = () => {
  const dpr = window.devicePixelRatio || 1
  return {
    width: Math.round(window.innerWidth * dpr),
    height: Math.round(window.innerHeight * dpr),
  }
}

export function installLeadFallback(NativeModules: Record<string, any>): void {
  if (!NativeModules) return

  if (!NativeModules.UtilsModule) {
    const resizeListeners = new Set<(size: { width: number, height: number }) => void>()
    let resizeBound = false
    const bindResize = () => {
      if (resizeBound) return
      resizeBound = true
      window.addEventListener('resize', () => {
        const size = getPhysicalWindowSize()
        for (const listener of resizeListeners) {
          try { listener(size) } catch {}
        }
        DeviceEventEmitter.emit('screen-size-changed', size)
      })
    }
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
      getSupportedAbis: async() => ['x64'],
      installApk: async() => false,
      screenkeepAwake() {
        if (bridge.available) void bridge.app.setKeepAwake(true).catch(() => {})
      },
      screenUnkeepAwake() {
        if (bridge.available) void bridge.app.setKeepAwake(false).catch(() => {})
      },
      getWIFIIPV4Address: async() => '',
      getDeviceName: async() => {
        const info = await callBridge(() => bridge.device.info(), {} as Record<string, any>)
        return (info as any)?.name || 'Windows'
      },
      isNotificationsEnabled: async() => true,
      openNotificationPermissionActivity: async() => true,
      shareText: async(_shareTitle: string, title: string, text: string) => {
        if (bridge.available) {
          try {
            await bridge.request('share.text', { title, text })
            return
          } catch {}
        }
        try {
          if (navigator.share) {
            await navigator.share({ title, text })
            return
          }
        } catch {}
        try { await navigator.clipboard?.writeText(text) } catch {}
      },
      getSystemLocales: async() => {
        let lang = 'en-us'
        try {
          lang = String(navigator.language || 'en-US').toLowerCase()
        } catch {}
        if (lang === 'zh-tw' || lang === 'zh-hk' || lang === 'zh-mo') return 'zh_tw'
        if (lang.startsWith('zh')) return 'zh_cn'
        return 'en_us'
      },
      getSystemBarInsets: async() => null,
      setNavigationBarStyle: async() => {},
      getWindowSize: async() => getPhysicalWindowSize(),
      listenWindowSizeChanged() {
        bindResize()
      },
      isIgnoringBatteryOptimization: async() => true,
      requestIgnoreBatteryOptimization: async() => true,
    }
    NativeModules.UtilsModule = UtilsModule
  }

  if (!NativeModules.CacheModule) {
    NativeModules.CacheModule = {
      addListener() {},
      removeListeners() {},
      getAppCacheSize: async() => 0,
      clearAppCache: async() => {},
    }
  }

  if (!NativeModules.UserApiModule) {
    NativeModules.UserApiModule = {
      addListener() {},
      removeListeners() {},
      loadScript(info: any) {
        // Tell the app immediately that this source could not be initialised
        // instead of leaving apiInitPromise pending forever.
        window.setTimeout(() => {
          try {
            DeviceEventEmitter.emit('api-action', {
              action: 'init',
              data: JSON.stringify({
                status: false,
                errorMessage: 'Custom source runtime is not available.',
                info: { id: info?.id, name: info?.name ?? '', description: info?.description ?? '', version: info?.version ?? '', author: info?.author ?? '', homepage: info?.homepage ?? '' },
              }),
            })
          } catch {}
        }, 0)
      },
      sendAction() {},
      destroy() {},
    }
  }

  if (!NativeModules.LyricModule) {
    const resolved = async() => undefined
    NativeModules.LyricModule = new Proxy({ addListener() {}, removeListeners() {} } as Record<string, any>, {
      get(target, prop) {
        if (typeof prop === 'string' && prop in target) return target[prop]
        return resolved
      },
    })
  }
}
