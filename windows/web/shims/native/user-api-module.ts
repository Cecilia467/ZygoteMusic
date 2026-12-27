// JS implementation of Android's UserApiModule (QuickJS script host).
//
// The actual sandboxed user-script runtime lives in windows/web/runtime/user-api
// (owned by the userapi specialist). This module is the NativeModules adapter:
// it forwards the app's calls to the runtime and re-emits runtime events on
// RNW's DeviceEventEmitter as 'api-action', exactly like the Android
// JsHandler/UtilsEvent did. src/utils/nativeModules/userApi.ts listens with
// `new NativeEventEmitter(UserApiModule).addListener('api-action', ...)`.
//
// Event payload shapes (identical to Android, forwarded unchanged):
//   { action: 'init'|'request'|'cancelRequest'|'response'|'showUpdateAlert', data: '<raw JSON string>' }
//   { action: 'log', type: 'log'|'info'|'warn'|'error', log: string }
//   { action: 'init', errorMessage: string, data: '{"info":null,"status":false,...}' }  (load failure)

import { DeviceEventEmitter } from 'react-native'
import { createUserApiRuntime, type UserApiRuntime } from '../../runtime/user-api/index.ts'

export interface UserApiModuleShape {
  loadScript: (info: any) => void
  sendAction: (action: string, data: string) => void
  destroy: () => void
  addListener: (eventName: string) => void
  removeListeners: (count: number) => void
}

type EmitFn = (payload: any) => void

let externalEmitter: EmitFn | null = null

/**
 * Deliver an 'api-action' payload to the app. Forwards the payload unchanged:
 * userApi.ts parses `data` strings and merges `loadScriptInfo` itself.
 */
export function emitUserApiAction(payload: any): void {
  if (externalEmitter) {
    externalEmitter(payload)
    return
  }
  try {
    DeviceEventEmitter.emit('api-action', payload)
  } catch (err) {
    // Never let a listener error escape into the sandbox message loop.
    setTimeout(() => { throw err }, 0)
  }
}

let babelPromise: Promise<any> | null = null

const loadBabelStandalone = (): Promise<any> => {
  const g: any = globalThis as any
  if (g.Babel && typeof g.Babel.transform === 'function') return Promise.resolve(g.Babel)
  if (babelPromise) return babelPromise
  babelPromise = new Promise((resolve, reject) => {
    try {
      const doc = g.document
      if (!doc) { reject(new Error('no document')); return }
      const existing = doc.getElementById('zygote-babel-standalone') as HTMLScriptElement | null
      const script = existing || doc.createElement('script')
      script.id = 'zygote-babel-standalone'
      script.src = './vendor/babel.min.js'
      script.async = true
      const done = () => {
        if (g.Babel && typeof g.Babel.transform === 'function') resolve(g.Babel)
        else reject(new Error('Babel global missing'))
      }
      script.onload = done
      script.onerror = () => {
        // Drop the failed <script> so a later loadScript() can retry instead of
        // reusing a dead element that will never fire load/error again.
        try { script.onload = null; script.onerror = null; if (script.parentNode) script.parentNode.removeChild(script) } catch {}
        reject(new Error('failed to load vendor/babel.min.js'))
      }
      if (!existing) (doc.head || doc.documentElement).appendChild(script)
    } catch (err) { reject(err) }
  })
  babelPromise.catch(() => { babelPromise = null })
  return babelPromise
}

/** Downlevel a user source script to syntax EdgeHTML 15/18 can parse. */
export async function transpileForEdgeHtml(source: string): Promise<string> {
  try {
    const Babel = await loadBabelStandalone()
    const out = Babel.transform(source, {
      // IE11 target: downlevels for...of / arrow / const / optional chaining so the
      // oldest EdgeHTML (Win10 Mobile 15063) can execute community sources too.
      presets: [['env', { targets: { ie: '11' }, modules: false }]],
      sourceType: 'script',
      compact: false,
      comments: true,
    })
    return typeof out?.code === 'string' ? out.code : source
  } catch {
    return source
  }
}

/**
 * True when the sandbox will run the user script in the embedded QuickJS
 * (WebAssembly) engine instead of the legacy eval engine.
 *
 * EdgeHTML 16+/18 (Windows 10 desktop UWP) has WebAssembly, so QuickJS runs
 * the untouched source natively — modern syntax and built-ins included, no
 * Babel needed. EdgeHTML 15 (Windows 10 Mobile 1703) has no WebAssembly; the
 * sandbox falls back to eval and the script must be downleveled with Babel.
 */
export function canUseQuickJSEngine(): boolean {
  try {
    const g: any = globalThis as any
    return typeof g.WebAssembly === 'object' && g.WebAssembly !== null && typeof g.WebAssembly.instantiate === 'function'
  } catch {
    return false
  }
}

/** Test / host seam: replace the event sink (pass null to restore DeviceEventEmitter). */
export function setUserApiEmitter(emitter: EmitFn | null): void {
  externalEmitter = emitter
}

function emitInitFailed(message: string): void {
  // Same two events as Android JsHandler.sendInitFailedEvent + sendLogEvent.
  emitUserApiAction({
    action: 'init',
    errorMessage: message,
    data: JSON.stringify({ info: null, status: false, errorMessage: 'Create JavaScript Env Failed' }),
  })
  emitUserApiAction({ action: 'log', type: 'error', log: message })
}

let runtime: UserApiRuntime | null = null

function getRuntime(): UserApiRuntime | null {
  if (runtime) return runtime
  try {
    runtime = createUserApiRuntime({ emit: emitUserApiAction })
    return runtime
  } catch (err: any) {
    const message = 'Failed to create user API runtime: ' + String(err?.message ?? err)
    emitInitFailed(message)
    return null
  }
}

/** Build the UserApiModule object without installing it (used by tests). */
export function createUserApiModule(): UserApiModuleShape {
  let loadSeq = 0
  return {
    loadScript(info: any) {
      try {
        if (!info || typeof info !== 'object' || typeof info.script !== 'string') {
          emitInitFailed('Missing required parameter init info')
          return
        }
        const target = getRuntime()
        if (!target) return
        const seq = ++loadSeq
        const payload = {
          id: String(info.id ?? ''),
          name: String(info.name ?? ''),
          description: String(info.description ?? ''),
          version: String(info.version ?? ''),
          author: String(info.author ?? ''),
          homepage: String(info.homepage ?? ''),
          script: info.script,
        }
        if (typeof document === 'undefined' || canUseQuickJSEngine()) {
          // Node tests / non-DOM hosts, and EdgeHTML 16+/18 where the sandbox
          // runs QuickJS: pass the original source through untouched.
          target.loadScript(payload)
          return
        }
        // Legacy fallback (EdgeHTML 15 / Windows 10 Mobile 1703, no
        // WebAssembly): the sandbox will eval the script on Chakra, which
        // lacks optional chaining, nullish coalescing and other modern syntax
        // that community LX sources commonly use. Load the local Babel
        // standalone lazily and downlevel only what the old engine cannot
        // parse; modern browsers, Node and the QuickJS path are unaffected.
        void transpileForEdgeHtml(payload.script).then((script) => {
          if (seq !== loadSeq) return
          const current = getRuntime()
          if (!current || current !== target) return
          target.loadScript({ ...payload, script })
        }).catch((err: any) => {
          if (seq !== loadSeq) return
          // Let the sandbox report the original syntax error when transpiling fails.
          emitUserApiAction({ action: 'log', type: 'warn', log: 'user script transpile failed: ' + String(err?.message ?? err) })
          try { target.loadScript(payload) } catch {}
        })
      } catch (err: any) {
        emitInitFailed(String(err?.message ?? err))
      }
    },
    sendAction(action: string, data: string) {
      // Android: sendAction is ignored when no script thread is running.
      if (!runtime) return
      try {
        runtime.sendAction(action, data)
      } catch (err: any) {
        emitUserApiAction({ action: 'log', type: 'error', log: 'sendAction failed: ' + String(err?.message ?? err) })
      }
    },
    destroy() {
      loadSeq++
      if (!runtime) return
      try {
        runtime.destroy()
      } catch {}
      runtime = null
    },
    // NativeEventEmitter on web calls these when listener counts change.
    addListener(_eventName: string) {},
    removeListeners(_count: number) {},
  }
}

export function installUserApiModule(NativeModules: Record<string, any>): void {
  NativeModules.UserApiModule = createUserApiModule()
}
