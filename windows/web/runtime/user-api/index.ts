// Browser entry for the LX user-script runtime.
//
// Imported by windows/web/shims/native/user-api-module.ts:
//
//   import { createUserApiRuntime } from '@web/runtime/user-api'
//   const runtime = createUserApiRuntime({ emit: emitUserApiAction })
//   runtime.loadScript(info) / runtime.sendAction(action, jsonString) / runtime.destroy()
//
// `emit` receives the same payload objects Android's JsHandler sends on the
// 'api-action' event:
//   { action: 'init' | 'request' | 'cancelRequest' | 'response' | 'showUpdateAlert', data: '<raw JSON string>' }
//   { action: 'log', type: 'log' | 'info' | 'warn' | 'error', log: string }
//   { action: 'init', errorMessage: string, data: '{ "info": null, "status": false, ... }' } (then a log event)
//
// The sandbox source is a self-contained classic script assembled at build
// time by ./assemble.mjs (vendor preload + pure-JS crypto + bootstrap) and
// embedded here as a raw string, so Vite needs no extra plugin or config.
// Nothing is spawned until loadScript() is called.
import rawSandboxSource from './generated/sandbox-source.generated.cjs?raw'
import { createUserApiRuntime as createControllerRuntime } from './controller.mjs'

export interface UserApiScriptInfo {
  id: string
  name: string
  description?: string
  version?: string
  author?: string
  homepage?: string
  /** Raw source of the imported LX user script. */
  script: string
}

export type UserApiLogType = 'log' | 'info' | 'warn' | 'error'

/** A nativeCall emitted by the preload (init/request/cancelRequest/response/showUpdateAlert). */
export interface UserApiActionEvent {
  action: 'init' | 'request' | 'cancelRequest' | 'response' | 'showUpdateAlert' | string
  /** Raw JSON string produced by the preload's nativeCall(); userApi.ts JSON.parses it. */
  data: string | null
}

/** A console.* call or an uncaught error from user code. */
export interface UserApiLogEvent {
  action: 'log'
  type: UserApiLogType | string
  log: string
}

/** Emitted (followed by a log event) when the script cannot be loaded. */
export interface UserApiInitFailedEvent {
  action: 'init'
  errorMessage: string
  data: string
}

export type UserApiActionPayload = UserApiActionEvent | UserApiLogEvent | UserApiInitFailedEvent

export type UserApiTransportKind = 'worker' | 'iframe'

export interface UserApiRuntimeOptions {
  /** Delivers an 'api-action' payload to the app (forward unchanged to listeners). */
  emit: (payload: UserApiActionPayload) => void
  /**
   * 'auto' (default) tries a Blob-URL Web Worker first and falls back to a
   * sandbox="allow-scripts" opaque-origin iframe when the Worker cannot start
   * or does not complete the handshake. 'worker' / 'iframe' force one
   * transport (used by tests).
   */
  transport?: 'auto' | UserApiTransportKind
  /** How long to wait for the sandbox 'ready' handshake before failing/falling back. */
  handshakeTimeoutMs?: number
  /** Test seam: build the Worker-like object from the sandbox source. */
  createWorker?: (source: string) => unknown
}

export interface UserApiRuntime {
  /** Start (or replace) the sandbox with the given user script. Never throws. */
  loadScript: (info: UserApiScriptInfo) => void
  /** Forward an app -> script native call ('response' / 'request'); data is a raw JSON string. */
  sendAction: (action: string, dataString: string) => void
  /** Terminate the sandbox; late messages and timers are ignored. */
  destroy: () => void
  /** 'worker' | 'iframe' while a sandbox is alive, otherwise null (diagnostics/tests). */
  getActiveTransport: () => UserApiTransportKind | null
}

/**
 * Create a user-script runtime bound to the assembled sandbox. Lazily starts
 * the sandbox only when loadScript() is called.
 */
export function createUserApiRuntime(options: UserApiRuntimeOptions): UserApiRuntime {
  return createControllerRuntime({
    workerSource: rawSandboxSource,
    sandboxSource: rawSandboxSource,
    ...options,
  }) as UserApiRuntime
}

export default createUserApiRuntime
