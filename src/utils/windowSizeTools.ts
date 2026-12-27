import { Dimensions } from 'react-native'
import { getWindowSize as getWindowSizeRaw } from './nativeModules/utils'

export type SizeHandler = (size: { width: number, height: number }) => void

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
      const index = this.listeners.indexOf(handler)
      // 已移除/未注册时 indexOf 为 -1，splice(-1, 1) 会误删最后一个监听者
      if (index > -1) this.listeners.splice(index, 1)
    }
  },
  async init() {
    const size = await getWindowSize()
    if (size.width) {
      this.size = size
    } else {
      const window = Dimensions.get('window')
      this.size = {
        width: Math.round(window.width),
        height: Math.round(window.height),
      }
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
