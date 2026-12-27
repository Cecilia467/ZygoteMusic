// Web/UWP replacement for src/utils/nativeModules/lyricDesktop.ts.
//
// The UWP/web build ships an in-app floating lyric overlay (see
// ./desktop-lyric-overlay.mjs) and installs it as the host bridge below, so the
// existing desktop-lyric settings and PlayDetail button work without a native
// always-on-top window. A real native bridge (if a host provides one before this
// module loads) is left untouched.
//
// The original module talks to the Android `LyricModule` native module, which
// renders a separate always-on-top lyric window and emits `set-position` /
// `lyric-line-play` events. A web page cannot create that window by itself.
//
// Default behaviour (no bridge): every setter is a silent no-op that resolves;
// `showDesktopLyricView` and `setSendLyricTextEvent` reject so the app's own
// `.catch()` handlers disable `desktopLyric.enable` / `player.isShowBluetoothLyric`
// instead of pretending the feature is on. The in-app lyric view is completely
// independent of this module and keeps working.
//
// Optional UWP bridge: the native shell may install
//   window.__ZYGOTE_DESKTOP_LYRIC__ = {
//     showDesktopLyricView(options) -> Promise<void> | void,
//     hideDesktopLyricView(), setSendLyricTextEvent(isSend),
//     play(timeMs), pause(), setLyric(lrc, tlrc, rlrc), setPlaybackRate(rate),
//     toggleTranslation(bool), toggleRoma(bool), toggleLock(bool),
//     setColor(unplay, played, shadow), setAlpha(alpha), setTextSize(size),
//     setShowToggleAnima(bool), setSingleLine(bool), setPosition(x, y),
//     setMaxLineNum(n), setWidth(w), setLyricTextPosition(x, y),
//     checkOverlayPermission(), openOverlayPermissionActivity(),
//     addListener(eventName, handler) -> unsubscribe | void
//   }
// Method names mirror this module's exports. Event names are 'set-position'
// ({x, y}) and 'lyric-line-play' ({text, extendedLyrics}). For convenience the
// native-style aliases `showDesktopLyric` / `hideDesktopLyric` and the
// callback-style `onPositionChange(handler)` / `onLyricLinePlay(handler)` are
// also accepted. Any missing method is treated as unavailable. All bridge
// calls are guarded so a misbehaving shell can never break playback or the
// in-app lyric view.

import { installDesktopLyricOverlay } from './desktop-lyric-overlay.mjs'
import { installNativeDesktopLyric } from './native-desktop-lyric.mjs'
import { installNativeMedia } from './native-media.mjs'

// UWP native integrations (no-ops in browsers / Node tests):
//   * media: SMTC now-playing card, hardware media keys, extended-execution background playback.
//   * desktop lyric: on UWP desktop a real always-on-top layered window is driven through the
//     bridge; mobile and any host where the native window is unavailable keep the in-app overlay.
try {
  installNativeMedia()
} catch (err) {}

var nativeLyricInstalled = null
try {
  nativeLyricInstalled = installNativeDesktopLyric(typeof globalThis !== 'undefined' ? globalThis : undefined, installDesktopLyricOverlay)
} catch (err) {
  nativeLyricInstalled = null
}
if (!nativeLyricInstalled) {
  try {
    installDesktopLyricOverlay()
  } catch (err) {}
}

function getGlobalObject() {
  if (typeof globalThis !== 'undefined') return globalThis
  if (typeof window !== 'undefined') return window
  if (typeof self !== 'undefined') return self
  if (typeof global !== 'undefined') return global
  return {}
}

function getBridge() {
  try {
    const g = getGlobalObject()
    const bridge = g ? g.__ZYGOTE_DESKTOP_LYRIC__ : null
    return bridge && typeof bridge === 'object' ? bridge : null
  } catch (err) {
    return null
  }
}

function unavailableError(what) {
  const err = new Error('desktop_lyric_unavailable: ' + what + ' is not supported by this host')
  err.code = 'desktop_lyric_unavailable'
  return err
}

// Returns { bridge, method } for the first available bridge function, or null.
function findMethod(names) {
  const bridge = getBridge()
  if (!bridge) return null
  for (let i = 0; i < names.length; i++) {
    if (typeof bridge[names[i]] === 'function') return { bridge: bridge, method: names[i] }
  }
  return null
}

async function call(names, args) {
  const found = findMethod(typeof names === 'string' ? [names] : names)
  if (!found) return undefined
  try {
    const result = found.bridge[found.method].apply(found.bridge, args || [])
    if (result && typeof result.then === 'function') return await result
    return result
  } catch (err) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[desktop-lyric] bridge call "' + found.method + '" failed', err)
    return undefined
  }
}

async function callOrReject(names, args, what) {
  const found = findMethod(typeof names === 'string' ? [names] : names)
  if (!found) throw unavailableError(what)
  try {
    const result = found.bridge[found.method].apply(found.bridge, args || [])
    if (result && typeof result.then === 'function') await result
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err))
  }
}

export async function setSendLyricTextEvent(isSend) {
  return callOrReject(['setSendLyricTextEvent'], [isSend], 'sending lyric text')
}

export async function showDesktopLyricView(options) {
  return callOrReject(['showDesktopLyricView', 'showDesktopLyric'], [options], 'desktop lyric window')
}

export async function hideDesktopLyricView() {
  return call(['hideDesktopLyricView', 'hideDesktopLyric'], [])
}

export async function play(time) {
  return call('play', [time])
}

export async function pause() {
  return call('pause', [])
}

export async function seek(time) {
  return call('seek', [time])
}

export async function setLyric(lyric, translation, romalrc) {
  return call('setLyric', [lyric, translation || '', romalrc || ''])
}

export async function setPlaybackRate(rate) {
  return call('setPlaybackRate', [rate])
}

export async function toggleTranslation(isShowTranslation) {
  return call('toggleTranslation', [isShowTranslation])
}

export async function toggleRoma(isShowRoma) {
  return call('toggleRoma', [isShowRoma])
}

export async function toggleLock(isLock) {
  return call('toggleLock', [isLock])
}

export async function setColor(unplayColor, playedColor, shadowColor) {
  return call('setColor', [unplayColor, playedColor, shadowColor])
}

export async function setAlpha(alpha) {
  return call('setAlpha', [alpha])
}

export async function setTextSize(size) {
  return call('setTextSize', [size])
}

export async function setShowToggleAnima(isShowToggleAnima) {
  return call('setShowToggleAnima', [isShowToggleAnima])
}

export async function setSingleLine(isSingleLine) {
  return call('setSingleLine', [isSingleLine])
}

export async function setPosition(x, y) {
  return call('setPosition', [x, y])
}

export async function setMaxLineNum(maxLineNum) {
  return call('setMaxLineNum', [maxLineNum])
}

export async function setWidth(width) {
  return call('setWidth', [width])
}

export async function setLyricTextPosition(textX, textY) {
  return call('setLyricTextPosition', [textX, textY])
}

export async function checkOverlayPermission() {
  return call('checkOverlayPermission', [])
}

export async function openOverlayPermissionActivity() {
  return call('openOverlayPermissionActivity', [])
}

// Supported host listener styles, in order of preference:
//   1. addListener(eventName, handler) -> unsubscribe | { remove() }
//   2. callback-style hook: onPositionChange(handler) / onLyricLinePlay(handler)
//      (native-style aliases onSetPosition / onLyricLine are also accepted)
function subscribe(eventName, handler) {
  if (typeof handler !== 'function') return function () {}
  const bridge = getBridge()
  if (!bridge) return function () {}
  let unsubscribe = null
  let fallbackHandler = handler
  try {
    if (typeof bridge.addListener === 'function') {
      unsubscribe = bridge.addListener(eventName, function (payload) {
        try {
          handler(payload)
        } catch (err) {
          if (typeof console !== 'undefined' && console.error) console.error('[desktop-lyric] listener failed for "' + eventName + '"', err)
        }
      })
    } else {
      let hookName = null
      if (eventName === 'set-position') {
        if (typeof bridge.onPositionChange === 'function') hookName = 'onPositionChange'
        else if (typeof bridge.onSetPosition === 'function') hookName = 'onSetPosition'
      } else if (eventName === 'lyric-line-play') {
        if (typeof bridge.onLyricLinePlay === 'function') hookName = 'onLyricLinePlay'
        else if (typeof bridge.onLyricLine === 'function') hookName = 'onLyricLine'
      }
      if (!hookName) return function () {}
      fallbackHandler = function (payload) {
        try {
          handler(payload)
        } catch (err) {
          if (typeof console !== 'undefined' && console.error) console.error('[desktop-lyric] listener failed for "' + eventName + '"', err)
        }
      }
      unsubscribe = bridge[hookName](fallbackHandler)
    }
  } catch (err) {
    return function () {}
  }
  return function () {
    try {
      if (typeof unsubscribe === 'function') unsubscribe()
      else if (unsubscribe && typeof unsubscribe.remove === 'function') unsubscribe.remove()
      else if (typeof bridge.removeListener === 'function') bridge.removeListener(eventName, fallbackHandler)
    } catch (err) {}
  }
}

export function onPositionChange(handler) {
  return subscribe('set-position', handler)
}

export function onLyricLinePlay(handler) {
  return subscribe('lyric-line-play', handler)
}

// Default export for hosts that prefer a namespace object.
export default {
  setSendLyricTextEvent: setSendLyricTextEvent,
  showDesktopLyricView: showDesktopLyricView,
  hideDesktopLyricView: hideDesktopLyricView,
  play: play,
  pause: pause,
  seek: seek,
  setLyric: setLyric,
  setPlaybackRate: setPlaybackRate,
  toggleTranslation: toggleTranslation,
  toggleRoma: toggleRoma,
  toggleLock: toggleLock,
  setColor: setColor,
  setAlpha: setAlpha,
  setTextSize: setTextSize,
  setShowToggleAnima: setShowToggleAnima,
  setSingleLine: setSingleLine,
  setPosition: setPosition,
  setMaxLineNum: setMaxLineNum,
  setWidth: setWidth,
  setLyricTextPosition: setLyricTextPosition,
  checkOverlayPermission: checkOverlayPermission,
  openOverlayPermissionActivity: openOverlayPermissionActivity,
  onPositionChange: onPositionChange,
  onLyricLinePlay: onLyricLinePlay,
}
