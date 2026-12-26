/**
 * `react-native-pager-view` alias target for the web port.
 *
 * Used by src/screens/PlayDetail/Vertical/index.tsx:
 *   <PagerView ref={pager} style={{flex:1}} initialPage={0} orientation="horizontal"
 *              overScrollMode="never" overdrag={false}
 *              onPageScrollStateChanged={...} onPageSelected={...}>
 *     <View key="cover">...</View>
 *     <View key="lyrics">...</View>
 *   </PagerView>
 * and driven imperatively via pager.current.setPage(index) /
 * setPageWithoutAnimation(index) from the Cover / Lyrics tab buttons.
 *
 * Implementation: a horizontal track translated with translate3d. Dragging is
 * handled with Pointer Events (mouse / pen / touch on EdgeHTML 15 and desktop
 * browsers), with edge resistance, a velocity/distance threshold, settling
 * animation and onPageScroll / onPageSelected / onPageScrollStateChanged
 * events shaped like the native pager's nativeEvent payloads.
 */

import * as React from 'react'
import { rnStyleToCss } from './style'

export interface PagerViewOnPageSelectedEvent {
  nativeEvent: { position: number }
}
export interface PageScrollStateChangedNativeEvent {
  nativeEvent: { pageScrollState: 'idle' | 'dragging' | 'settling' }
}
export interface PagerViewOnPageScrollEvent {
  nativeEvent: { position: number, offset: number }
}

export type PageScrollState = 'idle' | 'dragging' | 'settling'

export interface PagerViewProps {
  style?: any
  initialPage?: number
  orientation?: 'horizontal' | 'vertical'
  overdrag?: boolean
  overScrollMode?: 'never' | 'always' | 'auto'
  scrollEnabled?: boolean
  keyboardDismissMode?: string
  layoutDirection?: 'ltr' | 'rtl'
  offscreenPageLimit?: number
  onPageSelected?: (event: PagerViewOnPageSelectedEvent) => void
  onPageScroll?: (event: PagerViewOnPageScrollEvent) => void
  onPageScrollStateChanged?: (event: PageScrollStateChangedNativeEvent) => void
  children?: React.ReactNode
  testID?: string
  accessibilityLabel?: string
  [key: string]: any
}

export interface PagerViewHandle {
  setPage: (index: number) => void
  setPageWithoutAnimation: (index: number) => void
  setScrollEnabled: (enabled: boolean) => void
}

const SETTLE_DURATION_MS = 260
const SETTLE_EASING = 'cubic-bezier(0.22, 0.61, 0.36, 1)'
const DRAG_THRESHOLD_PX = 6

interface DragState {
  active: boolean
  pointerId: number
  startX: number
  startY: number
  startTime: number
  axis: 'none' | 'x' | 'y'
  dx: number
  width: number
}

interface LatestCallbacks {
  onPageSelected?: (event: PagerViewOnPageSelectedEvent) => void
  onPageScroll?: (event: PagerViewOnPageScrollEvent) => void
  onPageScrollStateChanged?: (event: PageScrollStateChangedNativeEvent) => void
  scrollEnabled: boolean
  overdrag: boolean
}

export const PagerView = React.forwardRef<PagerViewHandle, PagerViewProps>(function PagerView(props, ref) {
  const {
    style,
    initialPage = 0,
    orientation = 'horizontal',
    overdrag = true,
    scrollEnabled = true,
    children,
    onPageSelected,
    onPageScroll,
    onPageScrollStateChanged,
    testID,
    accessibilityLabel,
    overScrollMode: _overScrollMode,
    keyboardDismissMode: _keyboardDismissMode,
    layoutDirection: _layoutDirection,
    offscreenPageLimit: _offscreenPageLimit,
    ...rest
  } = props

  const pages = React.Children.toArray(children)
  const count = pages.length

  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const trackRef = React.useRef<HTMLDivElement | null>(null)
  const widthRef = React.useRef(0)
  const countRef = React.useRef(count)
  countRef.current = count

  const initial = count > 0 ? Math.max(0, Math.min(count - 1, Math.floor(Number(initialPage) || 0))) : 0
  const indexRef = React.useRef(initial)
  const [index, setIndex] = React.useState(initial)
  const [width, setWidth] = React.useState(0)
  const [transitioning, setTransitioning] = React.useState(false)
  const transitioningRef = React.useRef(false)
  const settleTimerRef = React.useRef<any>(0)

  const latestRef = React.useRef<LatestCallbacks>({
    onPageSelected, onPageScroll, onPageScrollStateChanged, scrollEnabled, overdrag,
  })
  latestRef.current = { onPageSelected, onPageScroll, onPageScrollStateChanged, scrollEnabled, overdrag }

  const dragRef = React.useRef<DragState>({
    active: false, pointerId: -1, startX: 0, startY: 0, startTime: 0, axis: 'none', dx: 0, width: 0,
  })

  const emitSelected = React.useCallback((position: number) => {
    latestRef.current.onPageSelected?.({ nativeEvent: { position } })
  }, [])
  const emitState = React.useCallback((pageScrollState: PageScrollState) => {
    latestRef.current.onPageScrollStateChanged?.({ nativeEvent: { pageScrollState } })
  }, [])
  const emitScroll = React.useCallback((position: number, offset: number) => {
    latestRef.current.onPageScroll?.({ nativeEvent: { position, offset } })
  }, [])

  const applyTransform = React.useCallback((px: number, animate: boolean) => {
    const el = trackRef.current
    if (!el) return
    const transform = `translate3d(${px}px, 0px, 0px)`
    el.style.transition = animate ? `transform ${SETTLE_DURATION_MS}ms ${SETTLE_EASING}` : 'none'
    el.style.webkitTransition = el.style.transition
    el.style.transform = transform
    el.style.webkitTransform = transform
  }, [])

  const clearSettleTimer = React.useCallback(() => {
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current)
      settleTimerRef.current = 0
    }
  }, [])

  // Measure the available width (ResizeObserver is missing on EdgeHTML 15, so
  // use window resize + rAF + a small timeout after mount).
  React.useEffect(() => {
    const measure = () => {
      const el = rootRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const next = Math.round(rect.width)
      if (next > 0 && next !== widthRef.current) {
        widthRef.current = next
        setWidth(next)
      }
    }
    measure()
    const raf = requestAnimationFrame(measure)
    const timer = setTimeout(measure, 120)
    window.addEventListener('resize', measure)
    window.addEventListener('orientationchange', measure)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      window.removeEventListener('resize', measure)
      window.removeEventListener('orientationchange', measure)
    }
  }, [])

  // Keep the DOM transform in sync when the measured width or page count changes.
  React.useEffect(() => {
    const clamped = count > 0 ? Math.max(0, Math.min(count - 1, indexRef.current)) : 0
    if (clamped !== indexRef.current) {
      indexRef.current = clamped
      setIndex(clamped)
    }
    applyTransform(-indexRef.current * width, transitioningRef.current)
  }, [width, count, applyTransform])

  React.useEffect(() => {
    return () => {
      clearSettleTimer()
      window.removeEventListener('pointermove', onWindowPointerMove)
      window.removeEventListener('pointerup', onWindowPointerUp)
      window.removeEventListener('pointercancel', onWindowPointerCancel)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const finishSettle = React.useCallback((target: number) => {
    clearSettleTimer()
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = 0
      transitioningRef.current = false
      setTransitioning(false)
      applyTransform(-indexRef.current * widthRef.current, false)
      emitState('idle')
    }, SETTLE_DURATION_MS + 20)
  }, [applyTransform, clearSettleTimer, emitState])

  /** Programmatic or drag-settled page change. */
  const goToPage = React.useCallback((rawTarget: number, animate: boolean, fromDrag = false) => {
    const total = countRef.current
    if (total <= 0) return
    const target = Math.max(0, Math.min(total - 1, Math.round(rawTarget)))
    const previous = indexRef.current
    clearSettleTimer()
    if (!animate || widthRef.current <= 0) {
      transitioningRef.current = false
      setTransitioning(false)
      indexRef.current = target
      setIndex(target)
      applyTransform(-target * widthRef.current, false)
      if (target !== previous) emitSelected(target)
      if (fromDrag) emitState('idle')
      return
    }
    transitioningRef.current = true
    setTransitioning(true)
    indexRef.current = target
    setIndex(target)
    // Let the DOM transition carry the track to its final resting position,
    // whether the change came from a finger drag or an imperative setPage().
    applyTransform(-target * widthRef.current, true)
    emitState('settling')
    if (target !== previous) emitSelected(target)
    finishSettle(target)
  }, [applyTransform, clearSettleTimer, emitSelected, emitState, finishSettle])

  React.useImperativeHandle(ref, () => ({
    setPage(next: number) {
      goToPage(next, true, false)
    },
    setPageWithoutAnimation(next: number) {
      goToPage(next, false, false)
    },
    setScrollEnabled(enabled: boolean) {
      latestRef.current.scrollEnabled = enabled
    },
  }), [goToPage])

  // ---------------------------------------------------------------------------
  // Pointer drag
  // ---------------------------------------------------------------------------

  const onWindowPointerMove = React.useCallback((event: PointerEvent) => {
    const drag = dragRef.current
    if (!drag.active || event.pointerId !== drag.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (drag.axis === 'none') {
      if (Math.abs(dx) < DRAG_THRESHOLD_PX && Math.abs(dy) < DRAG_THRESHOLD_PX) return
      if (Math.abs(dx) > Math.abs(dy)) {
        drag.axis = 'x'
        clearSettleTimer()
        transitioningRef.current = false
        setTransitioning(false)
        emitState('dragging')
      } else {
        drag.axis = 'y'
        return
      }
    }
    if (drag.axis !== 'x') return
    if (event.cancelable) event.preventDefault()
    let offset = dx
    const current = indexRef.current
    const total = countRef.current
    const atStart = current <= 0 && offset > 0
    const atEnd = current >= total - 1 && offset < 0
    if ((atStart || atEnd) && !latestRef.current.overdrag) offset = offset * 0.28
    drag.dx = offset
    applyTransform(-current * drag.width + offset, false)
    const w = drag.width || 1
    let position = current
    let pageOffset = -offset / w
    if (offset > 0) {
      if (current > 0) {
        position = current - 1
        pageOffset = 1 - offset / w
      } else {
        position = 0
        pageOffset = 0
      }
    }
    pageOffset = Math.max(0, Math.min(1, pageOffset))
    emitScroll(position, pageOffset)
  }, [applyTransform, clearSettleTimer, emitScroll, emitState])

  // `finishPointer` removes the window listeners, so the pointerup/pointercancel
  // handlers are stable wrappers that call through a ref. This avoids a
  // temporal-dead-zone cycle between the callbacks during render.
  const finishPointerRef = React.useRef<(event: PointerEvent, cancelled: boolean) => void>(() => {})
  const onWindowPointerUp = React.useCallback((event: PointerEvent) => { finishPointerRef.current(event, false) }, [])
  const onWindowPointerCancel = React.useCallback((event: PointerEvent) => { finishPointerRef.current(event, true) }, [])

  const finishPointer = React.useCallback((event: PointerEvent, cancelled: boolean) => {
    const drag = dragRef.current
    if (!drag.active || event.pointerId !== drag.pointerId) return
    drag.active = false
    drag.pointerId = -1
    window.removeEventListener('pointermove', onWindowPointerMove)
    window.removeEventListener('pointerup', onWindowPointerUp)
    window.removeEventListener('pointercancel', onWindowPointerCancel)
    if (drag.axis !== 'x') return
    const current = indexRef.current
    const total = countRef.current
    const w = drag.width || 1
    const elapsed = Math.max(1, Date.now() - drag.startTime)
    const velocity = drag.dx / elapsed // px per ms
    let target = current
    if (!cancelled) {
      const distanceThreshold = Math.min(w * 0.22, 90)
      const fastSwipe = Math.abs(velocity) > 0.35 && Math.abs(drag.dx) > 24
      if (drag.dx < 0 && (Math.abs(drag.dx) > distanceThreshold || fastSwipe)) target = current + 1
      else if (drag.dx > 0 && (Math.abs(drag.dx) > distanceThreshold || fastSwipe)) target = current - 1
    }
    target = Math.max(0, Math.min(total - 1, target))
    drag.dx = 0
    goToPage(target, true, true)
  }, [goToPage, onWindowPointerMove, onWindowPointerUp, onWindowPointerCancel])
  finishPointerRef.current = finishPointer

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const latest = latestRef.current
    if (!latest.scrollEnabled) return
    if (typeof event.button === 'number' && event.button !== 0) return
    // Only one pointer drives the pager.
    if (dragRef.current.active) return
    const el = rootRef.current
    const rect = el ? el.getBoundingClientRect() : null
    const w = widthRef.current || (rect ? Math.round(rect.width) : 0)
    if (w <= 0) return
    const drag = dragRef.current
    drag.active = true
    drag.pointerId = event.pointerId
    drag.startX = event.clientX
    drag.startY = event.clientY
    drag.startTime = Date.now()
    drag.axis = 'none'
    drag.dx = 0
    drag.width = w
    window.addEventListener('pointermove', onWindowPointerMove)
    window.addEventListener('pointerup', onWindowPointerUp)
    window.addEventListener('pointercancel', onWindowPointerCancel)
  }

  const handleDragStart = (event: React.DragEvent) => {
    event.preventDefault()
  }

  const userStyle = rnStyleToCss(style)
  const rootStyle: React.CSSProperties = {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    touchAction: 'pan-y',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    ...userStyle,
  }

  const trackTransform = `translate3d(${-index * width}px, 0px, 0px)`
  const trackStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'row',
    flexGrow: 0,
    flexShrink: 0,
    width: width > 0 ? `${width * Math.max(1, count)}px` : '100%',
    height: '100%',
    transform: trackTransform,
    WebkitTransform: trackTransform,
    transition: transitioning && width > 0 ? `transform ${SETTLE_DURATION_MS}ms ${SETTLE_EASING}` : 'none',
    WebkitTransition: transitioning && width > 0 ? `transform ${SETTLE_DURATION_MS}ms ${SETTLE_EASING}` : 'none',
    willChange: 'transform',
  }

  const pageWidth = width > 0 ? `${width}px` : '100%'

  return (
    <div
      {...rest}
      ref={rootRef}
      data-zygote-pager="true"
      data-zygote-pager-index={index}
      data-zygote-pager-count={count}
      data-testid={testID}
      aria-label={accessibilityLabel}
      onPointerDown={handlePointerDown}
      onDragStart={handleDragStart}
      style={rootStyle}
    >
      <div ref={trackRef} data-zygote-pager-track="true" style={trackStyle}>
        {pages.map((page, pageIndex) => {
          const child = React.isValidElement(page)
            ? React.cloneElement(page as React.ReactElement<any>, {
              // PagerView pages fill the viewport on native; make the direct
              // child View stretch so nested `flex: 1` layouts resolve.
              style: [{ flexGrow: 1, flexShrink: 1, flexBasis: '0%', minHeight: 0, minWidth: 0 }, (page as any).props?.style],
            })
            : page
          return (
            <div
              key={(page as any)?.key ?? pageIndex}
              data-zygote-pager-page={pageIndex}
              aria-hidden={pageIndex !== index ? true : undefined}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flexGrow: 0,
                flexShrink: 0,
                width: pageWidth,
                height: '100%',
                overflow: 'hidden',
              }}
            >
              {child}
            </div>
          )
        })}
      </div>
    </div>
  )
})

PagerView.displayName = 'PagerView'

export default PagerView
