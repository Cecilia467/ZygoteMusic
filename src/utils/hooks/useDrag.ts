import { useCallback, useRef } from 'react'
import { type LayoutChangeEvent } from 'react-native'

export const useDrag = (onSetProgress: (progress: number) => void, onDragState: (drag: boolean) => void, setDragProgress: (progress: number) => void) => {
  const info = useRef({
    isDraging: false,
    dragStartX: 0,
    dragStartProgress: 0,
    dragProgress: 0,
    progressWidth: 0,
  })

  const onDragStart = useCallback((offsetX: number, locationX: number) => {
    // 尚未完成布局测量时宽度为 0，locationX/0 会产生 Infinity/NaN，直接忽略本次拖动
    if (!(info.current.progressWidth > 0)) {
      info.current.isDraging = false
      return
    }
    info.current.isDraging = true
    info.current.dragStartX = offsetX

    let val = locationX / info.current.progressWidth
    if (val < 0) val = 0
    if (val > 1) val = 1

    setDragProgress(info.current.dragStartProgress = info.current.dragProgress = val)
    onDragState(true)
  }, [onDragState, setDragProgress])
  const onDragEnd = useCallback(() => {
    if (info.current.isDraging) onSetProgress(info.current.dragProgress)
    info.current.isDraging = false
    onDragState(false)
  }, [onDragState, onSetProgress])
  const onDragCancel = useCallback(() => {
    // 手势被系统/父级终止：不 seek，只复位拖动状态，避免 isDraging 残留影响后续拖动
    info.current.isDraging = false
    info.current.dragProgress = info.current.dragStartProgress
    setDragProgress(info.current.dragProgress)
    onDragState(false)
  }, [onDragState, setDragProgress])
  const onDrag = useCallback((offsetX: number) => {
    if (!info.current.isDraging) return
    if (!(info.current.progressWidth > 0)) return

    let progress = info.current.dragStartProgress + (offsetX - info.current.dragStartX) / info.current.progressWidth
    if (!Number.isFinite(progress)) return
    if (progress > 1) progress = 1
    else if (progress < 0) progress = 0
    setDragProgress(info.current.dragProgress = progress)
  }, [setDragProgress])

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    info.current.progressWidth = e.nativeEvent.layout.width
  }, [])

  return {
    onLayout,
    onDragStart,
    onDragEnd,
    onDragCancel,
    onDrag,
  }
}
