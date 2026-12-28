import { type NativeScrollEvent, type FlatList, type NativeSyntheticEvent } from 'react-native'

const easeInOutQuad = (t: number, b: number, c: number, d: number): number => {
  t /= d / 2
  if (t < 1) return (c / 2) * t * t + b
  t--
  return (-c / 2) * (t * (t - 2) - 1) + b
}

type Noop = () => void
const noop: Noop = () => {}

type ScrollElement<T> = {
  lx_scrollLockKey?: number
  lx_scrollNextParams?: [ScrollElement<FlatList<any>>, NativeSyntheticEvent<NativeScrollEvent>['nativeEvent'], number, number, Noop]
  lx_scrollFrame?: number
  lx_scrollDelayTimeout?: ReturnType<typeof setTimeout>
} & T

const handleScrollY = (element: ScrollElement<FlatList<any>>, info: NativeSyntheticEvent<NativeScrollEvent>['nativeEvent'], to: number, duration = 300, fn = noop): Noop => {
  if (element == null) {
    fn()
    return noop
  }

  const clean = () => {
    element.lx_scrollLockKey = undefined
    element.lx_scrollNextParams = undefined
    if (element.lx_scrollFrame != null) cancelAnimationFrame(element.lx_scrollFrame)
    element.lx_scrollFrame = undefined
  }
  if (element.lx_scrollLockKey) {
    element.lx_scrollNextParams = [element, info, to, duration, fn]
    element.lx_scrollLockKey = -1
    return clean
  }

  // 短歌词和视口变化时，动画的起点、终点都不能超出当前滚动范围。
  const maxScrollTop = Math.max(0, info.contentSize.height - info.layoutMeasurement.height)
  const clamp = (offset: number) => Math.max(0, Math.min(offset, maxScrollTop))
  const start = clamp(info.contentOffset.y)
  const target = clamp(to)
  const change = target - start
  if (!change) {
    fn()
    return noop
  }

  let startTime: number | null = null
  let lastOffset = start
  const key = Math.random()

  const finish = () => {
    if (element.lx_scrollNextParams) {
      const [_element, nextInfo, nextTo, nextDuration, nextFn] = element.lx_scrollNextParams
      clean()
      handleScrollY(_element, {
        ...nextInfo,
        contentOffset: { ...nextInfo.contentOffset, y: lastOffset },
      }, nextTo, nextDuration, nextFn)
    } else {
      clean()
      fn()
    }
  }

  // 以真实经过时间而不是定时器触发次数计算进度：即使某一帧被 JS 占用而延迟，
  // 下一帧也能追上进度并按计划时长结束，不会把 600ms 的滚动拖成更长、更不均匀的动画。
  const animateScroll = () => {
    element.lx_scrollFrame = undefined
    const now = Date.now()
    startTime ??= now
    const elapsed = now - startTime
    const progress = duration > 0 ? Math.min(1, elapsed / duration) : 1
    const offset = progress >= 1
      ? target
      : clamp(Math.round(easeInOutQuad(progress * duration, start, change, duration)))
    if (offset != lastOffset || progress >= 1) {
      lastOffset = offset
      try {
        element.scrollToOffset({ offset, animated: false })
      } catch (err) {
        // A detached FlatList / invalid ref can throw here. Without cleanup
        // the lock stayed set forever and every later scroll queued behind a
        // dead animation. Release the lock and finish the caller's callback.
        console.warn('scrollToOffset failed', err)
        clean()
        fn()
        return
      }
    }
    if (progress < 1) {
      element.lx_scrollFrame = requestAnimationFrame(animateScroll)
      return
    }
    finish()
  }

  element.lx_scrollLockKey = key
  animateScroll()

  return clean
}

/**
 * 设置滚动条位置
 * @param element 要设置滚动的容器
 * @param info 当前滚动信息
 * @param to 滚动的目标位置
 * @param duration 滚动完成时间 ms
 * @param fn 滚动完成后的回调
 * @param delay 延迟执行时间
 */
export const scrollTo = (element: ScrollElement<FlatList<any>>, info: NativeSyntheticEvent<NativeScrollEvent>['nativeEvent'], to: number, duration = 300, fn = () => {}, delay = 0): () => void => {
  let cancelFn: Noop = noop
  if (element.lx_scrollDelayTimeout != null) {
    clearTimeout(element.lx_scrollDelayTimeout)
    element.lx_scrollDelayTimeout = undefined
  }
  if (delay) {
    let scrollCancelFn: Noop = noop
    const timer = setTimeout(() => {
      // Only clear the field if it still belongs to this delayed scroll.
      if (element.lx_scrollDelayTimeout === timer) element.lx_scrollDelayTimeout = undefined
      scrollCancelFn = handleScrollY(element, info, to, duration, fn)
    }, delay)
    element.lx_scrollDelayTimeout = timer
    cancelFn = () => {
      if (element.lx_scrollDelayTimeout === timer) {
        clearTimeout(timer)
        element.lx_scrollDelayTimeout = undefined
      } else if (element.lx_scrollDelayTimeout == null) {
        scrollCancelFn()
      }
    }
  } else {
    cancelFn = handleScrollY(element, info, to, duration, fn) ?? noop
  }
  return cancelFn
}
