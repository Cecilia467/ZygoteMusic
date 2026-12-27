import useWindowSize from './useWindowSize'
import { isWideLayout } from '../layoutMode'

const isUwpMobileHost = () => {
  try {
    const host = (globalThis as any).__ZYGOTE_UWP__
    return !!(host && host.platform === 'uwp' && host.isMobile)
  } catch {
    return false
  }
}

/** True on tablets / desktop windows where the wide layout is active. */
export default () => {
  const windowSize = useWindowSize()

  // Windows 10 Mobile is always a compact phone layout, regardless of what
  // viewport/DPI numbers an EdgeHTML WebView reports.
  if (isUwpMobileHost()) return false
  return isWideLayout(windowSize.width, windowSize.height)
}
