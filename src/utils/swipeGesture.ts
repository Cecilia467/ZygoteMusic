export type SwipeDirection = 'right' | 'down'

export const SWIPE_START_DISTANCE = 12
export const SWIPE_TRIGGER_DISTANCE = 72
export const SWIPE_TRIGGER_VELOCITY = 0.5
const DIRECTION_DOMINANCE = 1.2

/** 跟手位移只取主方向的正向距离，避免向上/向左拖动时把页面拉出边界。 */
export const getSwipeFollowOffset = (
  direction: SwipeDirection,
  dx: number,
  dy: number,
  limit: number = Number.POSITIVE_INFINITY,
) => {
  const offset = direction === 'right' ? dx : dy
  if (!(offset > 0)) return 0
  return Math.min(offset, Math.max(0, limit))
}

export const isSwipeStart = (direction: SwipeDirection, dx: number, dy: number) => {
  if (direction === 'right') {
    return dx > SWIPE_START_DISTANCE && Math.abs(dx) > Math.abs(dy) * DIRECTION_DOMINANCE
  }
  return dy > SWIPE_START_DISTANCE && Math.abs(dy) > Math.abs(dx) * DIRECTION_DOMINANCE
}

export const isSwipeTriggered = (
  direction: SwipeDirection,
  dx: number,
  dy: number,
  vx: number,
  vy: number,
) => {
  if (!isSwipeStart(direction, dx, dy)) return false
  if (direction === 'right') {
    return dx >= SWIPE_TRIGGER_DISTANCE || vx >= SWIPE_TRIGGER_VELOCITY
  }
  return dy >= SWIPE_TRIGGER_DISTANCE || vy >= SWIPE_TRIGGER_VELOCITY
}
