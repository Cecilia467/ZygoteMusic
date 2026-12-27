import { computeWrapLineStarts } from './wrap-lines.mjs'

// EdgeHTML 15/18 runtime compatibility shims for the Zygote web bundle.
//
// Imported from windows/web/main.tsx immediately after `./polyfills` and
// BEFORE `react-native-web` / `uniwind` / the app, because some of the gaps
// below are hit while those modules are being evaluated:
//
//   - react-native-web's StyleSheet does `root instanceof ShadowRoot` at
//     import time (ShadowRoot is polyfilled in polyfills.ts);
//   - uniwind's CSSListener calls `CSS.escape()` and
//     `MediaQueryList.addEventListener('change', ...)` while building its
//     class-name -> rule index;
//   - react-dom's event system does `options.signal instanceof AbortSignal`,
//     which throws ReferenceError when AbortSignal is undefined;
//   - `Promise.prototype.finally` etc. can be used by dependencies at module
//     evaluation time, before installGlobalShims() runs.
//
// It also installs the DOM-level compatibility layer that cannot be expressed
// in a static stylesheet:
//
//   1. A functional ResizeObserver fallback (polyfills.ts installs a no-op;
//      RNW's onLayout relies on ResizeObserver, so a no-op silently disables
//      onLayout everywhere).
//   2. Uniwind's ScopedVariables wrapper (`display: contents`) -> a transparent
//      column flex box in EdgeHTML, which has no `display: contents`.
//   3. Derived `--c-<name>-a<N>` alpha colors for the color-mix() tints that
//      the legacy stylesheet cannot express (bg-foreground/15, /40,
//      text-muted-foreground/70, /75), following the live theme/artwork vars.
//   4. Row detection for flex `gap` fallbacks: EdgeHTML ignores `gap` in
//      flexbox, so the legacy stylesheet adds child margins. RNW Views default
//      to `flex-direction: column` (margin-top); elements whose direction is
//      `row` get `.zygote-gap-row` (margin-left) here, including horizontal
//      ScrollView content containers that have no `.flex-row` class.
//
// Set `window.__ZYGOTE_FORCE_LEGACY__ = true` before the bundle runs (Playwright
// addInitScript) to exercise the EdgeHTML path in Chromium.

const w = window as any
const g = globalThis as any

// ---------------------------------------------------------------------------
// CSS.escape (EdgeHTML has CSS.supports but not CSS.escape; uniwind's
// CSSListener builds selectors with `.${CSS.escape(cls)}` for every class).
// Spec algorithm: https://drafts.csswg.org/cssom/#serialize-an-identifier
// ---------------------------------------------------------------------------
function cssEscape(value: any): string {
  const string = String(value)
  const length = string.length
  let index = -1
  let codeUnit = 0
  let result = ''
  const firstCodeUnit = string.charCodeAt(0)
  if (length === 1 && firstCodeUnit === 0x002d) return '\\' + string
  while (++index < length) {
    codeUnit = string.charCodeAt(index)
    if (codeUnit === 0x0000) { result += '\uFFFD'; continue }
    if (
      (codeUnit >= 0x0001 && codeUnit <= 0x001f) || codeUnit === 0x007f ||
      (index === 0 && codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (index === 1 && codeUnit >= 0x0030 && codeUnit <= 0x0039 && firstCodeUnit === 0x002d)
    ) {
      result += '\\' + codeUnit.toString(16) + ' '
      continue
    }
    if (index === 0 && length === 1 && codeUnit === 0x002d) { result += '\\' + string; continue }
    if (
      codeUnit >= 0x0080 || codeUnit === 0x002d || codeUnit === 0x005f ||
      (codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (codeUnit >= 0x0041 && codeUnit <= 0x005a) ||
      (codeUnit >= 0x0061 && codeUnit <= 0x007a)
    ) {
      result += string.charAt(index)
      continue
    }
    result += '\\' + string.charAt(index)
  }
  return result
}

if (typeof w.CSS === 'undefined') w.CSS = {}
if (typeof w.CSS.escape !== 'function') w.CSS.escape = cssEscape

// ---------------------------------------------------------------------------
// MediaQueryList.addEventListener / removeEventListener (EdgeHTML only has the
// deprecated addListener/removeListener; uniwind's CSSListener and the app's
// useMediaQuery-style hooks use the modern API).
// ---------------------------------------------------------------------------
function patchMediaQueryList(): void {
  const proto = w.MediaQueryList && w.MediaQueryList.prototype
  if (!proto) return
  if (typeof proto.addEventListener !== 'function') {
    proto.addEventListener = function (this: any, type: string, listener: any) {
      if (type === 'change' && listener && typeof this.addListener === 'function') this.addListener(listener)
    }
  }
  if (typeof proto.removeEventListener !== 'function') {
    proto.removeEventListener = function (this: any, type: string, listener: any) {
      if (type === 'change' && listener && typeof this.removeListener === 'function') this.removeListener(listener)
    }
  }
}
patchMediaQueryList()

// ---------------------------------------------------------------------------
// AbortSignal: react-dom's event listener options normalization does
// `options.signal instanceof AbortSignal`, which throws ReferenceError when the
// global is missing. A constructor stub is enough for that check (our
// AbortController polyfill's signal stays a plain object).
// ---------------------------------------------------------------------------
if (typeof w.AbortSignal === 'undefined') {
  w.AbortSignal = function AbortSignal() {}
}

// ---------------------------------------------------------------------------
// Early built-in polyfills (also installed later by shims/native/index.ts, but
// dependencies may use them while modules are still being evaluated).
// ---------------------------------------------------------------------------
if (typeof (Promise.prototype as any).finally !== 'function') {
  Object.defineProperty(Promise.prototype, 'finally', {
    configurable: true,
    writable: true,
    value: function finallyPolyfill(this: any, onFinally: any) {
      const C: any = this.constructor || Promise
      return this.then(
        function (value: any) { return C.resolve(typeof onFinally === 'function' ? onFinally() : onFinally).then(function () { return value }) },
        function (reason: any) { return C.resolve(typeof onFinally === 'function' ? onFinally() : onFinally).then(function () { throw reason }) },
      )
    },
  })
}
if (typeof (Promise as any).allSettled !== 'function') {
  ;(Promise as any).allSettled = function allSettled(items: any) {
    return Promise.all(Array.prototype.map.call(items, function (item: any) {
      return Promise.resolve(item).then(
        function (value: any) { return { status: 'fulfilled', value: value } },
        function (reason: any) { return { status: 'rejected', reason: reason } },
      )
    }))
  }
}
// ES2021 Promise.any: used by community LX sources (e.g. racing several API
// mirrors) and absent from EdgeHTML 15/18. Reject with an AggregateError-like
// Error carrying `.errors`, matching the native shape.
if (typeof (Promise as any).any !== 'function') {
  ;(Promise as any).any = function any(items: any) {
    return new Promise(function (resolve, reject) {
      var list = Array.prototype.slice.call(items)
      var errors: any[] = new Array(list.length)
      var remaining = list.length
      var settled = false
      if (!remaining) {
        var empty: any = new Error('All promises were rejected')
        empty.name = 'AggregateError'
        empty.errors = []
        reject(empty)
        return
      }
      list.forEach(function (item: any, index: number) {
        Promise.resolve(item).then(function (value: any) {
          if (settled) return
          settled = true
          resolve(value)
        }, function (err: any) {
          errors[index] = err
          remaining--
          if (remaining === 0 && !settled) {
            var agg: any = new Error('All promises were rejected')
            agg.name = 'AggregateError'
            agg.errors = errors
            reject(agg)
          }
        })
      })
    })
  }
}
if (typeof (Array.prototype as any).at !== 'function') {
  ;(Array.prototype as any).at = function at(n: number) {
    const len = this.length >>> 0
    let k = Math.trunc(Number(n)) || 0
    if (k < 0) k += len
    if (k < 0 || k >= len) return undefined
    return this[k]
  }
}
if (typeof (String.prototype as any).at !== 'function') {
  ;(String.prototype as any).at = function at(n: number) {
    const s = String(this)
    let k = Math.trunc(Number(n)) || 0
    if (k < 0) k += s.length
    if (k < 0 || k >= s.length) return undefined
    return s.charAt(k)
  }
}
if (typeof (Object as any).hasOwn !== 'function') {
  ;(Object as any).hasOwn = function hasOwn(obj: any, key: PropertyKey) {
    return obj != null && Object.prototype.hasOwnProperty.call(obj, key)
  }
}
if (typeof (Array.prototype as any).findLast !== 'function') {
  ;(Array.prototype as any).findLast = function findLast(fn: any, thisArg?: any) {
    for (let i = this.length - 1; i >= 0; i--) if (fn.call(thisArg, this[i], i, this)) return this[i]
    return undefined
  }
}
if (typeof (Array.prototype as any).findLastIndex !== 'function') {
  ;(Array.prototype as any).findLastIndex = function findLastIndex(fn: any, thisArg?: any) {
    for (let i = this.length - 1; i >= 0; i--) if (fn.call(thisArg, this[i], i, this)) return i
    return -1
  }
}
if (typeof (String.prototype as any).trimStart !== 'function') {
  ;(String.prototype as any).trimStart = function trimStart(this: string) { return String(this).replace(/^\s+/, '') }
  ;(String.prototype as any).trimEnd = function trimEnd(this: string) { return String(this).replace(/\s+$/, '') }
}

// ---------------------------------------------------------------------------
// ResizeObserver is NOT installed here.
//
// polyfills.ts defines an inert stub so imports don't crash. The single
// functional implementation lives in shims/native/resize-observer.ts and is
// installed by installEdgeHtmlCompat() (installNativeModules, before the app
// chunk loads). Keeping a second legacy implementation here meant production
// actually ran this untested poller while the native one was skipped — see
// audit S-09. Do not reintroduce a ResizeObserver polyfill in this file.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Legacy DOM compatibility layer: theme scope, derived tints, gap row tags.
// ---------------------------------------------------------------------------

const UWP_MOBILE_HOST = !!(w.__ZYGOTE_UWP__ && w.__ZYGOTE_UWP__.platform === 'uwp' && w.__ZYGOTE_UWP__.isMobile)
const LEGACY_MODE = typeof w.CSSLayerBlockRule === 'undefined' || w.__ZYGOTE_FORCE_LEGACY__ === true || UWP_MOBILE_HOST
w.__ZYGOTE_LEGACY_MODE__ = LEGACY_MODE

// Real flex-gap feature test. CSS.supports('gap', ...) is true on EdgeHTML
// because grid gap exists, while flex gap is ignored; measure a tiny flex row
// instead. Chromium (even forced-legacy test mode) keeps native gap and must
// NOT receive the class-based margin fallback, or gaps would double up.
function supportsFlexGap(): boolean {
  try {
    if (!document.body) return false
    const probe = document.createElement('div')
    probe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden;display:flex;flex-direction:row;gap:4px;'
    const first = document.createElement('div')
    const second = document.createElement('div')
    first.style.cssText = 'width:4px;height:1px;flex:0 0 auto;'
    second.style.cssText = 'width:4px;height:1px;flex:0 0 auto;'
    probe.appendChild(first)
    probe.appendChild(second)
    document.body.appendChild(probe)
    const distance = second.getBoundingClientRect().left - first.getBoundingClientRect().left
    document.body.removeChild(probe)
    return distance >= 7.5
  } catch (e) {
    return false
  }
}

// color-mix(in oklab, var(--c-x) N%, transparent) == var(--c-x) at N% alpha.
// Keep in sync with TINT_DEFAULTS / TINT_PERCENTS in edgehtml-css.mjs.
const TINT_VARS: Record<string, number[]> = { '--c-font': [15, 40], '--c-font-label': [70, 75] }

function formatAlpha(a: number): string {
  return String(Math.round(a * 10000) / 10000)
}

/** Parse the color formats used by src/theme (hex, rgb/rgba, transparent). */
function parseColor(raw: string): number[] | null {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return null
  if (s === 'transparent') return [0, 0, 0, 0]
  if (s.charAt(0) === '#') {
    const hex = s.slice(1)
    if (hex.length === 3) return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16), 1]
    if (hex.length === 4) return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16), parseInt(hex[3] + hex[3], 16) / 255]
    if (hex.length === 6) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 1]
    if (hex.length === 8) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), parseInt(hex.slice(6, 8), 16) / 255]
    return null
  }
  const m = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*(?:,\s*([0-9.]+)\s*)?\)$/.exec(s)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
  return null
}

function findThemeScopes(): any[] {
  const out: any[] = []
  // ScopedVariables renders <div style="display: contents; --c-content-background: ...">.
  // Custom properties are serialized into the style attribute in both engines;
  // fall back to inspecting the inline style object if an engine omits them.
  let nodes = document.querySelectorAll('div[style*="--c-content-background"]') as any
  if (!nodes.length) {
    const all = document.querySelectorAll('div[style]') as any
    const filtered: any[] = []
    for (let i = 0; i < all.length; i++) {
      try { if (all[i].style && all[i].style.getPropertyValue('--c-content-background')) filtered.push(all[i]) } catch (e) {}
    }
    nodes = filtered
  }
  for (let i = 0; i < nodes.length; i++) out.push(nodes[i])
  return out
}

/** Set `--c-<name>-a<N>` derived alpha colors on a theme scope from its live vars. */
function applyTints(el: any): void {
  for (const name in TINT_VARS) {
    let raw = ''
    try { raw = el.style.getPropertyValue(name) } catch (e) {}
    if (!raw) continue
    const rgba = parseColor(raw)
    if (!rgba) continue
    const percents = TINT_VARS[name]
    for (let i = 0; i < percents.length; i++) {
      const pct = percents[i]
      const prop = name + '-a' + pct
      const val = 'rgba(' + rgba[0] + ', ' + rgba[1] + ', ' + rgba[2] + ', ' + formatAlpha(rgba[3] * pct / 100) + ')'
      let current = ''
      try { current = el.style.getPropertyValue(prop) } catch (e) {}
      if (current !== val) {
        try { el.style.setProperty(prop, val) } catch (e) {}
      }
    }
  }
}

/**
 * EdgeHTML has no `display: contents`: uniwind's ScopedVariables wrapper would
 * become a block flex item inside the screen's column flex container and break
 * the app root's `flex: 1 1 0%`. Turn it into an equivalent transparent column
 * flex box. The legacy stylesheet's `.zygote-theme-scope` rule supplies
 * `flex: 1 1 0%`, `min-height: 0`, `flex-direction: column`.
 */
function applyThemeScopeLayout(el: any): void {
  if (el.className.indexOf('zygote-theme-scope') < 0) {
    el.className = (el.className ? el.className + ' ' : '') + 'zygote-theme-scope'
  }
  if (el.style.display !== 'flex') el.style.display = 'flex'
}

/**
 * Tag flex-row gap containers so the legacy stylesheet's margin fallback uses
 * margin-left instead of margin-top. RNW Views default to column; `.flex-row`
 * is handled by static CSS, this catches rows whose direction comes from a
 * style prop (horizontal ScrollView content containers, etc.).
 */
function refreshGapRows(): void {
  const nodes = document.querySelectorAll('[class*="gap-"]') as any
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i]
    const cls = el.className
    if (typeof cls !== 'string' || !/(^|\s)gap-(?:[0-9]|\[)/.test(cls)) continue
    let dir = ''
    try {
      const cs = getComputedStyle(el)
      const display = cs.display || ''
      if (display.indexOf('flex') >= 0) dir = cs.flexDirection || ''
    } catch (e) {}
    const isRow = dir === 'row'
    const isRowReverse = dir === 'row-reverse'
    const hasRow = el.classList.contains('zygote-gap-row')
    const hasReverse = el.classList.contains('zygote-gap-row-reverse')
    try {
      if (isRow) {
        if (!hasRow) el.classList.add('zygote-gap-row')
        if (hasReverse) el.classList.remove('zygote-gap-row-reverse')
      } else if (isRowReverse) {
        if (!hasReverse) el.classList.add('zygote-gap-row-reverse')
        if (hasRow) el.classList.remove('zygote-gap-row')
      } else if (hasRow || hasReverse) {
        el.classList.remove('zygote-gap-row')
        el.classList.remove('zygote-gap-row-reverse')
      }
    } catch (e) {}
  }
}

// --- RNW atomic gap fallback (RN `style={{ gap: 8 }}` / rowGap / columnGap) ---
// The legacy RNW wrapper (legacy/createOrderedCSSStyleSheet.ts) records every
// atomic gap rule in window.__ZYGOTE_RNW_GAPS__ and strips the declaration.
// Here we tag the matching element by its computed flex direction and put the
// gap value on its direct children as `--zygote-parent-gap`; the stylesheet's
// `.zygote-rnw-gap-*` rules turn that into child margins.
const RNW_GAP_CLASSES = ['zygote-rnw-gap-row', 'zygote-rnw-gap-col', 'zygote-rnw-gap-row-reverse', 'zygote-rnw-gap-col-reverse']
let rnwGapTagged: any[] = []

function clearRnwGap(el: any): void {
  try {
    for (let i = 0; i < RNW_GAP_CLASSES.length; i++) {
      if (el.classList.contains(RNW_GAP_CLASSES[i])) el.classList.remove(RNW_GAP_CLASSES[i])
    }
    const kids = el.children || []
    for (let i = 0; i < kids.length; i++) {
      try { if (kids[i].style && kids[i].style.getPropertyValue('--zygote-parent-gap')) kids[i].style.removeProperty('--zygote-parent-gap') } catch (e) {}
    }
  } catch (e) {}
}

function refreshRnwGaps(): void {
  const map = w.__ZYGOTE_RNW_GAPS__
  if (!map) return
  const keys: string[] = []
  for (const k in map) keys.push(k)
  const desired: any[] = []
  if (keys.length) {
    const all = document.querySelectorAll('[class*="r-"]') as any
    for (let i = 0; i < all.length; i++) {
      const el = all[i]
      let info: any = null
      for (let k = 0; k < keys.length; k++) {
        if (el.classList.contains(keys[k])) { info = map[keys[k]]; break }
      }
      if (!info) continue
      let dir = ''
      try {
        const cs = getComputedStyle(el)
        if ((cs.display || '').indexOf('flex') >= 0) dir = cs.flexDirection || ''
      } catch (e) {}
      let value = ''
      let tag = ''
      if (dir === 'row') { value = info.col || info.gap || ''; tag = 'zygote-rnw-gap-row' }
      else if (dir === 'row-reverse') { value = info.col || info.gap || ''; tag = 'zygote-rnw-gap-row-reverse' }
      else if (dir === 'column') { value = info.row || info.gap || ''; tag = 'zygote-rnw-gap-col' }
      else if (dir === 'column-reverse') { value = info.row || info.gap || ''; tag = 'zygote-rnw-gap-col-reverse' }
      if (!value || !tag) { clearRnwGap(el); continue }
      desired.push(el)
      try {
        if (!el.classList.contains(tag)) el.classList.add(tag)
        for (let c = 0; c < RNW_GAP_CLASSES.length; c++) {
          const other = RNW_GAP_CLASSES[c]
          if (other !== tag && el.classList.contains(other)) el.classList.remove(other)
        }
        const kids = el.children || []
        for (let j = 0; j < kids.length; j++) {
          const kid = kids[j]
          if (kid.style && kid.style.getPropertyValue('--zygote-parent-gap') !== value) kid.style.setProperty('--zygote-parent-gap', value)
        }
      } catch (e) {}
    }
  }
  for (let i = 0; i < rnwGapTagged.length; i++) {
    const el = rnwGapTagged[i]
    if (desired.indexOf(el) < 0) clearRnwGap(el)
  }
  rnwGapTagged = desired
}

// --- wrapped flex-row gap fallback ----------------------------------------
// EdgeHTML has no flex `gap`; the stylesheet fallback gives every child except
// the first a left margin. When a row wraps, the first child of each new line
// still receives that margin and the whole line looks indented. Tag the first
// child of every visual line so the fallback can clear its left margin. Only
// row/row-reverse containers with an active gap fallback are touched; the
// margin change does not alter line breaks (it only removes the extra indent).
const GAP_LINE_CLASSES = ['zygote-gap-line-start', 'zygote-gap-line-start-reverse']

function refreshGapWrapLines(): void {
  const containers = document.querySelectorAll('.flex-wrap') as any
  for (let i = 0; i < containers.length; i++) {
    const el = containers[i]
    let dir = ''
    let contentWidth = 0
    let paddingLeft = 0
    let paddingRight = 0
    try {
      const cls = el.className
      if (typeof cls !== 'string') continue
      const hasFallback = el.classList.contains('zygote-gap-row') ||
        el.classList.contains('zygote-gap-row-reverse') ||
        el.classList.contains('zygote-rnw-gap-row') ||
        el.classList.contains('zygote-rnw-gap-row-reverse')
      if (!hasFallback) continue
      const cs = getComputedStyle(el)
      if ((cs.display || '').indexOf('flex') < 0) continue
      dir = cs.flexDirection || ''
      paddingLeft = parseFloat(cs.paddingLeft) || 0
      paddingRight = parseFloat(cs.paddingRight) || 0
      contentWidth = el.clientWidth - paddingLeft - paddingRight
    } catch (e) { continue }
    const isReverse = dir === 'row-reverse'
    if (dir !== 'row' && !isReverse) continue
    const activeClass = isReverse ? 'zygote-gap-line-start-reverse' : 'zygote-gap-line-start'
    const inactiveClass = isReverse ? 'zygote-gap-line-start' : 'zygote-gap-line-start-reverse'
    const kids = el.children || []
    if (!kids.length || !(contentWidth > 0)) continue
    // Determine the fallback gap from a child that is not currently a line
    // start (line-start children have their margin cleared). The gap is a
    // constant of the container, so measuring it once is enough.
    let gap = 0
    for (let j = 1; j < kids.length; j++) {
      const kid = kids[j]
      if (!kid || kid.nodeType !== 1) continue
      try {
        if (kid.classList.contains(activeClass)) continue
        const kcs = getComputedStyle(kid)
        const margin = parseFloat(isReverse ? kcs.marginRight : kcs.marginLeft) || 0
        if (margin > 0) { gap = margin; break }
      } catch (e) {}
    }
    // Compute the final wrapped layout deterministically from item widths and
    // gap instead of re-reading the layout we are about to change. Removing the
    // margin from a line-start item can make it fit on the previous line; a
    // position-based pass then un-tags it, it wraps again, and the two states
    // alternate forever (the hot-search keywords visibly flicker).
    const widths: number[] = []
    for (let j = 0; j < kids.length; j++) {
      const kid = kids[j]
      if (!kid || kid.nodeType !== 1) { widths.push(0); continue }
      try {
        const kr = kid.getBoundingClientRect()
        widths.push(kr.width > 0 && kr.height > 0 ? kr.width : 0)
      } catch (e) { widths.push(0) }
    }
    const starts = computeWrapLineStarts(widths, gap, contentWidth)
    for (let j = 0; j < kids.length; j++) {
      const kid = kids[j]
      if (!kid || kid.nodeType !== 1) continue
      if (!(widths[j] > 0)) {
        try { if (kid.classList.contains(activeClass)) kid.classList.remove(activeClass) } catch (e) {}
        try { if (kid.classList.contains(inactiveClass)) kid.classList.remove(inactiveClass) } catch (e) {}
        continue
      }
      const isLineStart = !!starts[j]
      try {
        if (isLineStart) {
          if (!kid.classList.contains(activeClass)) kid.classList.add(activeClass)
          if (kid.classList.contains(inactiveClass)) kid.classList.remove(inactiveClass)
        } else {
          if (kid.classList.contains(activeClass)) kid.classList.remove(activeClass)
          if (kid.classList.contains(inactiveClass)) kid.classList.remove(inactiveClass)
        }
      } catch (e) {}
    }
  }
}

let refreshScheduled = false
function refreshLegacyDom(): void {
  try {
    const scopes = findThemeScopes()
    for (let i = 0; i < scopes.length; i++) {
      const el = scopes[i]
      if (LEGACY_MODE) applyThemeScopeLayout(el)
      applyTints(el)
    }
    if (LEGACY_MODE) {
      refreshGapRows()
      refreshRnwGaps()
      refreshGapWrapLines()
    }
  } catch (e) {
    if (typeof console !== 'undefined') console.error('[zygote] legacy DOM shim failed', e)
  }
}

function scheduleRefresh(): void {
  if (refreshScheduled) return
  refreshScheduled = true
  const raf = w.requestAnimationFrame || function (fn: any) { return setTimeout(fn, 16) }
  raf(function () {
    refreshScheduled = false
    refreshLegacyDom()
  })
}

function installLegacyDomShims(): void {
  // The class-based gap fallbacks in style.css are a safety net for EdgeHTML 15
  // (whose @supports gate may be unreliable). Add the class only when the
  // engine genuinely ignores flex gap, so Chromium's native gap never doubles.
  if (LEGACY_MODE && !supportsFlexGap()) {
    try { document.documentElement.classList.add('zygote-edgehtml') } catch (e) {}
  }
  refreshLegacyDom()
  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    try {
      const mo = new MutationObserver(function () { scheduleRefresh() })
      mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] })
    } catch (e) {}
  }
  w.addEventListener('resize', scheduleRefresh)
  w.addEventListener('orientationchange', scheduleRefresh)
  // Re-run once more after fonts/first paint settle.
  setTimeout(scheduleRefresh, 300)
  setTimeout(scheduleRefresh, 1500)
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', installLegacyDomShims)
} else {
  installLegacyDomShims()
}

export {}
