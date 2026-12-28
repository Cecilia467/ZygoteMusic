import { useEffect, useState } from 'react'
import { AccessibilityInfo, AppState } from 'react-native'

/** Start still until the system preference has resolved. */
export default function usePlayerMotion() {
  const [reducedMotion, setReducedMotion] = useState(true)
  // 冷启动时 currentState 可能为 null/unknown；只有明确处于后台/非活跃才应关闭动画。
  const [active, setActive] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive')

  useEffect(() => {
    let mounted = true
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setReducedMotion(value)
    }).catch(() => {})
    const preference = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion)
    const appState = AppState.addEventListener('change', (state) => { setActive(state === 'active') })
    return () => {
      mounted = false
      preference.remove()
      appState.remove()
    }
  }, [])

  return active && !reducedMotion
}
