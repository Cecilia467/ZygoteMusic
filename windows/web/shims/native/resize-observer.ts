// Functional ResizeObserver shim for EdgeHTML 15/18.
//
// react-native-web 0.22 implements onLayout exclusively through
// window.ResizeObserver (modules/useElementLayout): when the constructor is
// missing, `observer` is null and onLayout NEVER fires; a no-op stub is just
// as bad because it exists but never calls back. The app uses onLayout in many
// components (measured widths, sliders, lists, lyric view, dynamic
// background, image sizing), so EdgeHTML needs a real implementation.
//
// EdgeHTML has no ResizeObserver. This shim polls observed elements with
// getBoundingClientRect() (cheap for the handful of layout-measured nodes) and
// invokes the callback with ResizeObserverEntry-like objects whenever the
// measured box changes. The initial observation always fires once so
// components receive their first layout. Window resize / orientationchange
// trigger an immediate check for every active observer.

interface ObservedTarget {
  el: any
  lastW: number
  lastH: number
}

type ROCallback = (entries: any[], observer: any) => void

const instances: any[] = []
let globalListenersBound = false
let globalTimer: any = null

function measure(el: any): { x: number, y: number, width: number, height: number } | null {
  try {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, width: r.width, height: r.height }
  } catch {
    return null
  }
}

function makeEntry(el: any, r: { x: number, y: number, width: number, height: number }): any {
  const box = { inlineSize: r.width, blockSize: r.height }
  return {
    target: el,
    contentRect: { x: r.x, y: r.y, width: r.width, height: r.height, top: r.y, left: r.x, bottom: r.y + r.height, right: r.x + r.width },
    borderBoxSize: [box],
    contentBoxSize: [box],
    devicePixelContentBoxSize: [box],
  }
}

function scheduleGlobalCheck(delay: number): void {
  if (globalTimer != null) return
  globalTimer = setTimeout(function () {
    globalTimer = null
    checkAll()
  }, delay)
}

function checkAll(): void {
  for (const instance of instances.slice()) {
    try { instance._check() } catch {}
  }
}

function onViewportChanged(): void {
  // Wait a frame so layout has settled, then measure.
  scheduleGlobalCheck(60)
  scheduleGlobalCheck(250)
}

function bindGlobalListeners(): void {
  if (globalListenersBound || typeof window === 'undefined') return
  globalListenersBound = true
  try {
    window.addEventListener('resize', onViewportChanged)
    window.addEventListener('orientationchange', onViewportChanged)
  } catch {}
}

/** Real polling ResizeObserver. Installed as window.ResizeObserver on EdgeHTML. */
export class ZygoteResizeObserver {
  static __zygoteReal = true
  private _cb: ROCallback
  private _targets: ObservedTarget[] = []
  private _timer: any = null
  private _active = false
  private _idleTicks = 0

  constructor(callback: ROCallback) {
    if (typeof callback !== 'function') throw new TypeError('ResizeObserver callback must be a function')
    this._cb = callback
    instances.push(this)
    bindGlobalListeners()
  }

  observe(target: any): void {
    if (!target) return
    for (const t of this._targets) if (t.el === target) return
    this._targets.push({ el: target, lastW: -1, lastH: -1 })
    this._active = true
    // First observation fires on the next tick (after layout).
    this._schedule(0)
  }

  unobserve(target: any): void {
    const before = this._targets.length
    this._targets = this._targets.filter(t => t.el !== target)
    if (!this._targets.length && before) this._stop()
  }

  disconnect(): void {
    this._targets = []
    this._stop()
  }

  private _stop(): void {
    this._active = false
    if (this._timer != null) { clearTimeout(this._timer); this._timer = null }
  }

  private _schedule(delay: number): void {
    if (this._timer != null || !this._active) return
    this._timer = setTimeout(() => {
      this._timer = null
      this._check()
      if (this._active && this._targets.length) {
        // Poll while there are targets. Once sizes have been stable for a
        // while, back off aggressively: each tick reads getBoundingClientRect
        // and can force layout, so idle screens should not pay 160 ms polling.
        const delayNext = this._idleTicks > 8 ? 1500 : this._idleTicks > 3 ? 500 : 160
        this._idleTicks = this._idleTicks > 8 ? 8 : this._idleTicks + 1
        this._schedule(delayNext)
      }
    }, delay)
  }

  /** @internal Measure all targets and notify when a box changed. */
  _check(): void {
    if (!this._active || !this._targets.length) return
    const entries: any[] = []
    for (const t of this._targets.slice()) {
      const r = measure(t.el)
      if (!r) continue
      const w = Math.round(r.width * 100) / 100
      const h = Math.round(r.height * 100) / 100
      if (w !== t.lastW || h !== t.lastH) {
        t.lastW = w
        t.lastH = h
        entries.push(makeEntry(t.el, r))
      }
    }
    if (!entries.length) return
    this._idleTicks = 0
    try {
      this._cb(entries, this)
    } catch (err) {
      // Surface asynchronously like a real observer callback would.
      setTimeout(function () { throw err }, 0)
    }
  }
}

/**
 * Install the functional ResizeObserver. Replaces both a missing constructor
 * and the inert no-op stub defined in windows/web/polyfills.ts (which would
 * otherwise make RNW believe layout observation is supported).
 */
export function installResizeObserver(): void {
  if (typeof window === 'undefined') return
  const w = window as any
  const current = w.ResizeObserver
  if (current && current.__zygoteReal) return
  // Keep a real native implementation (Chromium / modern Edge). Replace a
  // missing constructor or the inert no-op stub from polyfills.ts, which
  // stringifies as `class{observe(){}unobserve(){}disconnect(){}}`.
  let isNoop = false
  if (typeof current === 'function') {
    try {
      isNoop = /observe\(\)\{\}unobserve\(\)\{\}disconnect\(\)\{\}/.test(String(current).replace(/\s+/g, ''))
    } catch {}
  }
  if (!current || isNoop) {
    try { w.ResizeObserver = ZygoteResizeObserver } catch {}
  }
}
