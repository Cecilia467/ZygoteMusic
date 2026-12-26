// Minimal event emitter with the same subscription shape as
// react-native's NativeEventEmitter: addEventListener returns { remove() }.
// Listener exceptions are logged instead of breaking the engine or other
// listeners (a native emitter would not let one JS callback abort playback).

export function createEmitter() {
  const listeners = new Map()

  function addListener(event, listener) {
    if (typeof listener !== 'function') throw new TypeError('TrackPlayer listener must be a function')
    let set = listeners.get(event)
    if (!set) {
      set = new Set()
      listeners.set(event, set)
    }
    set.add(listener)
    let removed = false
    return {
      remove: function () {
        if (removed) return
        removed = true
        set.delete(listener)
        if (set.size === 0) listeners.delete(event)
      },
    }
  }

  function removeAllListeners(event) {
    if (event === undefined) listeners.clear()
    else listeners.delete(event)
  }

  function emit(event, payload) {
    const set = listeners.get(event)
    if (!set || set.size === 0) return
    // Copy so listeners can add/remove subscriptions while an event is dispatched.
    const snapshot = Array.from(set)
    for (let i = 0; i < snapshot.length; i++) {
      try {
        snapshot[i](payload)
      } catch (err) {
        if (typeof console !== 'undefined' && console.error) console.error('[track-player] listener failed for "' + event + '"', err)
      }
    }
  }

  function listenerCount(event) {
    const set = listeners.get(event)
    return set ? set.size : 0
  }

  return { addListener: addListener, removeAllListeners: removeAllListeners, emit: emit, listenerCount: listenerCount }
}
