// Global shims installed before the app is imported. React Native's runtime
// provides a handful of globals that are missing or different in EdgeHTML 15;
// polyfills.ts covers most of them, this module makes sure app-facing aliases
// exist even if a browser lacks them.
import { bytesToBase64, base64ToBytes, bytesToBinaryString } from '@web/bridge/codec'

export function installGlobalShims(_NativeModules: Record<string, any>): void {
  const g = globalThis as any
  const w = typeof window !== 'undefined' ? window as any : g

  if (typeof g.setImmediate === 'undefined') {
    g.setImmediate = (fn: (...args: any[]) => void, ...args: any[]) => setTimeout(() => fn(...args), 0)
    g.clearImmediate = (id: any) => clearTimeout(id)
  }

  if (typeof g.requestAnimationFrame === 'undefined') {
    g.requestAnimationFrame = (fn: (time: number) => void) => setTimeout(() => fn(Date.now()), 16) as any
    g.cancelAnimationFrame = (id: any) => clearTimeout(id)
  }

  if (typeof g.performance === 'undefined') {
    g.performance = { now: () => Date.now() }
  }

  if (typeof w.atob === 'undefined') {
    w.atob = (input: string) => bytesToBinaryString(base64ToBytes(String(input)))
  }
  if (typeof w.btoa === 'undefined') {
    w.btoa = (input: string) => bytesToBase64(Array.from(String(input), c => c.charCodeAt(0) & 0xFF))
  }

  // React Native exposes `global.__DEV__`; Vite replaces direct references at
  // build time, but some third-party code reads it dynamically.
  if (typeof g.__DEV__ === 'undefined') g.__DEV__ = false

  // Some app call sites pass RN-style boolean/`null` cache hints
  // (`cache: null`, `cache: false`) that the browser Fetch API rejects with a
  // TypeError. Normalize them to a valid RequestCache value (or omit) so the
  // same request code works in Chromium and EdgeHTML.
  if (typeof w.fetch === 'function' && !w.__ZYGOTE_FETCH_NORMALIZED__) {
    const originalFetch = w.fetch.bind(w)
    const validCache = ['default', 'no-store', 'reload', 'no-cache', 'force-cache', 'only-if-cached']
    w.fetch = (input: any, init?: any) => {
      if (init && typeof init === 'object' && 'cache' in init) {
        const next = { ...init }
        if (typeof next.cache !== 'string' || validCache.indexOf(next.cache) < 0) delete next.cache
        return originalFetch(input, next)
      }
      return originalFetch(input, init)
    }
    w.__ZYGOTE_FETCH_NORMALIZED__ = true
  }

  // Minimal `crypto.getRandomValues` for old EdgeHTML builds where only
  // `msCrypto` is available.
  if (typeof w.crypto === 'undefined' || typeof w.crypto.getRandomValues !== 'function') {
    const source = w.msCrypto || w.crypto || {}
    if (typeof source.getRandomValues === 'function') {
      w.crypto = source
    } else {
      w.crypto = {
        getRandomValues<T extends ArrayBufferView>(array: T): T {
          const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
          for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
          return array
        },
      }
    }
  }
}
