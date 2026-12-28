import { Dimensions } from 'react-native'
import { getWindowSize as getWindowSizeRaw } from './nativeModules/utils'

export type SizeHandler = (size: { width: number, height: number }) => void

export const getWindowSize = async() => {
  return getWindowSizeRaw().then((size) => {
    const scale = Dimensions.get('window').scale || 1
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
      const index = this.listeners.indexOf(handler)
      // 已移除/未注册时 indexOf 为 -1，splice(-1, 1) 会误删最后一个监听者
      if (index > -1) this.listeners.splice(index, 1)
    }
  },
  async init() {
    let size: { width: number, height: number } | null = null
    try {
      size = await getWindowSize()
    } catch (err) {
      // A missing/failing native window-size bridge must not abort app boot;
      // fall back to RN Dimensions below.
      console.warn('getWindowSize failed, falling back to Dimensions:', err)
    }
    if (size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0) {
      this.size = size
    } else {
      const window = Dimensions.get('window')
      this.size = {
        width: Math.round(window.width),
        height: Math.round(window.height),
      }
    }
    return this.size
  },
  setWindowSize(width: number, height: number) {
    this.size = {
      width: Math.round(width),
      height: Math.round(height),
    }
    // Snapshot: a handler may unsubscribe itself/another handler while the
    // size change is being dispatched. Iterating the live array used to skip
    // the following listener after such a splice.
    for (const handler of [...this.listeners]) {
      // A handler unsubscribed by an earlier handler during this dispatch must
      // not be called, and must not shift the remaining snapshot entries.
      if (!this.listeners.includes(handler)) continue
      try {
        handler(this.size)
      } catch (err) {
        console.error('window size listener failed', err)
      }
    }
  },
}
