import { AppState, Dimensions, NativeEventEmitter, NativeModules, Platform, StatusBar } from 'react-native'

const UtilsModule = NativeModules.UtilsModule as {
  exitApp?: () => void
  getSupportedAbis?: () => Promise<string[]>
  installApk?: (filePath: string, fileProviderAuthority: string) => Promise<void>
  screenkeepAwake?: () => void
  screenUnkeepAwake?: () => void
  getWIFIIPV4Address?: () => Promise<string | null>
  getDeviceName?: () => Promise<string | null>
  isNotificationsEnabled?: () => Promise<boolean>
  openNotificationPermissionActivity?: () => Promise<boolean>
  shareText?: (shareTitle: string, title: string, text: string) => void
  getSystemLocales?: () => Promise<string | null>
  getSystemBarInsets?: () => Promise<SystemBarInsets | null>
  addListener: (eventName: string) => void
  removeListeners: (count: number) => void
  setSystemBarInsetsEventActive?: (active: boolean) => void
  setNavigationBarStyle?: (darkIcons: boolean) => void
  getWindowSize?: () => Promise<{ width: number, height: number }>
  isIgnoringBatteryOptimization?: () => Promise<boolean>
  requestIgnoreBatteryOptimization?: () => Promise<boolean>
} | undefined

export const exitApp = () => {
  UtilsModule?.exitApp?.()
}

export const getSupportedAbis = async(): Promise<string[]> => {
  return (await UtilsModule?.getSupportedAbis?.()) ?? []
}

export const installApk = async(filePath: string, fileProviderAuthority: string): Promise<void> => {
  if (typeof UtilsModule?.installApk !== 'function') throw new Error('installApk is not supported on this platform')
  return UtilsModule.installApk(filePath, fileProviderAuthority)
}


export const screenkeepAwake = () => {
  if (global.lx.isScreenKeepAwake) return
  global.lx.isScreenKeepAwake = true
  UtilsModule?.screenkeepAwake?.()
}
export const screenUnkeepAwake = () => {
  if (!global.lx.isScreenKeepAwake) return
  global.lx.isScreenKeepAwake = false
  UtilsModule?.screenUnkeepAwake?.()
}

export const getWIFIIPV4Address = async(): Promise<string> => {
  return (await UtilsModule?.getWIFIIPV4Address?.()) ?? '0.0.0.0'
}

export const getDeviceName = async(): Promise<string> => {
  if (typeof UtilsModule?.getDeviceName !== 'function') return 'Unknown'
  return UtilsModule.getDeviceName().then((deviceName: string | null) => deviceName ?? 'Unknown')
}

export const isNotificationsEnabled = async(): Promise<boolean> => {
  if (typeof UtilsModule?.isNotificationsEnabled !== 'function') return false
  return UtilsModule.isNotificationsEnabled()
}

export const requestNotificationPermission = async() => new Promise<boolean>((resolve) => {
  if (typeof UtilsModule?.openNotificationPermissionActivity !== 'function') {
    resolve(false)
    return
  }
  let subscription = AppState.addEventListener('change', (state) => {
    if (state != 'active') return
    subscription.remove()
    setTimeout(() => {
      void isNotificationsEnabled().then(resolve, () => { resolve(false) })
    }, 1000)
  })
  UtilsModule.openNotificationPermissionActivity().then((result: boolean) => {
    if (result) return
    subscription.remove()
    resolve(false)
  }).catch(() => {
    // 原生调用失败时释放监听，避免 Promise 永不结束
    subscription.remove()
    resolve(false)
  })
})

export const shareText = async(shareTitle: string, title: string, text: string): Promise<void> => {
  UtilsModule?.shareText?.(shareTitle, title, text)
}

export const getSystemLocales = async(): Promise<string> => {
  return (await UtilsModule?.getSystemLocales?.()) ?? ''
}

export const onScreenStateChange = (handler: (state: 'ON' | 'OFF') => void): () => void => {
  if (!UtilsModule) return () => {}
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  const eventEmitter = new NativeEventEmitter(UtilsModule)
  const eventListener = eventEmitter.addListener('screen-state', event => {
    handler((event as { state: 'ON' | 'OFF' }).state)
  })

  return () => {
    eventListener.remove()
  }
}

export interface SystemBarInsets {
  left: number
  right: number
  bottom: number
  statusBarTop: number
  stableStatusBarTop: number
  cutoutTop: number
}

// The UWP shell (desktop + Windows 10 Mobile) exposes the same UtilsModule surface through
// window.__ZYGOTE_UWP__; its insets are zeros on desktop and ApplicationView.VisibleBounds-based
// on mobile. Android keeps using the native module; iOS and plain browsers stay null/zero.
const isUwpHost = () => {
  try {
    const host = (globalThis as any).__ZYGOTE_UWP__
    return !!host && host.platform === 'uwp'
  } catch {
    return false
  }
}
const supportsSystemBarInsets = () => Platform.OS == 'android' || isUwpHost()

const sanitizeInset = (value: unknown, fallback = 0) => {
  if (typeof value != 'number' || !Number.isFinite(value)) return fallback
  return Math.max(0, value)
}

const fallbackStatusBarHeight = Platform.OS == 'android' ? sanitizeInset(StatusBar.currentHeight) : 0
let latestInsets: SystemBarInsets = {
  left: 0,
  right: 0,
  bottom: 0,
  statusBarTop: fallbackStatusBarHeight,
  stableStatusBarTop: fallbackStatusBarHeight,
  cutoutTop: 0,
}
const insetSubscribers = new Set<() => void>()
let stopListening: (() => void) | undefined
let insetRevision = 0

export const getLatestSystemBarInsets = () => latestInsets

const publishSystemBarInsets = (value: unknown) => {
  if (typeof value != 'object' || value == null) return
  const insets = value as Partial<Record<keyof SystemBarInsets, unknown>>
  const next: SystemBarInsets = {
    left: sanitizeInset(insets.left, latestInsets.left),
    right: sanitizeInset(insets.right, latestInsets.right),
    bottom: sanitizeInset(insets.bottom, latestInsets.bottom),
    statusBarTop: sanitizeInset(insets.statusBarTop, latestInsets.statusBarTop),
    stableStatusBarTop: sanitizeInset(insets.stableStatusBarTop, latestInsets.stableStatusBarTop),
    cutoutTop: sanitizeInset(insets.cutoutTop, latestInsets.cutoutTop),
  }
  if ((Object.keys(next) as Array<keyof SystemBarInsets>).every(key => next[key] == latestInsets[key])) return
  latestInsets = next
  insetSubscribers.forEach(listener => { listener() })
}

export const getSystemBarInsets = async(): Promise<SystemBarInsets | null> => {
  if (!supportsSystemBarInsets() || typeof UtilsModule?.getSystemBarInsets != 'function') return null
  try {
    return await UtilsModule.getSystemBarInsets()
  } catch {
    return null
  }
}

const refreshSystemBarInsets = () => {
  const revision = ++insetRevision
  void getSystemBarInsets().then(value => {
    if (revision == insetRevision) publishSystemBarInsets(value)
  })
}

export const subscribeSystemBarInsets = (listener: () => void) => {
  if (!supportsSystemBarInsets()) return () => {}
  insetSubscribers.add(listener)
  if (insetSubscribers.size == 1) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    const eventEmitter = new NativeEventEmitter(UtilsModule)
    const insetSubscription = eventEmitter.addListener('system-bar-insets-changed', (value: unknown) => {
      // An in-flight query may describe the layout before this event.
      if (value == null) return
      insetRevision++
      publishSystemBarInsets(value)
    })
    UtilsModule?.setSystemBarInsetsEventActive?.(true)
    const appStateSubscription = AppState.addEventListener('change', state => {
      if (state == 'active') refreshSystemBarInsets()
    })
    refreshSystemBarInsets()
    stopListening = () => {
      insetRevision++
      insetSubscription.remove()
      appStateSubscription.remove()
      UtilsModule?.setSystemBarInsetsEventActive?.(false)
    }
  }
  return () => {
    insetSubscribers.delete(listener)
    if (insetSubscribers.size != 0) return
    stopListening?.()
    stopListening = undefined
  }
}

export const getStatusBarPadding = (insets: SystemBarInsets, alwaysKeepStatusBarHeight: boolean) => Math.max(
  insets.statusBarTop,
  alwaysKeepStatusBarHeight ? insets.stableStatusBarTop : 0,
  insets.cutoutTop,
)

export const setNavigationBarStyle = (darkIcons: boolean) => {
  if (Platform.OS == 'android' || isUwpHost()) UtilsModule?.setNavigationBarStyle?.(darkIcons)
}

export const getWindowSize = async(): Promise<{ width: number, height: number }> => {
  if (typeof UtilsModule?.getWindowSize === 'function') return UtilsModule.getWindowSize()
  const window = Dimensions.get('window')
  return {
    width: Math.round(window.width * window.scale),
    height: Math.round(window.height * window.scale),
  }
}

export const onWindowSizeChange = (handler: (size: { width: number, height: number }) => void): () => void => {
  // No native screen-size event exists; derive from RN Dimensions and keep the
  // same physical-pixel contract as native getWindowSize().
  const sub = Dimensions.addEventListener('change', ({ window }: { window: { width: number, height: number, scale: number } }) => {
    handler({
      width: Math.round(window.width * window.scale),
      height: Math.round(window.height * window.scale),
    })
  })
  return () => {
    sub.remove()
  }
}

export const isIgnoringBatteryOptimization = async(): Promise<boolean> => {
  if (typeof UtilsModule?.isIgnoringBatteryOptimization !== 'function') return true
  return UtilsModule.isIgnoringBatteryOptimization()
}

export const requestIgnoreBatteryOptimization = async() => new Promise<boolean>((resolve) => {
  if (typeof UtilsModule?.requestIgnoreBatteryOptimization !== 'function') {
    resolve(false)
    return
  }
  let subscription = AppState.addEventListener('change', (state) => {
    if (state != 'active') return
    subscription.remove()
    setTimeout(() => {
      void isIgnoringBatteryOptimization().then(resolve, () => { resolve(false) })
    }, 1000)
  })
  UtilsModule.requestIgnoreBatteryOptimization().then((result: boolean) => {
    if (result) return
    subscription.remove()
    resolve(false)
  }).catch(() => {
    subscription.remove()
    resolve(false)
  })
})
