// Web/UWP entry point. Keep this file thin: all app behavior lives in src/.
// Globals that React Native provides natively are installed before any app
// module is evaluated.
import './polyfills'
// EdgeHTML 15/18 runtime shims (CSS.escape, MediaQueryList.addEventListener,
// ResizeObserver fallback, display:contents theme wrapper, gap row detection,
// derived color-mix tints). Must run before react-native-web/uniwind load.
import './legacy/polyfills-legacy'
// Importing the theme/Tailwind entry from the main chunk makes Vite emit a
// real <link rel="stylesheet"> in index.html. (It is also imported by the
// navigation chunk for Metro; CSS is deduplicated by Vite.)
import '../../global.css'

import { Buffer } from 'buffer'
import { NativeModules } from 'react-native-web'
import { installNativeModules } from './shims/native'
import { installLeadFallback } from './shims/native/lead-fallback'

// Metro apps get a global Buffer from the RN runtime; some dependencies and
// the Migu/TX music SDKs rely on it. Expose the npm `buffer` polyfill.
;(window as any).Buffer = Buffer
;(globalThis as any).Buffer = Buffer
// The app's event hub imports the common store before src/config/globalData
// has a chance to replace global.lx. Seed the one field read at module load so
// evaluation can proceed; globalData immediately overwrites the object.
;(window as any).lx = { fontSize: 1 }

installNativeModules(NativeModules)
installLeadFallback(NativeModules)

// UWP only: expose the local-media metadata helpers for diagnostics and
// regression scenarios (read/write ID3v2 & FLAC tags through the bridge).
if ((window as any).__ZYGOTE_UWP__ && (window as any).__ZYGOTE_UWP__.platform === 'uwp') {
  void import('@/utils/localMediaMetadata').then((media) => {
    ;(window as any).__ZYGOTE_MEDIA_API__ = media
  }).catch(() => {})
}

// Dynamic import so module-level destructuring in app native-module wrappers
// observes the installed modules.
void import('@/app').catch((err: unknown) => {
  const error = err as Error
  const message = error?.stack ?? error?.message ?? String(err)
  console.error('[zygote] app boot failed', error)
  ;(window as any).__ZYGOTE_BOOT_ERROR__?.(message)
})

// The boot splash is removed once the navigation root has mounted.
const splashStart = Date.now()
const splashTimer = window.setInterval(() => {
  const nav = (window as any).__ZYGOTE_NAV__
  const root = document.getElementById('zygote-nav-root')
  if ((root && root.childElementCount > 0) || Date.now() - splashStart > 20000) {
    window.clearInterval(splashTimer)
    const splash = document.getElementById('boot-splash')
    if (splash) {
      splash.style.transition = 'opacity 180ms ease-out'
      splash.style.opacity = '0'
      window.setTimeout(() => { if (splash.parentNode) splash.parentNode.removeChild(splash) }, 200)
    }
    if (nav) (window as any).__ZYGOTE_READY__ = true
    const bootError = document.getElementById('boot-error')
    if (bootError) {
      bootError.style.display = 'none'
      bootError.textContent = ''
    }
  }
}, 60)
