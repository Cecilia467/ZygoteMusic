export interface PressPoint {
  x: number
  y: number
  t: number
}

// 记录最近一次触摸开始的屏幕坐标，用于让弹窗从触发位置展开
let lastPoint: PressPoint | null = null

export const setLastPressPoint = (x: number, y: number) => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  lastPoint = { x, y, t: Date.now() }
}

/**
 * 获取最近一次触摸点，超过 maxAge 毫秒则视为无效（例如由代码自动弹出的弹窗不应该从旧位置展开）
 */
export const getLastPressPoint = (maxAge = 600): PressPoint | null => {
  if (!lastPoint) return null
  if (Date.now() - lastPoint.t > maxAge) return null
  return lastPoint
}
