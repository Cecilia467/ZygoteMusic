// Re-export the React Native Web surface plus the handful of Android/RN-only
// symbols used by a couple of app modules. Vite redirects only those modules
// here (see rnExtras plugin in vite.config.ts).
export * from 'react-native'

const TOAST_HOST_ID = 'zygote-web-toast-host'

function ensureToastHost(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null
  let host = document.getElementById(TOAST_HOST_ID)
  if (host) return host
  host = document.createElement('div')
  host.id = TOAST_HOST_ID
  host.setAttribute('aria-live', 'polite')
  host.style.cssText = 'position:fixed;left:0;right:0;top:0;bottom:0;pointer-events:none;z-index:2147483000;'
  document.body.appendChild(host)
  return host
}

function showWebToast(message: string, duration: number, gravity: number, offset: number) {
  const host = ensureToastHost()
  if (!host) return
  const node = document.createElement('div')
  node.textContent = String(message ?? '')
  const bottom = gravity === (ToastAndroid as any).BOTTOM ? Math.max(24, 70 + offset) : undefined
  const top = gravity === (ToastAndroid as any).TOP ? Math.max(24, offset) : undefined
  node.style.cssText = [
    'position:absolute',
    'left:50%',
    'transform:translateX(-50%)',
    'max-width:78%',
    'box-sizing:border-box',
    'padding:9px 16px',
    'border-radius:8px',
    'background:rgba(38,38,38,0.96)',
    'border:1px solid rgba(255,255,255,0.14)',
    'color:#f4f4f4',
    'font-size:13px',
    'line-height:18px',
    'text-align:center',
    'white-space:pre-wrap',
    'word-break:break-word',
    'box-shadow:0 6px 24px rgba(0,0,0,0.35)',
    'opacity:0',
    'transition:opacity 150ms ease-out',
    gravity === (ToastAndroid as any).CENTER ? 'top:50%' : '',
    gravity === (ToastAndroid as any).CENTER ? 'margin-top:-18px' : '',
    top != null ? `top:${top}px` : '',
    bottom != null ? `bottom:${bottom}px` : '',
  ].filter(Boolean).join(';')
  host.appendChild(node)
  window.setTimeout(() => { node.style.opacity = '1' }, 10)
  window.setTimeout(() => {
    node.style.opacity = '0'
    window.setTimeout(() => { if (node.parentNode) node.parentNode.removeChild(node) }, 180)
  }, Math.max(600, duration))
}

const TOAST_SHORT = 1800
const TOAST_LONG = 3200

/** Drop-in replacement for React Native's Android ToastAndroid. */
export const ToastAndroid = {
  SHORT: TOAST_SHORT,
  LONG: TOAST_LONG,
  TOP: 48,
  BOTTOM: 80,
  CENTER: 17,
  show(message: string, duration = TOAST_SHORT) {
    showWebToast(message, duration, this.BOTTOM, 0)
  },
  showWithGravity(message: string, duration = TOAST_SHORT, gravity = 80) {
    showWebToast(message, duration, gravity, 0)
  },
  showWithGravityAndOffset(message: string, duration = TOAST_SHORT, gravity = 80, _xOffset = 0, yOffset = 0) {
    showWebToast(message, duration, gravity, yOffset)
  },
}
