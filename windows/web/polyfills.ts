// Small runtime polyfills required by the RN app on EdgeHTML 15 (Windows 10
// Mobile 1703) and older desktop Edge, where several browser APIs that the
// React Native Web ecosystem assumes are missing.

const w = window as any

// EdgeHTML exposes attachShadow / shadow roots but not the global ShadowRoot
// constructor. Some style-injection helpers (used by RNW/uniwind dependencies)
// do `node instanceof ShadowRoot`, which throws a ReferenceError without it.
if (typeof w.ShadowRoot === 'undefined') {
  w.ShadowRoot = function ShadowRoot() {}
}

// EdgeHTML 15/18 has no Event.prototype.composedPath(). React Native Web's
// responder system calls it for every mouse/touch event, so without this
// polyfill every Pressable/button click throws "Object doesn't support
// property or method 'composedPath'" before the app's onPress handler runs.
if (typeof w.Event !== 'undefined' && typeof w.Event.prototype.composedPath !== 'function') {
  w.Event.prototype.composedPath = function composedPath(this: any) {
    const path: any[] = []
    let node: any = this.target
    while (node) {
      path.push(node)
      if (node === w || node === w.document) break
      node = node.parentNode || node.host || null
    }
    if (this.currentTarget && path.indexOf(this.currentTarget) < 0) path.push(this.currentTarget)
    return path
  }
}

// EdgeHTML has no HTMLImageElement.prototype.decode(). react-native-web's
// ImageLoader calls image.decode() inside onload; without this, every image
// throws "Object doesn't support property or method 'decode'" and stays at
// opacity 0 (covers, avatars and the translucent-mode artwork background never
// appear). The image is already loaded when onload fires, so resolving is enough.
if (typeof w.HTMLImageElement !== 'undefined' && typeof w.HTMLImageElement.prototype.decode !== 'function') {
  w.HTMLImageElement.prototype.decode = function decode(this: HTMLImageElement) {
    const img = this
    return new Promise<void>((resolve, reject) => {
      // At `onload` time EdgeHTML may still report complete=false, but
      // naturalWidth is already set; treat a decoded bitmap as ready.
      if (img.naturalWidth > 0) { resolve(); return }
      if (img.complete) { reject(new Error('decode failed')); return }
      const onLoad = () => { cleanup(); resolve() }
      const onError = () => { cleanup(); reject(new Error('decode failed')) }
      const cleanup = () => {
        img.removeEventListener('load', onLoad)
        img.removeEventListener('error', onError)
      }
      img.addEventListener('load', onLoad)
      img.addEventListener('error', onError)
    })
  }
}

if (typeof w.globalThis === 'undefined') w.globalThis = w
if (typeof w.global === 'undefined') w.global = w

if (typeof w.setImmediate === 'undefined') {
  w.setImmediate = (fn: (...args: any[]) => void, ...args: any[]) => setTimeout(() => fn(...args), 0)
  w.clearImmediate = (id: number) => clearTimeout(id)
}

if (typeof w.requestIdleCallback === 'undefined') {
  w.requestIdleCallback = (cb: (deadline: { didTimeout: boolean, timeRemaining: () => number }) => void) =>
    setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 1)
  w.cancelIdleCallback = (id: number) => clearTimeout(id)
}

if (typeof w.queueMicrotask === 'undefined') {
  w.queueMicrotask = (fn: () => void) => {
    Promise.resolve().then(fn).catch(err => setTimeout(() => { throw err }, 0))
  }
}

if (typeof w.TextEncoder === 'undefined') {
  // Minimal UTF-8 encoder; iconv-lite and the user API bridge use it for
  // binary payloads. EdgeHTML 15 has no TextEncoder.
  w.TextEncoder = class TextEncoder {
    encoding = 'utf-8'
    encode(input = '') {
      const str = String(input)
      const out: number[] = []
      for (let i = 0; i < str.length; i++) {
        let code = str.charCodeAt(i)
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
          const next = str.charCodeAt(i + 1)
          if (next >= 0xDC00 && next <= 0xDFFF) {
            code = 0x10000 + ((code - 0xD800) << 10) + (next - 0xDC00)
            i++
          }
        }
        if (code < 0x80) out.push(code)
        else if (code < 0x800) out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F))
        else if (code < 0x10000) out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F))
        else out.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F))
      }
      return new Uint8Array(out)
    }
  }
}

if (typeof w.TextDecoder === 'undefined') {
  w.TextDecoder = class TextDecoder {
    encoding = 'utf-8'
    decode(input?: ArrayBuffer | ArrayBufferView | null) {
      if (!input) return ''
      const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      let out = ''
      let i = 0
      while (i < bytes.length) {
        const c = bytes[i++]
        if (c < 0x80) out += String.fromCharCode(c)
        else if (c >= 0xC0 && c < 0xE0 && i < bytes.length) {
          out += String.fromCharCode(((c & 0x1F) << 6) | (bytes[i++] & 0x3F))
        } else if (c >= 0xE0 && c < 0xF0 && i + 1 < bytes.length) {
          out += String.fromCharCode(((c & 0x0F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F))
        } else if (c >= 0xF0 && i + 2 < bytes.length) {
          const cp = (((c & 0x07) << 18) | ((bytes[i++] & 0x3F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F)) - 0x10000
          out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF))
        } else out += '\uFFFD'
      }
      return out
    }
  }
}

if (typeof w.AbortController === 'undefined') {
  // EdgeHTML 15 has no AbortController. The app uses it for cancellable
  // requests; this minimal implementation lets fetch calls reject on abort.
  w.AbortController = class AbortController {
    signal: any
    constructor() {
      const listeners: Array<() => void> = []
      this.signal = {
        aborted: false,
        onabort: null as null | (() => void),
        addEventListener: (_type: string, fn: () => void) => { listeners.push(fn) },
        removeEventListener: (_type: string, fn: () => void) => {
          const i = listeners.indexOf(fn)
          if (i >= 0) listeners.splice(i, 1)
        },
        _listeners: listeners,
      }
    }
    abort() {
      if (this.signal.aborted) return
      this.signal.aborted = true
      try { this.signal.onabort?.() } catch {}
      for (const fn of this.signal._listeners.slice()) {
        try { fn() } catch {}
      }
    }
  }
}

// `URLSearchParams` exists in EdgeHTML 15 but its iterator is incomplete;
// the app mostly relies on get/set/append/toString. `String.prototype.padStart`
// is present in Edge 15. `Object.fromEntries` is missing in EdgeHTML 15 and
// used by src/theme and a few utilities, so provide it.
if (typeof (Object as any).fromEntries === 'undefined') {
  ;(Object as any).fromEntries = (entries: Iterable<[PropertyKey, any]>) => {
    const obj: Record<PropertyKey, any> = {}
    const it = (entries as any)[Symbol.iterator]()
    for (let step = it.next(); !step.done; step = it.next()) obj[step.value[0]] = step.value[1]
    return obj
  }
}

if (typeof (Array.prototype as any).flat === 'undefined') {
  ;(Array.prototype as any).flat = function flat(depth = 1): any[] {
    const out: any[] = []
    const walk = (arr: any[], d: number) => {
      for (const v of arr) {
        if (Array.isArray(v) && d > 0) walk(v, d - 1)
        else out.push(v)
      }
    }
    walk(this, depth)
    return out
  }
}

if (typeof (Array.prototype as any).flatMap === 'undefined') {
  ;(Array.prototype as any).flatMap = function flatMap(fn: (v: any, i: number, a: any[]) => any) {
    return (Array.prototype as any).flat.call(this.map(fn), 1)
  }
}

if (typeof (String.prototype as any).matchAll === 'undefined') {
  ;(String.prototype as any).matchAll = function matchAll(regexp: RegExp) {
    const re = new RegExp(regexp.source, regexp.flags.includes('g') ? regexp.flags : regexp.flags + 'g')
    const out: RegExpExecArray[] = []
    let m: RegExpExecArray | null
    while ((m = re.exec(String(this)))) out.push(m)
    return out[Symbol.iterator]()
  }
}

if (typeof (String.prototype as any).replaceAll === 'undefined') {
  ;(String.prototype as any).replaceAll = function replaceAll(search: string | RegExp, replacement: string) {
    if (search instanceof RegExp) return String(this).replace(new RegExp(search.source, search.flags.includes('g') ? search.flags : search.flags + 'g'), replacement)
    return String(this).split(search).join(replacement)
  }
}

if (typeof (globalThis as any).structuredClone === 'undefined') {
  ;(globalThis as any).structuredClone = (value: any) => JSON.parse(JSON.stringify(value))
}

// RNW and some dependencies call `Element.prototype.replaceChildren` and
// `Node.prototype.isConnected`; both are missing from EdgeHTML 15.
if (typeof (Element.prototype as any).replaceChildren === 'undefined') {
  ;(Element.prototype as any).replaceChildren = function replaceChildren(...nodes: any[]) {
    while (this.firstChild) this.removeChild(this.firstChild)
    for (const node of nodes) this.appendChild(typeof node === 'string' ? document.createTextNode(node) : node)
  }
}
// NOTE: `isConnected` is an accessor on Node.prototype in modern engines, so
// reading it through the prototype throws "Illegal invocation". Check for the
// property descriptor instead.
if (typeof Object.getOwnPropertyDescriptor(Node.prototype, 'isConnected') === 'undefined') {
  Object.defineProperty(Node.prototype, 'isConnected', {
    configurable: true,
    get(this: Node) {
      let node: Node | null = this
      while (node) {
        if (node === document) return true
        node = node.parentNode
      }
      return false
    },
  })
}

// EdgeHTML 15 lacks ResizeObserver. RNW uses it only in a few optional places;
// a no-op fallback is enough to prevent import-time crashes.
if (typeof w.ResizeObserver === 'undefined') {
  w.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

// `crypto.randomUUID` is used for local ids; EdgeHTML only has getRandomValues.
if (typeof w.crypto !== 'undefined' && typeof w.crypto.randomUUID === 'undefined') {
  w.crypto.randomUUID = () => {
    const b = new Uint8Array(16)
    w.crypto.getRandomValues(b)
    b[6] = (b[6] & 0x0f) | 0x40
    b[8] = (b[8] & 0x3f) | 0x80
    const h = Array.prototype.map.call(b, (x: number) => ('0' + x.toString(16)).slice(-2)).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  }
}

export {}
