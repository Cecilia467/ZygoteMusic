// Wire protocol shared by the JS client and the UWP host (windows/ZygoteUwp).
// See PROTOCOL.md for the full contract. Keep this file free of DOM access so
// it can be unit-tested with `node --test`.

export const PROTOCOL_VERSION = 1

/** Envelope sent JS -> native through window.external.notify (JSON string). */
export interface BridgeRequest {
  id: number
  method: string
  params?: Record<string, unknown>
}

/** Envelope sent native -> JS through window.__ZYGOTE_UWP_DISPATCH__(json). */
export interface BridgeSuccess {
  id: number
  ok: true
  result?: unknown
}

export interface BridgeFailure {
  id: number
  ok: false
  error: { code?: string, message?: string, data?: unknown }
}

export interface BridgeEvent {
  event: string
  payload?: unknown
}

export type BridgeResponse = BridgeSuccess | BridgeFailure

/** Host marker injected by the C# shell before any page script runs. */
export interface UwpHostInfo {
  version?: number
  platform?: string
  isMobile?: boolean
  isDesktop?: boolean
  host?: string
  capabilities?: string[]
}

export type ErrorCode =
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'NOT_FOUND'
  | 'PERMISSION_DENIED'
  | 'INVALID_ARGUMENT'
  | 'NOT_SUPPORTED'
  | 'IO_ERROR'
  | 'NETWORK_ERROR'
  | 'CANCELLED'
  | 'UNKNOWN'

/** Normalised bridge error. `code` is always one of ErrorCode. */
export class BridgeError extends Error {
  code: ErrorCode
  data: unknown

  constructor(code: ErrorCode, message: string, data?: unknown) {
    super(message || code)
    this.name = 'BridgeError'
    this.code = code
    this.data = data
    // Restore the prototype chain when transpiled to ES5-style classes.
    const proto = (BridgeError as any).prototype
    if (Object.setPrototypeOf) Object.setPrototypeOf(this, proto)
  }
}

const KNOWN_CODES: { [key: string]: ErrorCode } = {
  UNAVAILABLE: 'UNAVAILABLE',
  TIMEOUT: 'TIMEOUT',
  ABORTED: 'ABORTED',
  NOT_FOUND: 'NOT_FOUND',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
  NOT_SUPPORTED: 'NOT_SUPPORTED',
  IO_ERROR: 'IO_ERROR',
  NETWORK_ERROR: 'NETWORK_ERROR',
  CANCELLED: 'CANCELLED',
  CANCELED: 'CANCELLED',
  UNKNOWN: 'UNKNOWN',
  // C# BridgeException codes used by windows/ZygoteUwp/Bridge/*.cs
  EINVAL: 'INVALID_ARGUMENT',
  ENOSUCHMETHOD: 'NOT_SUPPORTED',
  ENOTSUP: 'NOT_SUPPORTED',
  ENOTFOUND: 'NOT_FOUND',
  ENOENT: 'NOT_FOUND',
  EACCES: 'PERMISSION_DENIED',
  EPERM: 'PERMISSION_DENIED',
  ECANCELED: 'CANCELLED',
  ECANCELLED: 'CANCELLED',
  ETIMEDOUT: 'TIMEOUT',
  EIO: 'IO_ERROR',
  ENETWORK: 'NETWORK_ERROR',
  EINTERNAL: 'UNKNOWN',
  ECLIPBOARD: 'UNKNOWN',
  ESHARE: 'UNKNOWN',
  ENOTIFY: 'UNKNOWN',
  ESECURE: 'UNKNOWN',
}

export function normalizeErrorCode(code: unknown): ErrorCode {
  if (typeof code !== 'string') return 'UNKNOWN'
  const upper = code.toUpperCase()
  return KNOWN_CODES[upper] || 'UNKNOWN'
}

/** True for a native->JS response envelope (has numeric id and boolean ok). */
export function isResponseEnvelope(value: unknown): value is BridgeResponse {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.id === 'number' && typeof v.ok === 'boolean'
}

/** True for a native->JS event envelope. */
export function isEventEnvelope(value: unknown): value is BridgeEvent {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.event === 'string' && typeof v.id !== 'number'
}

/** Parse a raw dispatch argument (string JSON or already-decoded object). */
export function parseIncoming(raw: unknown): BridgeResponse | BridgeEvent | null {
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (isResponseEnvelope(value) || isEventEnvelope(value)) return value
  return null
}

/**
 * Safe JSON serialisation for outgoing requests. `undefined` fields are
 * dropped, functions/symbols are ignored (JSON semantics), circular values
 * throw a BridgeError instead of a raw TypeError.
 */
export function serializeRequest(request: BridgeRequest): string {
  try {
    return JSON.stringify(request)
  } catch (err) {
    throw new BridgeError('INVALID_ARGUMENT', 'Bridge request is not serialisable: ' + String((err as Error)?.message ?? err))
  }
}

/** Native event names emitted by the UWP host. */
export const NATIVE_EVENTS = {
  windowResized: 'window.resized',
  windowVisibility: 'window.visibility',
  backPressed: 'back.pressed',
  themeChanged: 'theme.changed',
  downloadProgress: 'download.progress',
} as const
