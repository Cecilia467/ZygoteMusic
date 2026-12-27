import { useSyncExternalStore } from 'react'

// 只在最上层页面、且没有弹窗/抽屉遮挡时播放壁纸动画，避免被覆盖的页面继续消耗 GPU。
let foregroundScreenId: string | null = null
let overlayCount = 0
const foregroundListeners = new Set<() => void>()
const overlayListeners = new Set<() => void>()

const emit = (listeners: Set<() => void>) => {
  for (const listener of listeners) listener()
}

export const getForegroundScreen = () => foregroundScreenId

export const setForegroundScreen = (id: string | null) => {
  if (foregroundScreenId == id) return
  foregroundScreenId = id
  emit(foregroundListeners)
}

export const subscribeForegroundScreen = (listener: () => void) => {
  foregroundListeners.add(listener)
  return () => { foregroundListeners.delete(listener) }
}

export const getMotionOverlayCount = () => overlayCount

export const isMotionOverlayActive = () => overlayCount > 0

export const subscribeMotionOverlay = (listener: () => void) => {
  overlayListeners.add(listener)
  return () => { overlayListeners.delete(listener) }
}

/** 注册一层遮挡物（弹窗、抽屉等）；返回幂等的释放函数。 */
export const addMotionOverlay = () => {
  overlayCount++
  if (overlayCount == 1) emit(overlayListeners)
  let active = true
  return () => {
    if (!active) return
    active = false
    overlayCount = Math.max(0, overlayCount - 1)
    if (overlayCount == 0) emit(overlayListeners)
  }
}

// useSyncExternalStore re-checks the snapshot after subscribing. A plain
// useState + useEffect subscription missed the first componentDidAppear event
// when it fired between render and the passive effect, leaving `foreground`
// permanently null on web/UWP — which silently disabled the wallpaper motion
// (and made the background appear frozen) even though the screen was active.
export const useForegroundScreen = () => useSyncExternalStore(subscribeForegroundScreen, getForegroundScreen)

export const useMotionOverlayActive = () => useSyncExternalStore(subscribeMotionOverlay, isMotionOverlayActive)
