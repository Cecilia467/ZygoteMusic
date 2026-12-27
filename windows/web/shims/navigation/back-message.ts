// Pure helpers for the navigation runtime's back-press handling (audit S-18/S-24).
//
// Extracted from runtime.tsx so the security/behaviour rules can be unit-tested
// in Node without a DOM or React Native.

/** Message payloads accepted as a "go back" request. */
export function isBackMessage(data: any): boolean {
  if (data == null) return false
  if (typeof data === 'string') {
    return data === 'zygote:back' || data === 'back' || data === 'goBack'
  }
  if (typeof data === 'object') {
    if (data.type === 'zygote:back' || data.type === 'back') return true
    if (data.type === 'zygote:nav' && (data.action === 'back' || data.action === 'goBack')) return true
  }
  return false
}

export interface BackMessageEventLike {
  source?: any
  origin?: string
}

/**
 * Only the app's own window may drive navigation back through window.message.
 * Arbitrary embedded iframes (including the user-script iframe fallback) can
 * postMessage to the parent, so `parent.postMessage('back', '*')` from a child
 * must not pop screens or dismiss dialogs (audit S-18). The UWP shell calls
 * `window.__ZYGOTE_NAV__.goBack()` directly, so it is unaffected.
 */
export function isTrustedBackMessage(event: BackMessageEventLike | null | undefined, win: any): boolean {
  if (!event || !win) return false
  // Same-window messages have `source === window`; anything from an iframe or
  // another window is rejected regardless of origin.
  if (event.source !== win) return false
  const origin = event.origin
  let ownOrigin = ''
  try { ownOrigin = (win.location && win.location.origin) || '' } catch {}
  // Opaque origins report "null" (file:// / ms-appx-web); those are accepted
  // only from the same window. Real origins must match the app's own origin.
  if (origin && origin !== 'null' && ownOrigin && ownOrigin !== 'null' && origin !== ownOrigin) return false
  return true
}

export interface EscapeKeyEventLike {
  key?: string
  keyCode?: number
  defaultPrevented?: boolean
  preventDefault(): void
}

export interface EscapeContext {
  /** Synchronously dispatch BackHandler listeners; true when one consumed the press. */
  dispatchBackHandler(): boolean
  /** True when a navigation layer (overlay / modal / stack pop / pending exit) exists. */
  hasNavLayer(): boolean
  /** Continue the back action without dispatching BackHandler listeners again. */
  goBackWithoutDispatch(): void
}

/**
 * Decide how an Escape keydown is handled (audit S-24).
 *  - BackHandler listeners get first refusal (open drawer, AlertDialog, Home
 *    sub-page → parent page). If one consumes the press, preventDefault and stop.
 *  - Otherwise only preventDefault when a navigation layer will handle it.
 *    On the root page nothing is prevented, so the host WebView can handle Esc.
 * Returns true when the key press was consumed. Listeners are dispatched at
 * most once: the caller's `goBackWithoutDispatch` skips the dispatcher.
 */
export function handleEscapeKey(event: EscapeKeyEventLike | null | undefined, ctx: EscapeContext): boolean {
  if (!event || event.defaultPrevented) return false
  const key = event.key
  if (key !== 'Escape' && key !== 'Esc' && event.keyCode !== 27) return false
  if (ctx.dispatchBackHandler()) {
    event.preventDefault()
    return true
  }
  if (!ctx.hasNavLayer()) return false
  event.preventDefault()
  ctx.goBackWithoutDispatch()
  return true
}
