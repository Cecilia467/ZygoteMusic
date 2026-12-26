import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { type FlatListProps } from 'react-native'

type OnViewableItemsChanged = NonNullable<FlatListProps<unknown>['onViewableItemsChanged']>

const SCROLL_SETTLE_DELAY = 140

function createVisibility() {
  let visibleKeys = new Set<string>()
  let scrolling = false
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Map<string, Set<() => void>>()
  const notify = (key: string) => { listeners.get(key)?.forEach(callback => { callback() }) }
  const clearSettleTimer = () => {
    clearTimeout(settleTimer)
    settleTimer = undefined
  }

  const onViewableItemsChanged: OnViewableItemsChanged = ({ viewableItems }) => {
    const previous = visibleKeys
    visibleKeys = new Set(viewableItems.map(({ key }) => key))
    if (scrolling) return
    for (const key of previous) {
      if (!visibleKeys.has(key)) notify(key)
    }
    for (const key of visibleKeys) {
      if (!previous.has(key)) notify(key)
    }
  }

  const startScrolling = () => {
    clearSettleTimer()
    if (scrolling) return
    scrolling = true
    for (const key of visibleKeys) notify(key)
  }

  const settleScrolling = () => {
    clearSettleTimer()
    if (!scrolling) return
    settleTimer = setTimeout(() => {
      settleTimer = undefined
      scrolling = false
      for (const key of visibleKeys) notify(key)
    }, SCROLL_SETTLE_DELAY)
  }

  // Wheel / programmatic / touch scrolling all fire onScroll; treat any scroll
  // activity as "scrolling" and wait for a quiet period before letting newly
  // visible rows start fetching artwork. Without this, rows entering the
  // viewport during a drag queued getPicUrl/image requests and caused long
  // frames on EdgeHTML (mouse-wheel scrolling never fires onScrollBeginDrag).
  const handleScroll = () => {
    startScrolling()
    settleScrolling()
  }

  const scrollHandlers = {
    onScroll: handleScroll,
    onScrollBeginDrag: startScrolling,
    onScrollEndDrag: settleScrolling,
    onMomentumScrollBegin: startScrolling,
    onMomentumScrollEnd: settleScrolling,
  }

  return {
    viewabilityConfig: { itemVisiblePercentThreshold: 10, minimumViewTime: 100 },
    onViewableItemsChanged,
    scrollHandlers,
    clearSettleTimer,
    getSnapshot: (key: string) => !scrolling && visibleKeys.has(key),
    subscribe(key: string, callback: () => void) {
      let callbacks = listeners.get(key)
      if (!callbacks) listeners.set(key, callbacks = new Set())
      callbacks.add(callback)
      return () => {
        callbacks.delete(callback)
        if (!callbacks.size) listeners.delete(key)
      }
    },
  }
}

const ArtworkVisibility = createContext<ReturnType<typeof createVisibility> | null>(null)
const unsubscribe = () => {}

export function useArtworkVisibility() {
  const [visibility] = useState(createVisibility)
  useEffect(() => visibility.clearSettleTimer, [visibility])
  return visibility
}

export function useCanLoadArtwork(key: string, loaded: boolean) {
  const visibility = useContext(ArtworkVisibility)
  const subscribe = useCallback((callback: () => void) => !loaded && visibility ? visibility.subscribe(key, callback) : unsubscribe, [loaded, visibility, key])
  const getSnapshot = useCallback(() => loaded || (visibility?.getSnapshot(key) ?? true), [loaded, visibility, key])
  return useSyncExternalStore(subscribe, getSnapshot)
}

export default ArtworkVisibility
