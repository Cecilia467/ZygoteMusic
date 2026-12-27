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
import { installBootWatchdog } from './boot-watchdog'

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

// The boot splash is removed only once the app has really booted: the
// navigation root is mounted, the nav bridge exists and no boot error was
// collected. A bare timeout must never be treated as success — doing so used
// to hide the error overlay and leave a blank window (audit S-08). Release
// builds do not write zygote.log, so a timeout is also forwarded to the native
// bridge log for diagnostics.
installBootWatchdog(window as any, document, {
  onTimeout: (message) => {
    void import('./bridge').then(({ bridge }) => {
      if (!bridge.available) return
      return bridge.log.write('[zygote] boot timeout: ' + message, 'error')
    }).catch(() => {})
  },
})
