export default class Event {
  listeners: Map<string, Array<(...args: any[]) => any>>
  constructor() {
    this.listeners = new Map()
  }

  on(eventName: string, listener: (...args: any[]) => any) {
    let targetListeners = this.listeners.get(eventName)
    if (!targetListeners) this.listeners.set(eventName, targetListeners = [])
    targetListeners.push(listener)
  }

  off(eventName: string, listener: (...args: any[]) => any) {
    let targetListeners = this.listeners.get(eventName)
    if (!targetListeners) return
    const index = targetListeners.indexOf(listener)
    if (index < 0) return
    targetListeners.splice(index, 1)
  }

  emit(eventName: string, ...args: any[]) {
    setImmediate(() => {
      let targetListeners = this.listeners.get(eventName)
      if (!targetListeners) return
      // 监听器执行期间可能有组件挂载/卸载并增删监听器，
      // 遍历快照以避免漏掉后续监听器（如切换抽屉方向时 Header 换边导致 Content 收不到更新）
      for (const listener of targetListeners.slice()) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
          listener(...args)
        } catch (err) {
          // One faulty subscriber must not prevent the remaining listeners
          // from receiving the event (or escape as an uncaught exception).
          console.error(`event listener failed: ${eventName}`, err)
        }
      }
    })
  }

  offAll(eventName: string) {
    let targetListeners = this.listeners.get(eventName)
    if (!targetListeners) return
    this.listeners.delete(eventName)
  }
}
