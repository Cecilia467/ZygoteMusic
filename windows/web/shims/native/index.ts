// Native module installation for the web/UWP port.
//
// main.tsx calls installNativeModules(RNW NativeModules) before the app is
// imported. The app's `src/utils/nativeModules/*` wrappers destructure the
// modules at import time, so every module below must exist by then.
//
// NOTE: bootstrap version. The full implementations live in the sibling files
// and are wired in as they land; this file is safe to import at any time.

import { installUtilsModule } from './utils-module'
import { installCacheModule } from './cache-module'
import { installCryptoModule } from './crypto-module'
import { installLyricModule } from './lyric-module'
import { installUserApiModule } from './user-api-module'
import { installGlobalShims } from './global-shims'
import { DeviceEventEmitter } from 'react-native'
import { getBridgeClient, installFetchProxy, isUwpHost, bridge } from '../../bridge/index.ts'
import { resolvePlayableUrl, releasePlayableUrl, needsPlayableResolution } from './playable-url.ts'
import { installResizeObserver } from './resize-observer.ts'

export interface NativeModulesLike {
  [name: string]: any
}

let installed = false

/**
 * Assign the JS implementations of the Android native modules onto the
 * mutable NativeModules object exported by react-native-web, then install
 * small global shims that RN provides natively.
 */
export function installNativeModules(NativeModules: NativeModulesLike): void {
  if (!NativeModules) return
  if (installed && NativeModules.UtilsModule) return
  installed = true

  installEdgeHtmlCompat()

  // UWP host: install the native-message dispatch hook and the fetch proxy
  // before any app module runs. The C# shell may emit events (window.resized,
  // back.pressed, ...) at any time, and all HTTP requests must go through the
  // native client to bypass WebView CORS. Both calls are no-ops in a browser.
  try {
    if (isUwpHost()) {
      getBridgeClient()
      installFetchProxy()
    }
  } catch (err) {
    if (typeof console !== 'undefined') console.warn('[zygote] bridge init failed', err)
  }

  installUtilsModule(NativeModules)
  installCacheModule(NativeModules)
  installCryptoModule(NativeModules)
  installLyricModule(NativeModules)
  installUserApiModule(NativeModules)
  installGlobalShims(NativeModules)
  wireUwpHostEvents()
  installMediaUrlResolver()
}

/**
 * Expose local-media URL resolution for the player engine. Local tracks use
 * `temp:`/`local:`/`pick:` paths that HTMLAudioElement cannot load directly;
 * the engine calls this hook before assigning audio.src:
 *
 *   const resolved = await window.__ZYGOTE_RESOLVE_MEDIA_URL__(track.url)
 *
 * Remote https/blob/data URLs resolve to themselves. Works on UWP (bridge
 * files.read chunks -> Blob) and in the browser (virtual FS -> Blob).
 */
function installMediaUrlResolver(): void {
  if (typeof window === 'undefined') return
  const w = window as any
  w.__ZYGOTE_RESOLVE_MEDIA_URL__ = resolvePlayableUrl
  w.__ZYGOTE_RELEASE_MEDIA_URL__ = releasePlayableUrl
  w.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__ = needsPlayableResolution
}

/**
 * Last-chance globals for EdgeHTML 15 (Windows 10 Mobile 1703). These run
 * after ./polyfills and before any app module is imported.
 *
 *  - ShadowRoot: react-native-web's StyleSheet does `container instanceof
 *    ShadowRoot`; EdgeHTML has no Shadow DOM constructor, so the identifier
 *    throws ReferenceError during the very first style insertion. A dummy
 *    constructor makes the check false and styles go into document.head.
 *  - Element.prototype.closest / matches are present in Edge 15; the other
 *    APIs below are guarded because RNW / uniwind / third-party code probe
 *    them at import time.
 */
function installEdgeHtmlCompat(): void {
  if (typeof window === 'undefined') return
  const w = window as any
  if (typeof w.ShadowRoot === 'undefined') {
    w.ShadowRoot = function ShadowRoot() {}
  }
  // EdgeHTML's MediaQueryList has addListener/removeListener only; uniwind's
  // useColorScheme and RNW Appearance call addEventListener('change', ...).
  try {
    const MQL: any = w.MediaQueryList
    if (MQL && MQL.prototype && typeof MQL.prototype.addEventListener !== 'function') {
      MQL.prototype.addEventListener = function addEventListener(type: string, listener: any) {
        if (type === 'change' && typeof this.addListener === 'function') this.addListener(listener)
      }
      MQL.prototype.removeEventListener = function removeEventListener(type: string, listener: any) {
        if (type === 'change' && typeof this.removeListener === 'function') this.removeListener(listener)
      }
    }
  } catch {}
  // Diagnostics: mirror console output into window.__ZYGOTE_CONSOLE__ so the
  // shell's page probe can read swallowed errors (app.ts catches init failures
  // and shows a dialog; if that dialog cannot mount, the message is otherwise
  // lost). The app's log.ts interceptor wraps these functions later.
  try {
    if (!w.__ZYGOTE_CONSOLE__) {
      const buffer: string[] = []
      w.__ZYGOTE_CONSOLE__ = buffer
      const levels = ['log', 'info', 'warn', 'error', 'debug']
      for (let i = 0; i < levels.length; i++) {
        const level = levels[i]
        const original = w.console && w.console[level]
        if (typeof original !== 'function') continue
        w.console[level] = (function (orig: any, lvl: string) {
          return function (this: any) {
            try {
              if (buffer.length < 400) {
                let line = ''
                for (let a = 0; a < arguments.length; a++) {
                  const arg = arguments[a]
                  let text: string
                  try {
                    if (typeof arg === 'string') text = arg
                    else if (arg && arg.stack) text = String(arg.stack)
                    else if (arg instanceof Error) text = String(arg.message)
                    else text = JSON.stringify(arg)
                  } catch (e) { text = String(arg) }
                  if (a) line += ' '
                  line += text == null ? String(arg) : text
                }
                buffer.push('[' + lvl + '] ' + line.slice(0, 1200))
              }
            } catch (e) {}
            return orig.apply(this, arguments)
          }
        })(original, level)
      }
    }
  } catch {}

  // RNW's onLayout is driven entirely by ResizeObserver; polyfills.ts only
  // defines an inert stub, so replace it with a measuring/polling one.
  installResizeObserver()
  // Some libraries reference these globals without feature detection.
  if (typeof w.IntersectionObserver === 'undefined') {
    w.IntersectionObserver = function IntersectionObserver(callback: any) {
      this._callback = callback
      this.observe = function () {}
      this.unobserve = function () {}
      this.disconnect = function () {}
      this.takeRecords = function () { return [] }
    }
  }
  if (typeof w.MutationObserver === 'undefined') {
    w.MutationObserver = function MutationObserver() {
      this.observe = function () {}
      this.disconnect = function () {}
      this.takeRecords = function () { return [] }
    }
  }
  if (typeof w.WeakRef === 'undefined') {
    // EdgeHTML 15 has no WeakRef; libraries that use it only as an optional
    // cache key can fall back to a strong reference.
    w.WeakRef = function WeakRef(target: any) {
      this.deref = function () { return target }
    }
  }
  if (typeof w.queueMicrotask === 'undefined') {
    w.queueMicrotask = function queueMicrotask(fn: () => void) {
      Promise.resolve().then(fn).catch(function (err: any) { setTimeout(function () { throw err }, 0) })
    }
  }

  // --- ES2017+ library features missing from EdgeHTML 15 -------------------
  // Promise.prototype.finally (Edge 18+): used by the request layer, user API
  // bridge and player code.
  if (typeof Promise.prototype.finally !== 'function') {
    Object.defineProperty(Promise.prototype, 'finally', {
      configurable: true,
      writable: true,
      value: function finallyPolyfill(onFinally: any) {
        const C: any = this.constructor || Promise
        return this.then(
          function (value: any) { return C.resolve(typeof onFinally === 'function' ? onFinally() : onFinally).then(function () { return value }) },
          function (reason: any) { return C.resolve(typeof onFinally === 'function' ? onFinally() : onFinally).then(function () { throw reason }) },
        )
      },
    })
  }
  // Promise.allSettled (Edge 76+): cheap to provide; react-dom probes it.
  if (typeof (Promise as any).allSettled !== 'function') {
    ;(Promise as any).allSettled = function allSettled(items: any[]) {
      return Promise.all(Array.prototype.map.call(items, function (item: any) {
        return Promise.resolve(item).then(
          function (value: any) { return { status: 'fulfilled', value: value } },
          function (reason: any) { return { status: 'rejected', reason: reason } },
        )
      }))
    }
  }
  // Array.prototype.at / String.prototype.at (Edge 92+): used by the local
  // music fallback path (src/core/music/local.ts, .../listAction.ts).
  if (typeof (Array.prototype as any).at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      configurable: true,
      writable: true,
      value: function at(index: number) {
        const len = this.length >>> 0
        let k = Math.trunc(Number(index)) || 0
        if (k < 0) k += len
        if (k < 0 || k >= len) return undefined
        return this[k]
      },
    })
  }
  if (typeof (String.prototype as any).at !== 'function') {
    Object.defineProperty(String.prototype, 'at', {
      configurable: true,
      writable: true,
      value: function at(index: number) {
        const str = String(this)
        const len = str.length
        let k = Math.trunc(Number(index)) || 0
        if (k < 0) k += len
        if (k < 0 || k >= len) return undefined
        return str.charAt(k)
      },
    })
  }
  // Object.hasOwn (Edge 93+); only used behind a typeof guard in the bundle,
  // but harmless to provide for other libraries.
  if (typeof (Object as any).hasOwn !== 'function') {
    ;(Object as any).hasOwn = function hasOwn(obj: any, key: PropertyKey) {
      return obj != null && Object.prototype.hasOwnProperty.call(obj, key)
    }
  }
}

/**
 * Connect native bridge events to the Android-shaped events the app listens
 * for, and provide window.__ZYGOTE_EXIT__ for the navigation runtime's
 * BackHandler.exitApp(). No-op in a plain browser.
 *
 *  - window.visibility {visible} -> DeviceEventEmitter 'screen-state' {state:'ON'|'OFF'}
 *    (src/core/init/player/playProgress.ts pauses progress when the screen is off)
 *  - window.resized {width,height} (CSS px) -> 'screen-size-changed' {width,height} in
 *    physical px, matching UtilsModule.getWindowSize()
 *  - back.pressed -> navigation goBack(); exit the app when nothing consumed it
 *  - theme.changed -> 'theme-changed' (diagnostics; RNW Appearance uses matchMedia)
 */
function wireUwpHostEvents(): void {
  if (typeof window === 'undefined') return
  const w = window as any
  if (!isUwpHost()) return
  if (w.__ZYGOTE_HOST_EVENTS_WIRED__) return
  w.__ZYGOTE_HOST_EVENTS_WIRED__ = true

  w.__ZYGOTE_EXIT__ = () => {
    try { void bridge.app.exit().catch(() => {}) } catch {}
  }

  bridge.on('window.visibility', (payload: any) => {
    try {
      DeviceEventEmitter.emit('screen-state', { state: payload && payload.visible === false ? 'OFF' : 'ON' })
    } catch {}
  })

  bridge.on('window.resized', (payload: any) => {
    try {
      const dpr = Number(w.devicePixelRatio) || 1
      const width = Number(payload && payload.width) || 0
      const height = Number(payload && payload.height) || 0
      if (width > 0 && height > 0) {
        DeviceEventEmitter.emit('screen-size-changed', { width: Math.round(width * dpr), height: Math.round(height * dpr) })
      }
    } catch {}
  })

  bridge.on('back.pressed', () => {
    try {
      const nav = w.__ZYGOTE_NAV__
      if (nav && typeof nav.goBack === 'function') {
        Promise.resolve(nav.goBack()).then((handled: boolean) => {
          if (handled) return
          return bridge.app.exit().catch(() => {})
        }).catch(() => { void bridge.app.exit().catch(() => {}) })
      } else {
        void bridge.app.exit().catch(() => {})
      }
    } catch {
      try { void bridge.app.exit().catch(() => {}) } catch {}
    }
  })

  bridge.on('theme.changed', (payload: any) => {
    try { DeviceEventEmitter.emit('theme-changed', payload) } catch {}
  })
}

export default installNativeModules
