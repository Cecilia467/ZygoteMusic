import { DeviceEventEmitter, Dimensions } from 'react-native'
import { getWindowSize as getWindowSizeRaw } from './nativeModules/utils'
// import { log } from './log'

export type SizeHandler = (size: { width: number, height: number }) => void

const isUwpMobileHost = () => {
  try {
    const host = (globalThis as any).__ZYGOTE_UWP__
    return !!(host && host.platform === 'uwp' && host.isMobile)
  } catch {
    return false
  }
}
let uwpMobileSizeBound = false

export const getWindowSize = async() => {
  return getWindowSizeRaw().then((size) => {
    const scale = Dimensions.get('window').scale
    size.width = size.width / scale
    size.height = size.height / scale
    return size
  })
}

export const windowSizeTools = {
  size: {
    width: 0,
    height: 0,
  },
  listeners: [] as SizeHandler[],
  getSize() {
    return this.size
  },
  onSizeChanged(handler: SizeHandler) {
    this.listeners.push(handler)

    return () => {
      this.listeners.splice(this.listeners.indexOf(handler), 1)
    }
  },
  async init() {
    // Dimensions.addEventListener('change', () => {
    //   void getWindowSize().then((size) => {
    //     if (!size.width) return
    //     const scale = Dimensions.get('screen').scale
    //     size.width = Math.round(size.width / scale)
    //     size.height = Math.round(size.height / scale) + (StatusBar.currentHeight ?? 0)
    //     this.size = size
    //     for (const handler of this.listeners) handler(size)
    //   })
    // })
    const size = await getWindowSize()
    // log.info('win size', size)
    if (size.width) {
      this.size = size
    } else {
      const window = Dimensions.get('window')
      // log.info('Dimensions window size', window)
      this.size = {
        width: Math.round(window.width),
        height: Math.round(window.height),
      }
    }
    // console.log('init windowSizeTools')
    if (isUwpMobileHost() && !uwpMobileSizeBound) {
      uwpMobileSizeBound = true
      // Native window.resized payloads are DIPs; shims emit them as physical
      // pixels (DIPs * devicePixelRatio), matching the UtilsModule contract.
      // Divide by Dimensions.scale here so the app keeps DIP/CSS-pixel sizes
      // even when the EdgeHTML WebView reports a wrong innerWidth/DPR.
      DeviceEventEmitter.addListener('screen-size-changed', (event: { width?: number, height?: number }) => {
        const width = Number(event?.width) || 0
        const height = Number(event?.height) || 0
        if (!(width > 0) || !(height > 0)) return
        const scale = Dimensions.get('window').scale || 1
        windowSizeTools.setWindowSize(width / scale, height / scale)
      })
    }
    return size
  },
  setWindowSize(width: number, height: number) {
    this.size = {
      width: Math.round(width),
      height: Math.round(height),
    }
    for (const handler of this.listeners) handler(this.size)
  },
}
