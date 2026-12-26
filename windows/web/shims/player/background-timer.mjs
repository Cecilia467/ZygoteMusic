// react-native-background-timer replacement for the web/UWP build.
//
// The Android module schedules JS callbacks from a foreground service so they
// keep running while the app is in the background. In a browser/WebView the
// only timers available are the page timers, so this maps the same API onto
// them while keeping the app-facing contract identical:
//   - numeric, non-zero timer ids (the app stores them as `number | null` and
//     checks `if (timer)`),
//   - setTimeout / clearTimeout / setInterval / clearInterval,
//   - runBackgroundTimer / stopBackgroundTimer / start / stop / backgroundClockMethod.
//
// Background throttling: browsers clamp timers in hidden pages/WebViews (often
// to >= 1s, and more aggressively after a while). Intervals here are
// drift-corrected and skip missed ticks instead of bursting; when the page
// becomes visible again all overdue timers are flushed immediately so the
// progress poller / load timeouts catch up at once. If the host OS suspends
// the WebView entirely, timers resume when it is activated (audio playback
// itself is handled by the media element, not by these timers).

function getGlobalObject() {
  if (typeof globalThis !== 'undefined') return globalThis
  if (typeof window !== 'undefined') return window
  if (typeof self !== 'undefined') return self
  if (typeof global !== 'undefined') return global
  return {}
}

export function createBackgroundTimer(env) {
  const g = env || getGlobalObject()
  const nativeSetTimeout = typeof g.setTimeout === 'function' ? g.setTimeout.bind(g) : setTimeout
  const nativeClearTimeout = typeof g.clearTimeout === 'function' ? g.clearTimeout.bind(g) : clearTimeout
  const dateNow = g.Date && typeof g.Date.now === 'function' ? g.Date.now : Date.now

  let nextId = 1
  let records = new Map()
  let visibilityBound = false
  let backgroundTimerId = null

  function now() {
    try {
      return dateNow()
    } catch (err) {
      return Date.now()
    }
  }

  function isHidden() {
    try {
      return !!(g.document && g.document.hidden)
    } catch (err) {
      return false
    }
  }

  function scheduleNative(record, delay) {
    record.dueAt = now() + delay
    record.handle = nativeSetTimeout(function () {
      fire(record.id)
    }, delay)
  }

  // Fires a timer and (for intervals) re-arms it before invoking the callback,
  // so a throwing callback cannot kill the interval. Missed interval ticks are
  // skipped rather than replayed in a burst.
  function fire(id) {
    const record = records.get(id)
    if (!record) return
    record.handle = null
    record.lastFired = now()
    if (record.interval) {
      const delay = Math.max(1, record.delay)
      let nextDue = record.dueAt + delay
      if (nextDue <= now()) nextDue = now() + delay
      record.dueAt = nextDue
      const wait = Math.max(0, nextDue - now())
      record.handle = nativeSetTimeout(function () {
        fire(id)
      }, wait)
    } else {
      records.delete(id)
    }
    try {
      record.callback()
    } catch (err) {
      // Surface the error like an uncaught timer exception without breaking
      // the scheduler or other timers.
      nativeSetTimeout(function () {
        throw err
      }, 0)
    }
  }

  // Called when the page becomes visible (or regains focus): fire everything
  // that was due while the host throttled/suspended timers.
  function flushOverdue() {
    if (isHidden()) return
    const current = now()
    const ids = Array.from(records.keys())
    for (let i = 0; i < ids.length; i++) {
      const record = records.get(ids[i])
      if (!record) continue
      if (record.dueAt > current) continue
      if (record.handle != null) {
        try {
          nativeClearTimeout(record.handle)
        } catch (err) {}
        record.handle = null
      }
      fire(record.id)
    }
  }

  function bindVisibility() {
    if (visibilityBound) return
    visibilityBound = true
    try {
      if (g.document && typeof g.document.addEventListener === 'function') {
        g.document.addEventListener('visibilitychange', function () {
          flushOverdue()
        })
      }
      if (typeof g.addEventListener === 'function') {
        g.addEventListener('focus', function () {
          flushOverdue()
        })
      }
    } catch (err) {}
  }

  function normalizeDelay(value) {
    const numeric = Number(value)
    if (!isFinite(numeric) || numeric < 0) return 0
    return numeric
  }

  function setTimeoutFn(callback, timeout) {
    if (typeof callback !== 'function') throw new TypeError('BackgroundTimer.setTimeout expects a function')
    bindVisibility()
    const id = nextId++
    const record = { id: id, callback: callback, delay: normalizeDelay(timeout), interval: false, handle: null, dueAt: 0, lastFired: 0 }
    records.set(id, record)
    scheduleNative(record, record.delay)
    return id
  }

  function clearTimer(id) {
    const record = records.get(id)
    if (!record) return
    records.delete(id)
    if (record.handle != null) {
      try {
        nativeClearTimeout(record.handle)
      } catch (err) {}
      record.handle = null
    }
  }

  function setIntervalFn(callback, timeout) {
    if (typeof callback !== 'function') throw new TypeError('BackgroundTimer.setInterval expects a function')
    bindVisibility()
    const id = nextId++
    const record = { id: id, callback: callback, delay: Math.max(1, normalizeDelay(timeout)), interval: true, handle: null, dueAt: 0, lastFired: 0 }
    records.set(id, record)
    scheduleNative(record, record.delay)
    return id
  }

  function clearIntervalFn(id) {
    clearTimer(id)
  }

  // Original native-module API. On web `start`/`stop` only control the
  // "background clock" emulation; they cannot keep a suspended WebView alive.
  function start(delay) {
    return undefined
  }

  function stop() {
    return undefined
  }

  function runBackgroundTimer(callback, delay) {
    if (typeof callback !== 'function') throw new TypeError('BackgroundTimer.runBackgroundTimer expects a function')
    stopBackgroundTimer()
    backgroundTimerId = setIntervalFn(callback, delay == null ? 0 : delay)
  }

  function stopBackgroundTimer() {
    if (backgroundTimerId != null) {
      clearTimer(backgroundTimerId)
      backgroundTimerId = null
    }
  }

  // Kept for API parity with the native package's class.
  function backgroundClockMethod(callback, delay) {
    const id = setTimeoutFn(function () {
      callback()
      backgroundClockMethod(callback, delay)
    }, delay)
    backgroundTimerId = id
    return id
  }

  return {
    start: start,
    stop: stop,
    runBackgroundTimer: runBackgroundTimer,
    stopBackgroundTimer: stopBackgroundTimer,
    backgroundClockMethod: backgroundClockMethod,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimer,
    setInterval: setIntervalFn,
    clearInterval: clearIntervalFn,
    // Extras (not part of the native module): useful for tests/hosts.
    flushOverdue: flushOverdue,
    pendingCount: function () {
      return records.size
    },
  }
}

const BackgroundTimer = createBackgroundTimer()

export { BackgroundTimer }
export default BackgroundTimer
