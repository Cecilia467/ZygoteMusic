// 记录当前可见、可作为确认弹窗宿主的 Modal 层级。
// RN Modal 是独立窗口，多个窗口的层叠顺序不可靠，
// 因此确认弹窗直接渲染在最顶层 Modal 自己的窗口内，确保不会被该弹窗遮挡。
const layers: string[] = []
const listeners = new Set<() => void>()
let layerSeed = 0

const emit = () => {
  for (const listener of listeners) listener()
}

export const addModalLayer = () => {
  const id = `modal_layer_${++layerSeed}`
  layers.push(id)
  emit()
  return id
}

export const removeModalLayer = (id: string) => {
  const index = layers.indexOf(id)
  if (index < 0) return
  layers.splice(index, 1)
  emit()
}

export const getTopModalLayer = () => {
  return layers.length ? layers[layers.length - 1] : null
}

export const isModalLayerActive = (id?: string | null) => {
  return id != null && layers.includes(id)
}

export const subscribeModalLayer = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
