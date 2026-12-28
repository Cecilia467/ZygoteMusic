/**
 * Created by qianxin on 17/6/1.
 * 屏幕工具类
 * ui设计基准,iphone 6
 * width:375
 * height:667
 */
import { Dimensions, Keyboard, PixelRatio } from 'react-native'
import { windowSizeTools } from './windowSizeTools'

// 高保真的宽度和高度
const designWidth = 375.0
const designHeight = 667.0
const maxTextScale = 1.3
const maxLayoutScale = 3.1

// Only the IME may legitimately reduce the usable window height for typography.
// Split-screen / freeform windows must keep their own height.
let keyboardVisible = false
let keyboardHeight = 0
// Last window height observed while the IME was hidden. This is the safest
// baseline for split-screen / freeform windows, where the display height is
// much taller than the app window.
let lastWindowHeight = 0
try {
  const keyboard = Keyboard as typeof Keyboard | undefined
  keyboard?.addListener?.('keyboardDidShow', (event) => {
    keyboardVisible = true
    const height = event?.endCoordinates?.height
    keyboardHeight = Number.isFinite(height) && height > 0 ? height : 0
  })
  keyboard?.addListener?.('keyboardDidHide', () => {
    keyboardVisible = false
    keyboardHeight = 0
  })
} catch {}

interface Metrics {
  pixelRatio: number
  layoutScale: number
  textScale: number
}

const getWindowSize = () => {
  const size = windowSizeTools.getSize()
  if (size.width > 0 && size.height > 0) return size
  const window = Dimensions.get('window')
  if (window.width > 0 && window.height > 0) return window
  return { width: designWidth, height: designHeight }
}

// 窗口、像素密度与系统字体缩放都可能在运行期间变化，因此每次按当前状态计算，
// 避免缓存启动时的值导致页面字号在配置变化后意外缩小。
const getMetrics = (): Metrics => {
  const size = getWindowSize()
  if (keyboardVisible && typeof Keyboard.isVisible === 'function' && !Keyboard.isVisible()) {
    keyboardVisible = false
    keyboardHeight = 0
  }
  if (!keyboardVisible) lastWindowHeight = size.height
  let screenW = size.width
  // Keyboard opening shrinks the Android window height. Typography and layout
  // scale must follow the physical display, not the keyboard-resized window,
  // otherwise every TextInput/Text shrinks and the page reflows on focus.
  let screenH = size.height
  if (keyboardVisible) {
    if (keyboardHeight > 0) {
      // Only the IME shrank the window; add back its height so fullscreen and
      // split-screen windows both keep their own pre-keyboard height.
      screenH = size.height + keyboardHeight
    } else if (lastWindowHeight > size.height) {
      screenH = lastWindowHeight
    } else {
      const display = Dimensions.get('screen')
      const displayHeight = display && Number.isFinite(display.height) ? display.height : 0
      const displayWidth = display && Number.isFinite(display.width) ? display.width : 0
      // No IME height and no previous height: only a full-width window may
      // fall back to the display height. A split-screen window must not scale
      // up to the whole display.
      if (displayWidth === 0 || size.width >= displayWidth * 0.98) {
        screenH = Math.max(size.height, displayHeight)
      }
    }
  }
  if (screenW > screenH) {
    const temp = screenW
    screenW = screenH
    screenH = temp
  }
  const pixelRatio = PixelRatio.get() || 1
  const screenPxW = PixelRatio.getPixelSizeForLayoutSize(screenW)
  const screenPxH = PixelRatio.getPixelSizeForLayoutSize(screenH)
  return {
    pixelRatio,
    layoutScale: Math.min(screenPxW / designWidth, screenPxH / designHeight, maxLayoutScale),
    textScale: Math.min(screenW / designWidth, screenH / designHeight, maxTextScale),
  }
}

/**
 * 设置text
 * @param size  px
 * @returns dp
 */
export function getTextSize(size: number) {
  // 文字统一以 dp 计算，原生 Text/TextInput 已关闭系统字体缩放，
  // 避免原生再次按 SP 放大/缩小，与应用内字号设置叠加。
  return Math.floor(size * getMetrics().textScale)
}
export function setSpText(size: number) {
  return getTextSize(size) * global.lx.fontSize
}

/**
 * 设置高度
 * @param size  px
 * @returns dp
 */
export function scaleSizeH(size: number) {
  const { layoutScale, pixelRatio } = getMetrics()
  return Math.floor(size * layoutScale / pixelRatio) * global.lx.fontSize
}

/**
 * 设置宽度
 * @param size  px
 * @returns dp
 */
export function scaleSizeW(size: number) {
  const { layoutScale, pixelRatio } = getMetrics()
  return Math.floor(size * layoutScale / pixelRatio) * global.lx.fontSize
}


export const scaleSizeWR = (size: number) => {
  return size * 2 - scaleSizeW(size)
}

export const scaleSizeHR = (size: number) => {
  return size * 2 - scaleSizeH(size)
}

export const scaleSizeAbsHR = (size: number) => {
  const { layoutScale, pixelRatio } = getMetrics()
  return size * 2 - Math.floor(size * layoutScale / pixelRatio)
}
