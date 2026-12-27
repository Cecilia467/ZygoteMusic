// UWP desktop native always-on-top lyric bridge (U-3).
//
// On desktop Windows the UWP shell creates a real topmost layered Win32 window for the desktop
// lyric (Bridge/LyricWindow.cs). This module installs `globalThis.__ZYGOTE_DESKTOP_LYRIC__` backed
// by bridge RPCs (`lyric.*`) so the app's existing desktopLyric module (src/core/desktopLyric.ts)
// drives that window exactly like the Android LyricModule:
//
//   showDesktopLyricView(options) -> lyric.show {isShowToggleAnima, isSingleLine, isLock,
//       unplayColor, playedColor, shadowColor, opacity, textSize, width, maxLineNum,
//       positionX, positionY, textPositionX, textPositionY, emptyText, sendText}
//   hideDesktopLyricView() -> lyric.hide
//   play(ms)/pause()/seek(ms)/setPlaybackRate(rate) -> lyric.play/pause/seek/setPlaybackRate
//   setLyric(lrc, tlrc, rlrc) -> lyric.setLyric
//   toggleTranslation/Roma/Lock, setColor, setAlpha, setTextSize, setShowToggleAnima,
//   setSingleLine, setPosition, setMaxLineNum, setWidth, setLyricTextPosition,
//   setSendLyricTextEvent -> matching lyric.* RPCs
//   bridge events: lyric.position {x,y} -> 'set-position'; lyric.line {text,extendedLyrics}
//   -> 'lyric-line-play' (forwarded to addListener handlers registered by lyric-desktop.mjs).
//
// When the shell rejects `lyric.show` (Win32 window creation not permitted on this device/build,
// or Windows 10 Mobile where the native bridge is not installed at all) the module returns null
// or the show call transparently falls back to the in-app overlay (desktop-lyric-overlay.mjs).
//
// No DOM work happens here; the overlay is only loaded on fallback.

function getGlobal() {
  if (typeof globalThis !== 'undefined') return globalThis
  if (typeof window !== 'undefined') return window
  if (typeof self !== 'undefined') return self
  return null
}

function num(value, fallback) {
  var n = Number(value)
  return isFinite(n) ? n : fallback
}

export function installNativeDesktopLyric(globalObject, fallbackInstaller) {
  var g = globalObject || getGlobal()
  if (!g) return null
  try {
    if (g.__ZYGOTE_DESKTOP_LYRIC__) return g.__ZYGOTE_DESKTOP_LYRIC__
  } catch (err) {}
  var host = null
  try {
    host = g.__ZYGOTE_UWP__
  } catch (err) {
    host = null
  }
  if (!host || host.platform !== 'uwp') return null
  if (host.isMobile || host.isDesktop === false) return null
  var bridge = null
  try {
    bridge = g.__ZYGOTE_BRIDGE__
  } catch (err) {
    bridge = null
  }
  if (!bridge || typeof bridge.request !== 'function' || bridge.available === false) return null

  var listeners = { 'set-position': [], 'lyric-line-play': [] }
  var nativeAvailable = true
  var fallback = null
  var shown = false
  var sendText = false
  var state = {
    showCount: 0,
    hideCount: 0,
    rpcCount: 0,
    rpcErrors: 0,
    lastError: '',
    lastEvent: '',
    fallbackUsed: false,
  }

  function emit(eventName, payload) {
    var list = listeners[eventName]
    if (!list || !list.length) return
    var snapshot = list.slice()
    for (var i = 0; i < snapshot.length; i++) {
      try {
        snapshot[i](payload)
      } catch (err) {
        if (typeof console !== 'undefined' && console.error) console.error('[native-lyric] listener failed for "' + eventName + '"', err)
      }
    }
  }

  try {
    bridge.on('lyric.position', function (payload) {
      var x = num(payload && payload.x, 0)
      var y = num(payload && payload.y, 0)
      state.lastEvent = 'position'
      emit('set-position', { x: x, y: y })
    })
    bridge.on('lyric.line', function (payload) {
      state.lastEvent = 'line'
      emit('lyric-line-play', {
        text: payload && typeof payload.text === 'string' ? payload.text : '',
        extendedLyrics: payload && Array.isArray(payload.extendedLyrics) ? payload.extendedLyrics : [],
      })
    })
  } catch (err) {}

  function rpc(method, params) {
    state.rpcCount++
    return Promise.resolve(bridge.request(method, params || {}, { timeoutMs: 8000 })).then(function (result) {
      return result
    }, function (err) {
      state.rpcErrors++
      state.lastError = String((err && (err.message || err.code)) || err)
      throw err
    })
  }

  // Fire-and-forget for setters: the app calls most of them without catching, and a transient
  // failure must never break playback or the in-app lyric view.
  function fire(method, params) {
    if (!nativeAvailable) return Promise.resolve()
    try {
      return rpc(method, params).then(function () {
        return undefined
      }, function () {
        return undefined
      })
    } catch (err) {
      return Promise.resolve()
    }
  }

  function useFallback(options) {
    nativeAvailable = false
    state.fallbackUsed = true
    try {
      if (g.__ZYGOTE_DESKTOP_LYRIC__ === api) delete g.__ZYGOTE_DESKTOP_LYRIC__
    } catch (err) {
      try {
        g.__ZYGOTE_DESKTOP_LYRIC__ = undefined
      } catch (err2) {}
    }
    if (typeof fallbackInstaller === 'function') {
      try {
        fallback = fallbackInstaller(g)
      } catch (err) {
        fallback = null
      }
    }
    if (!fallback) {
      throw new Error('desktop_lyric_unavailable: native window failed and no in-app fallback is available')
    }
    try {
      if (!g.__ZYGOTE_DESKTOP_LYRIC__) g.__ZYGOTE_DESKTOP_LYRIC__ = fallback
    } catch (err) {}
    // Re-attach listeners the app registered on the native bridge (onLyricLinePlay /
    // onPositionChange are wired once at startup) so the in-app overlay keeps driving
    // Bluetooth-lyric titles and position persistence after a fallback.
    if (fallback && typeof fallback.addListener === 'function') {
      for (var eventName in listeners) {
        var registered = listeners[eventName]
        if (!registered || !registered.length) continue
        for (var li = 0; li < registered.length; li++) {
          try {
            fallback.addListener(eventName, registered[li])
          } catch (err) {}
        }
      }
    }
    // Replay state the app already pushed so the overlay matches the native attempt.
    if (sendText && typeof fallback.setSendLyricTextEvent === 'function') {
      try {
        fallback.setSendLyricTextEvent(true)
      } catch (err) {}
    }
    return Promise.resolve(fallback.showDesktopLyricView(options)).then(function () {
      shown = true
      return undefined
    })
  }

  var api = {
    // --- enable / disable ------------------------------------------------------------------
    showDesktopLyricView: function (options) {
      state.showCount++
      if (!nativeAvailable) {
        if (!fallback) return Promise.reject(new Error('desktop_lyric_unavailable: no fallback'))
        return Promise.resolve(fallback.showDesktopLyricView(options)).then(function () {
          shown = true
          return undefined
        })
      }
      var params = {}
      var opts = options && typeof options === 'object' ? options : {}
      var keys = [
        'isShowToggleAnima', 'isSingleLine', 'isLock', 'unplayColor', 'playedColor', 'shadowColor',
        'opacity', 'textSize', 'width', 'maxLineNum', 'positionX', 'positionY', 'textPositionX',
        'textPositionY',
      ]
      for (var i = 0; i < keys.length; i++) {
        if (opts[keys[i]] !== undefined && opts[keys[i]] !== null) params[keys[i]] = opts[keys[i]]
      }
      // Localised empty-state text for the native window.
      var emptyText = ''
      try {
        if (g.i18n && typeof g.i18n.t === 'function') emptyText = String(g.i18n.t('lyric_empty') || '')
      } catch (err) {
        emptyText = ''
      }
      if (emptyText) params.emptyText = emptyText
      params.sendText = sendText
      return rpc('lyric.show', params).then(function () {
        shown = true
        return undefined
      }, function () {
        return useFallback(options)
      })
    },
    hideDesktopLyricView: function () {
      state.hideCount++
      shown = false
      if (!nativeAvailable) {
        if (fallback) return Promise.resolve(fallback.hideDesktopLyricView())
        return Promise.resolve()
      }
      return fire('lyric.hide', {})
    },
    showDesktopLyric: function (options) {
      return api.showDesktopLyricView(options)
    },
    hideDesktopLyric: function () {
      return api.hideDesktopLyricView()
    },
    setSendLyricTextEvent: function (isSend) {
      sendText = !!isSend
      if (!nativeAvailable) {
        if (fallback) return Promise.resolve(fallback.setSendLyricTextEvent(sendText))
        return Promise.resolve()
      }
      return fire('lyric.setSendLyricTextEvent', { isSend: sendText })
    },

    // --- playback clock --------------------------------------------------------------------
    play: function (timeMs) {
      return fire('lyric.play', { timeMs: num(timeMs, 0) })
    },
    pause: function () {
      return fire('lyric.pause', {})
    },
    seek: function (timeMs) {
      return fire('lyric.seek', { timeMs: num(timeMs, 0) })
    },
    setPlaybackRate: function (rate) {
      return fire('lyric.setPlaybackRate', { rate: num(rate, 1) })
    },

    // --- lyrics / style --------------------------------------------------------------------
    setLyric: function (lyric, translation, romalrc) {
      return fire('lyric.setLyric', {
        lyric: lyric == null ? '' : String(lyric),
        translation: translation == null ? '' : String(translation),
        romalrc: romalrc == null ? '' : String(romalrc),
      })
    },
    toggleTranslation: function (show) {
      return fire('lyric.toggleTranslation', { show: !!show })
    },
    toggleRoma: function (show) {
      return fire('lyric.toggleRoma', { show: !!show })
    },
    toggleLock: function (lock) {
      return fire('lyric.toggleLock', { lock: !!lock })
    },
    setColor: function (unplayColor, playedColor, shadowColor) {
      return fire('lyric.setColor', {
        unplayColor: unplayColor == null ? '' : String(unplayColor),
        playedColor: playedColor == null ? '' : String(playedColor),
        shadowColor: shadowColor == null ? '' : String(shadowColor),
      })
    },
    setAlpha: function (alpha) {
      return fire('lyric.setAlpha', { alpha: num(alpha, 1) })
    },
    setTextSize: function (size) {
      return fire('lyric.setTextSize', { size: num(size, 18) })
    },
    setShowToggleAnima: function (show) {
      return fire('lyric.setShowToggleAnima', { show: !!show })
    },
    setSingleLine: function (single) {
      return fire('lyric.setSingleLine', { single: !!single })
    },
    setPosition: function (x, y) {
      return fire('lyric.setPosition', { x: num(x, 0), y: num(y, 0) })
    },
    setMaxLineNum: function (numValue) {
      return fire('lyric.setMaxLineNum', { num: num(numValue, 5) })
    },
    setWidth: function (width) {
      return fire('lyric.setWidth', { width: num(width, 100) })
    },
    setLyricTextPosition: function (x, y) {
      return fire('lyric.setLyricTextPosition', {
        x: x == null ? null : String(x),
        y: y == null ? null : String(y),
      })
    },

    // --- permission / events ---------------------------------------------------------------
    checkOverlayPermission: function () {
      return Promise.resolve(true)
    },
    openOverlayPermissionActivity: function () {
      return Promise.resolve()
    },
    addListener: function (eventName, handler) {
      if (typeof handler !== 'function') return function () {}
      if (!listeners[eventName]) listeners[eventName] = []
      listeners[eventName].push(handler)
      return function () {
        var list = listeners[eventName]
        if (!list) return
        var index = list.indexOf(handler)
        if (index >= 0) list.splice(index, 1)
      }
    },
    // Convenience native-style hooks (accepted by lyric-desktop.mjs as fallbacks).
    onPositionChange: function (handler) {
      return api.addListener('set-position', handler)
    },
    onLyricLinePlay: function (handler) {
      return api.addListener('lyric-line-play', handler)
    },
  }

  // Diagnostics used by the Debug scenarios / unit tests.
  try {
    g.__ZYGOTE_NATIVE_LYRIC__ = {
      isNative: function () {
        return nativeAvailable
      },
      isShown: function () {
        return shown
      },
      getState: function () {
        return Promise.resolve(bridge.request('lyric.getState', {}, { timeoutMs: 8000 }))
      },
      getStatus: function () {
        return {
          nativeAvailable: nativeAvailable,
          fallbackUsed: state.fallbackUsed,
          shown: shown,
          sendText: sendText,
          showCount: state.showCount,
          hideCount: state.hideCount,
          rpcCount: state.rpcCount,
          rpcErrors: state.rpcErrors,
          lastError: state.lastError,
          lastEvent: state.lastEvent,
        }
      },
    }
  } catch (err) {}

  try {
    g.__ZYGOTE_DESKTOP_LYRIC__ = api
  } catch (err) {
    return null
  }
  return api
}
