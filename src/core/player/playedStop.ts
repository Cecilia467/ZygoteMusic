type Listener = (isPlayedStop: boolean) => void

const listeners = new Set<Listener>()

/**
 * 统一更新“等待当前歌曲播完再退出”状态，并通知订阅者。
 * 直接在别处改 global.lx.isPlayedStop 会让定时退出弹窗/按钮停留在旧状态。
 */
export const setPlayedStop = (value: boolean) => {
  if (global.lx.isPlayedStop === value) return
  global.lx.isPlayedStop = value
  for (const listener of [...listeners]) {
    try {
      listener(value)
    } catch (err) {
      console.warn('playedStop listener failed', err)
    }
  }
}

export const subscribePlayedStop = (listener: Listener): () => void => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
