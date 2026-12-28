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
    // Remove every registration of this listener. `off` used to remove only
    // the first occurrence, so a listener registered twice kept receiving
    // events after it was supposedly unsubscribed.
    const nextListeners = targetListeners.filter(item => item !== listener)
    if (nextListeners.length === targetListeners.length) return
    if (nextListeners.length) this.listeners.set(eventName, nextListeners)
    else this.listeners.delete(eventName)
  }

  emit(eventName: string, ...args: any[]) {
    // Snapshot at emit time: a listener added after the event was emitted
    // must not receive the stale event, and a listener removed before the
    // async dispatch runs must not be called.
    const snapshot = this.listeners.get(eventName)?.slice()
    if (!snapshot?.length) return
    setImmediate(() => {
      for (const listener of snapshot) {
        // Skip listeners that were unsubscribed while the event was queued.
        const currentListeners = this.listeners.get(eventName)
        if (!currentListeners?.includes(listener)) continue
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
