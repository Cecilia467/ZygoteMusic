// Web/UWP alias target for `react-native-background-timer`.
//
// Maps the native foreground-service timer API onto page timers. The
// implementation lives in ./player/background-timer.mjs (owned and tested by
// the player engine; see ./player/README.md):
//   - numeric, truthy timer ids (the app stores them as `number | null` and
//     tests `if (timer)`),
//   - setTimeout / clearTimeout / setInterval / clearInterval,
//   - runBackgroundTimer / stopBackgroundTimer / start / stop /
//     backgroundClockMethod for API parity with the native package,
//   - drift-corrected intervals and a visibility/focus catch-up so throttled
//     background timers fire immediately when the page becomes visible again.
import BackgroundTimer from './player/background-timer.mjs'

export default BackgroundTimer
