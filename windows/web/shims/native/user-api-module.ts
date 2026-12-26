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
  return {
    loadScript(info: any) {
      try {
        if (!info || typeof info !== 'object' || typeof info.script !== 'string') {
          emitInitFailed('Missing required parameter init info')
          return
        }
        const target = getRuntime()
        if (!target) return
        target.loadScript({
          id: String(info.id ?? ''),
          name: String(info.name ?? ''),
          description: String(info.description ?? ''),
          version: String(info.version ?? ''),
          author: String(info.author ?? ''),
          homepage: String(info.homepage ?? ''),
          script: info.script,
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
