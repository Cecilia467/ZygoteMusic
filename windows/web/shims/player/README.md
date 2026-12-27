# Player engine shims (web / UWP WebView)

Browser-compatible replacement for the playback stack used by Zygote Music's
React Native app. `src/` is untouched: the Android build keeps using the real
`react-native-track-player` fork (v2.1.2 + Zygote patches), the real
`react-native-background-timer` and the real `LyricModule`. The Vite web build
aliases those imports here.

Owner: player-engine (`task-2`). Everything under `windows/web/shims/player/**`,
`windows/web/shims/react-native-track-player.ts`,
`windows/web/shims/react-native-background-timer.ts` and
`windows/web/tests/player*` belongs to this scope.

## Files

| File | Purpose |
| --- | --- |
| `shims/react-native-track-player.ts` | Alias target for `react-native-track-player`. Thin re-export of `player/engine.mjs` (default `TrackPlayer` + named `State`, `Event`, `Capability`, `RepeatMode`, `TrackType`, `PitchAlgorithm`, `RatingType`, `createTrackPlayer`). |
| `shims/react-native-background-timer.ts` | Alias target for `react-native-background-timer`. Re-exports `player/background-timer.mjs`. |
| `shims/player/lyricDesktop.ts` | Alias target for `@/utils/nativeModules/lyricDesktop`. Re-exports `player/lyric-desktop.mjs`. |
| `player/engine.mjs` | The playback engine: one `HTMLAudioElement` wrapped in the fork's queue/playback state machine, its event emitter, Media Session glue and the optional UWP bridge. Plain ESM `.mjs` so Node's test runner imports it without a TypeScript loader. |
| `player/constants.mjs` | `State`, `Event`, `Capability`, `RepeatMode`, `TrackType`, `PitchAlgorithm`, `RatingType`, `IOSCategory*`. Numeric values match the fork's Android `getConstants()`. |
| `player/emitter.mjs` | Small event emitter; `addEventListener` returns `{ remove() }` like RN's `NativeEventEmitter`. |
| `player/media-session.mjs` | Optional `navigator.mediaSession` integration (fully feature-detected and try/catch guarded). |
| `player/background-timer.mjs` | `react-native-background-timer` replacement over page timers. |
| `player/lyric-desktop.mjs` | Desktop lyric native-module replacement (no-op without a UWP bridge). |
| `player/testing/fake-audio.mjs` | Deterministic `HTMLAudioElement` double used only by the Node tests. Never imported by the app. |
| `tests/player-engine.test.mjs` | 50 unit tests for the engine over `FakeAudio`. |
| `tests/player-service-flow.test.mjs` | 7 end-to-end tests driving the engine through a verbatim mirror of `src/plugins/player/service.ts` + `playList.ts` + `core/player/player.ts`. |
| `tests/player-media-url.test.mjs` | 18 tests for local-media URL resolution (`temp:/local:/pick:/file:` paths) via the host resolver hooks: happy path, failures, timeout, stale generations, pause/stop/destroy during the read, seek while resolving, blob-URL release. |
| `tests/player-timers.test.mjs` | 10 tests for the background timer (fake scheduler + real timers). |
| `tests/player-lyric-desktop.test.mjs` | 5 tests for the desktop lyric shim and bridge. |
| `tests/player-alias-shims.test.mjs` | Loads the three `.ts` alias targets in Node and boots the default singleton from a global `Audio` constructor. |
| `tests/player-browser-smoke.mjs` | Optional real-browser probe (headless Edge + real `HTMLAudioElement` + generated WAV data URIs). Scenario 1: direct remote/data source, seek, end→placeholder, bridge, Media Session. Scenario 2: a `temp:/...` local track resolved by fake host hooks into a real `blob:` URL (with simulated read latency) playing over real audio. Not part of `node --test`. |

## Integration (already wired in `windows/web/vite.config.ts`)

```ts
{ find: /^react-native-track-player$/, replacement: path.resolve(shims, 'react-native-track-player.ts') },
{ find: /^react-native-background-timer$/, replacement: path.resolve(shims, 'react-native-background-timer.ts') },
{ find: /^@\/utils\/nativeModules\/lyricDesktop$/, replacement: path.resolve(shims, 'player/lyricDesktop.ts') },
```

No globals have to be installed before importing the shims. `new Audio()` is
created lazily by `TrackPlayer.setupPlayer()`. The only host requirement is a
global `Audio` constructor (browser / WebView) or `createTrackPlayer({ audio })`
for custom hosts/tests. No `window`/`document` access is required for playback;
`navigator.mediaSession` is optional.

`@/config`'s `defaultUrl` (`@/resources/medias/Silence02s.mp3`) must resolve to a
playable URL string. Vite emits it as `assets/Silence02s.mp3`
(`assetsInlineLimit: 0`); the shim also unwraps `{ uri | default | href }` asset
objects. This file is the **end-placeholder** track the app appends after every
real track — see "Fork-specific behaviour" below.

> **Asset-URL note (verified in headless Edge).** With the current config
> (`base: './'`, single classic `<script src="./assets/app.js">`), Vite emits
> `new URL("Silence02s.mp3", document.currentScript && … || document.baseURI)`.
> Because `playList.ts`'s module initialisation reads `defaultUrl` while
> `app.js` is still executing, `document.currentScript.src` is
> `…/assets/app.js` and the URL resolves to `…/assets/Silence02s.mp3` — correct
> (probed at boot: `{input:"Silence02s.mp3", base:"http://127.0.0.1:5210/assets/app.js",
> href:"http://127.0.0.1:5210/assets/Silence02s.mp3"}`). If the bundle is later
> split into lazy chunks or `app.js` is switched to `type="module"`,
> `document.currentScript` becomes null and the URL would resolve against the
> page (`/Silence02s.mp3` → 404). The engine still completes the
> real→placeholder→next transition in that case (placeholder errors are
> suppressed and `playback-track-changed` is emitted before the placeholder
> loads), but the silence track would not actually play. Keep the single classic
> bundle or add a `renderBuiltUrl`/explicit asset URL for that file.

## What the app uses (and what is implemented)

`TrackPlayer` default export (all methods return Promises, exactly like the
fork's JS wrapper — `getState().then(...)` is used by `src/plugins/player/hook.ts`):

- General: `setupPlayer`, `destroy`, `registerPlaybackService`, `addEventListener`
- Queue: `add`, `remove`, `removeUpcomingTracks`, `skip`, `skipToNext`, `skipToPrevious`, `reset`
- Playback: `play`, `pause`, `stop`, `seekTo`, `setVolume`, `setRate`, `setRepeatMode`
- Control center / metadata: `updateOptions`, `updateMetadataForTrack`, `clearNowPlayingMetadata`, `updateNowPlayingMetadata`, `updateNowPlayingTitles`
- Getters (all Promise-returning): `getVolume`, `getRate`, `getTrack`, `getQueue`, `getCurrentTrack`, `getDuration`, `getBufferedPosition`, `getPosition`, `getState`, `getRepeatMode`
- Cache: `isCached`, `getCacheSize`, `clearCache` — real on UWP via `__ZYGOTE_MEDIA_CACHE__` (`cache:/audio`, enabled when `player.cacheSize` MB > 0); pure browser has no hook and keeps `false`/`0`/no-op

Not present in this fork and not used by `src` (so not implemented): upstream
v3+/v4 names such as `PlaybackActiveTrackChanged`, `PlaybackProgressUpdated`,
`getActiveTrack`, `getProgress`, `retry`, `setPlayWhenReady`, `usePlaybackState`
React hooks, etc. The fork's `Event` enum has no progress event; `hook.ts`
polls `getPosition/getDuration/getBufferedPosition`. `registerPlaybackService`
is implemented for completeness but the app calls its own service module
directly (`src/core/init/index.ts` → `@/plugins/player/service`).

Constants: `State` (`None=0, Stopped=1, Ready=2, Paused=2, Playing=3,
Buffering=6, Connecting=8` — the Android fork maps READY and PAUSED to the same
native constant), `Event`, `Capability` (Play/Pause/Stop/SeekTo/SkipToNext/
SkipToPrevious/...), `RepeatMode` (`Off=0, Track=1, Queue=2`), `TrackType`,
`PitchAlgorithm`, `RatingType`.

## Event contract (identical to the fork's Android side)

`addEventListener(event, listener)` returns `{ remove() }`. Listeners may be
registered before `setupPlayer()` (the app's service does exactly that).
Listener exceptions are logged and contained.

| Event | Payload |
| --- | --- |
| `playback-state` | `{ state: number }` (values above). Emitted only when the numeric state changes. |
| `playback-track-changed` | `{ track?: prevIndex, position: seconds, nextTrack?: nextIndex }`. `track` is omitted when the previous window is unknown (first load, or after `stop()`/`reset()`); `nextTrack` is omitted on natural queue end. |
| `playback-queue-ended` | `{ track?: lastIndex, position: seconds }` — emitted at natural end of the last queue item, after `playback-track-changed`. |
| `playback-error` | `{ code, message }` — `playback-source` (network / unsupported source), `playback-renderer` (decode), `playback`. Emitted before the state change to `None`. |
| `remote-play` / `remote-pause` / `remote-stop` / `remote-next` / `remote-previous` | `{}` — emitted by Media Session actions or the UWP bridge; the app service maps them to `play()/pause()/playNext()/playPrev()/exitApp('Remote Stop')`. |
| `remote-seek` | `{ position: seconds }` — service calls `app_event.setProgress(position)`. |
| `remote-duck`, `remote-jump-*`, `remote-set-rating`, `remote-like/dislike/bookmark`, `remote-play-id`, `remote-play-search`, `remote-skip`, `playback-metadata-received` | Defined in `Event` for parity; not emitted (native-only features). |

## Fork-specific behaviour reproduced by the engine

This is the part that makes `src/plugins/player/service.ts` and
`playList.ts` work unmodified. The source of truth was the fork's
`lib/trackPlayer.js` + `android/.../MusicManager.java`, `ExoPlayback.java`,
`LocalPlayback.java`, `MusicModule.java`.

1. **End-placeholder auto-advance (what triggers `playerEnded`).**
   `playList.ts` appends a second track `${trackKey}default` after every real
   track; its URL is `defaultUrl` (a short silence mp3). On Android, ExoPlayer
   auto-advances to that next queue item when the real track ends and
   `MusicManager.onTrackUpdate` emits `playback-track-changed`
   `{ track: prevIndex, position: prevDurationSeconds, nextTrack: placeholderIndex }`
   while the current index already points at the placeholder. The service's
   handler sees `trackId` ending in `//default`, `previousId` starting with the
   same `trackKey`, matching `musicId`, and emits `playerEnded` →
   `finishCurrentTrack()` → `playNext(true)` → the app fetches the next URL and
   loads a fresh `[real, placeholder]` pair.
   The engine reproduces this on the audio element's `ended` event: it updates
   `currentIndex` to the next item, emits `playback-track-changed` with
   `position` = finished track duration in seconds, then loads/plays the next
   item. It keeps `PLAYING` across a seamless advance (no state event); if the
   browser reports `waiting` for the next source it emits `Buffering` as usual.
2. **`stop()` emits `playback-state` `None` (0), not `Stopped`.**
   `ExoPlayback.stop()` → ExoPlayer `STATE_IDLE` → native `getState()` returns
   `STATE_NONE`. The current index is kept, position is rewound to 0, and the
   "last known window" is reset. `Stopped` (1) is only emitted at the natural
   end of the last queue item.
   `stop()` also marks the source as not prepared (`loadedIndex = null`), so a
   later `play()`/`seekTo()` reloads the current track (for a local file the
   resolver returns the cached blob URL) and reports `Buffering` again, like
   `LocalPlayback.prepare()` does after `stop()`.
3. **`setStop()` in `src/plugins/player/utils.ts`** relies on: after `stop()`,
   `getCurrentTrack()` still returns the real-track index; `getTrack(index+1)`
   returns the placeholder; then `skipToNext()` moves to the placeholder. Since
   `stop()` reset the last-known window, that skip emits
   `playback-track-changed` **without** `track`; the service ignores it. The
   app additionally guards with `stoppedTrackId` (the placeholder id) so the
   placeholder is never mistaken for a finished real track.
4. **`remove(indexes)`** never removes the current index, ignores invalid /
   duplicate indexes, removes the rest from highest index down and shifts
   `currentIndex` / loaded / last-known indexes so the same track stays
   current. No events. `playList.ts` uses it to drop all but the last two
   queue items.
5. **`add(tracks, insertBeforeIndex?)`** appends by default, inserts before an
   index otherwise (`-1`/omitted = end), rejects out-of-range with
   `index_out_of_bounds`, clones tracks (mutating returned tracks never
   corrupts the queue), resolves asset URL objects. Adding to an empty queue
   makes the first added item current (ExoPlayer behaviour) without loading or
   emitting. Inserting before the current item shifts `currentIndex`.
6. **`skip(index)`** rejects `index_out_of_bounds`; skipping to the current
   item restarts it without a track-changed event; otherwise it emits
   `playback-track-changed { track: lastKnownIndex?, position: playhead, nextTrack: index }`
   before the new source reports `Connecting` (paused load) or `Buffering`
   (play intent).
7. **`skipToNext()` / `skipToPrevious()`** reject `queue_exhausted` /
   `no_previous_track` when nothing is available under the current repeat mode;
   `RepeatMode.Track` restarts the current item, `RepeatMode.Queue` wraps.
8. **Repeat modes.** `Track`: natural end loops the same item without
   `playback-track-changed`/state events. `Queue`: natural end of the last item
   wraps to index 0 with a track-changed event. `Off` (the default; the app
   never changes it) advances to the next item and at the end emits
   `Stopped` → track-changed (no `nextTrack`) → `playback-queue-ended`.
9. **Durations.** `getDuration()` prefers `track.duration` when `> 0`, else the
   media element's duration, else `0` (seconds). `getPosition()` returns the
   pending seek target until the element confirms it, then `audio.currentTime`
   (never rejects, never NaN). `getBufferedPosition()` reads `audio.buffered`
   (range containing the playhead, else furthest end) and clamps to the
   duration so `useBufferProgress()` sees `buffered === duration` and stops
   polling.
10. **Errors.** Audio `error` events map to `playback-source` (network,
    unsupported source, missing URL), `playback-renderer` (decode) or
    `playback`; `MEDIA_ERR_ABORTED` is ignored; one `PlaybackError` per load
    (`play()` rejection and the element error event are de-duplicated).
    Order: `playback-error` → `playback-state` `None` → `playIntent` cleared.
    The app then retries the URL twice and, if it still fails, stops and
    schedules the next track. **Errors on the `...//default` placeholder are
    suppressed** (state settles to `Paused`) so a broken/missing placeholder
    asset can never trigger the app's URL-refresh loop or skip a real track.
11. **Pause/stop/reset/reset metadata.** `reset()` emits `None` (if needed)
    then `playback-track-changed { track: prevIndex?, position }`, clears the
    queue and detaches the source. `removeUpcomingTracks()` truncates after the
    current item. `updateMetadataForTrack(index, metadata)` merges into the
    queue item (unwrapping `artwork`), rejects `index_out_of_bounds`; when it
    targets the current track it updates now-playing metadata and the Media
    Session. `getTrack`/`getQueue` return shallow copies.
12. **After `destroy()`** the library-style guards apply: getters resolve to
    their "not setup" defaults (`None`, `0`, `[]`, `null`, `false`,
    `RepeatMode.Off`), mutators are inert, the element is paused/unloaded and
    listeners detached; `setupPlayer()` can be called again.

## Local media (`temp:` / `local:` / `pick:` / `file:` paths)

Local music and downloaded songs are queued with raw paths such as
`temp:/download/x.flac`, `local:/music/a.mp3` or `pick:<hex>:/song.mp3`, which
`HTMLAudioElement.src` cannot load. `windows/web/shims/native/playable-url.ts`
(installed by `shims/native/index.ts` during boot) exposes three hooks on
`window`:

- `__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__(url): boolean` — `false` for direct
  URLs (`http(s):`, `blob:`, `data:`, `ms-appx*`, `about:`), `true` for local
  paths.
- `__ZYGOTE_RESOLVE_MEDIA_URL__(url): Promise<string>` — reads the file (UWP:
  bridge `files.stat`/`files.read` chunks; browser: virtual FS) and returns a
  cached `blob:` object URL (LRU 5). Remote URLs resolve to themselves.
- `__ZYGOTE_RELEASE_MEDIA_URL__(url?): void` — revoke one cached object URL, or
  all of them when called without an argument.

`loadCurrent()` keeps its synchronous bookkeeping (`currentIndex`,
`lastKnownIndex`, `loadedIndex`, `loadedUrl` = raw path, `playback-track-changed`
and `Connecting`/`Buffering` state events) and only then awaits the resolver
before touching `audio.src`. Details:

- **Direct URLs / no hooks**: unchanged synchronous path (`audio.src = url`).
  A host without the hooks (plain Node, older build) keeps working; a raw local
  path then reaches the element as before.
- **While a local file is being read** (`pendingSource`): the raw path is never
  assigned to `audio.src`; the previous source is paused immediately (it must
  not keep playing or emit `ended`/`error`/progress for the new current track);
  `getPosition()` returns the pending seek target or `0`, `getDuration()` only
  the new track's declared `track.duration` (else `0`), `getBufferedPosition()`
  `0`; stale element events are ignored. Under play intent the state is
  `Buffering` (auto-advance to a local item also goes `Playing → Buffering`
  while the file is read); a paused load stays `Connecting` until metadata →
  `Paused`.
- **Resolution succeeds**: `audio.src = resolvedUrl` (blob:/data:), `load()`,
  volume/rate re-applied, then `play()` if there is play intent → `Playing`.
  The pending `seekTo()` target is applied once metadata is available. A
  `play()`/`skip(current)` call during the read never plays the old source.
- **Resolution fails / throws**: `PlaybackError { code: 'playback-source',
  message }` then state `None` (one per load attempt). `stop()`/`pause()`/
  `skip()`/`destroy()` during the read cancel the pending result via the load
  generation: a late resolution is ignored. A `play()` after a failed attempt
  is a fresh load attempt (the app's URL-refresh retry path re-reads the file).
  A failed local `...//default` placeholder is suppressed like any other
  placeholder error (settles to `Paused`, no `PlaybackError`).
- **Timeout**: `createTrackPlayer({ mediaUrlTimeoutMs })` defaults to 30000 ms
  (the first bridge-chunk read of a large FLAC on Windows 10 Mobile can take
  seconds); on timeout the load fails with `playback-source` ("Timed out
  resolving media URL: …"). `<= 0` disables the timeout.
- **Release**: `remove(indexes)` releases the cached blob URL of every removed
  local track that is no longer referenced by the remaining queue or the
  loaded source (remote URLs and caller-owned blob:/data: URLs are never
  released; `file://` paths are released under both the raw and normalized
  key the resolver stores). `reset()` and `destroy()` call the release hook
  without arguments to revoke all cached local media. If the release hook is
  absent these are no-ops.
- `isCached(url)` stays `false` for local paths (the resolver's LRU cache is
  private to the host); the app's `preloadNextMusic.ts` then checks the URL via
  `checkUrl`, which for local paths simply fails and refreshes the URL — no
  playback impact.
- Known trade-off: a local track is fully read into a `blob:` before playback
  starts (no range streaming from disk yet); a future UWP `ms-appdata`/local
  URL scheme could avoid the copy.

The Node tests inject fake hooks on `globalThis` (`tests/player-media-url.test.mjs`);
the real-browser probe runs a second scenario with fake hooks returning a real
`URL.createObjectURL` blob after 80 ms and asserts real audio plays it.

## State mapping over `HTMLAudioElement`

| Engine state | When |
| --- | --- |
| `None` (0) | initial, after `stop()`/`reset()`, after a reported error |
| `Connecting` (8) | a source is loading while there is no play intent (`skip`/`seekTo` while paused, or after `stop()`), until `loadedmetadata`/`canplay` → `Paused` |
| `Paused` (2) | ready but not playing; `pause()`; external/OS pause; after `ended` when the placeholder was paused; after a blocked autoplay |
| `Buffering` (6) | loading/starting with play intent; `waiting` while `Playing`; play intent flipping on while still `Connecting`; resumes to `Playing` on `playing` |
| `Playing` (3) | the element's `playing` event (and kept across a seamless auto-advance) |
| `Stopped` (1) | natural end of the last queue item (then track-changed + queue-ended) |

Other mappings: `seekTo(seconds)` stores the target until `readyState >= 1`
then sets `currentTime` (`seeked`/`timeupdate` clears the pending target);
`setVolume` stores the logical value and clamps `audio.volume` to `[0,1]`;
`setRate` sets `audio.playbackRate`/`defaultPlaybackRate` (invalid values
ignored, unsupported rates caught) and re-applies volume/rate after each load;
a `pause` event that we did not cause (and that is not a natural end) is
reported as `Paused` and clears play intent; `stalled` is ignored (it does not
mean playback stopped), `waiting` is what maps to `Buffering`.

### Autoplay policy (desktop WebView2 / browsers)

`HTMLAudioElement.play()` may reject with `NotAllowedError` when called without
a user gesture after an async URL fetch. The engine then does **not** emit
`PlaybackError` (that would start the app's retry/skip loop); it emits `Paused`,
keeps the play intent and arms a one-shot retry on the next `click`/`keydown`.
The retry is skipped if the app already handled the gesture (e.g. the user
tapped the play button, which calls `TrackPlayer.play()` directly and works),
if playback was paused, or if the track changed. A `keydown` retry is deferred
one macrotask so app shortcuts run first. For the UWP shell the cleaner fix is
to allow autoplay in the WebView host (WebView2 environment argument
`--autoplay-policy=no-user-gesture-required`, where the installed WebView2
runtime honours it); the shim works either way. Headless Edge tests pass with
that flag.

## Optional native bridge: `window.__ZYGOTE_PLAYER__` (UWP shell)

Installed by `setupPlayer()` and removed by `destroy()` (the default
singleton has `bridge: true`; `createTrackPlayer()` used by tests does not
unless asked). It lets the UWP shell drive playback and mirror state into
System Media Transport Controls without touching app internals:

```js
window.__ZYGOTE_PLAYER__ = {
  version: 1,
  // Emit the same remote-* events the app's playback service already handles:
  remotePlay(), remotePause(), remoteStop(), remoteNext(), remotePrevious(),
  remoteSeek(positionSeconds),
  // Synchronous state reads (no Promises; safe in ExecuteScriptAsync):
  getState(),            // State numeric value
  getPosition(),         // seconds
  getDuration(),         // seconds
  getBufferedPosition(), // seconds
  getCurrentTrack(),     // index or null
  getQueue(),            // track copies
  getRepeatMode(),       // 0 | 1 | 2
  isPlaying(),           // boolean
  // Push notifications: listener({ type, data }) for every emitted event
  // (playback-state, playback-track-changed, playback-error,
  // playback-queue-ended, remote-*, ...) plus type 'now-playing' whenever
  // now-playing metadata changes. Returns an unsubscribe function.
  subscribe(listener),
}
```

Typical use from C#: `await webView.ExecuteScriptAsync("window.__ZYGOTE_PLAYER__ && window.__ZYGOTE_PLAYER__.remoteNext()")`,
or inject a small script that subscribes and forwards `{type,data}` to the
host via `chrome.webview.postMessage` / `window.external.notify`. Progress is
not pushed continuously — poll `getPosition()`/`getState()` when updating the
system transport controls. Remote commands only do something once the app has
registered its playback service (it does so during boot, before
`setupPlayer()`); if no listener exists the events are simply dropped.

## Desktop lyric bridge: `window.__ZYGOTE_DESKTOP_LYRIC__`

`@/utils/nativeModules/lyricDesktop` is imported unconditionally at boot by
`src/core/common.ts`, `src/core/desktopLyric.ts` and
`src/core/init/player/lyric.ts`; the Android module would call
`NativeModules.LyricModule.*` immediately and crash on web. The shim is a
no-op by default and an optional bridge for the UWP shell:

- **No bridge**: `showDesktopLyricView()` and `setSendLyricTextEvent()` reject
  with `Error` code `desktop_lyric_unavailable`; `src/core/init/player/lyric.ts`
  and the settings screens catch that and turn `desktopLyric.enable` /
  `player.isShowBluetoothLyric` back off. Every other setter resolves
  `undefined` (settings handlers call them without `.catch`), and
  `onPositionChange` / `onLyricLinePlay` return no-op unsubscribers. The
  in-app lyric view is independent and keeps working.
- **With bridge**: set `window.__ZYGOTE_DESKTOP_LYRIC__` before the app boots
  (or any time before the user enables the feature). Methods (mirroring this
  module's exports; all optional): `showDesktopLyricView(options)` (alias
  `showDesktopLyric`), `hideDesktopLyricView()` (alias `hideDesktopLyric`),
  `setSendLyricTextEvent(isSend)`, `play(timeMs)`, `pause()`,
  `setLyric(lyric, translation, romalrc)`, `setPlaybackRate(rate)`,
  `toggleTranslation(bool)`, `toggleRoma(bool)`, `toggleLock(bool)`,
  `setColor(unplayColor, playedColor, shadowColor)`, `setAlpha(alpha)`,
  `setTextSize(size)`, `setShowToggleAnima(bool)`, `setSingleLine(bool)`,
  `setPosition(x, y)`, `setMaxLineNum(n)`, `setWidth(w)`,
  `setLyricTextPosition(x, y)`, `checkOverlayPermission()`,
  `openOverlayPermissionActivity()`.
  `showDesktopLyricView` receives the raw options object built by
  `src/core/desktopLyric.ts`: `{ isShowToggleAnima, isSingleLine, isLock,
  unplayColor, playedColor, shadowColor, opacity (0-100), textSize (10 = 1x),
  width, maxLineNum, positionX, positionY, textPositionX, textPositionY }`.
  The shell owns window creation, positioning, lock/click-through and DPI.
  Events: either `addListener('set-position' | 'lyric-line-play', handler)`
  returning an unsubscribe function / `{ remove() }`, or callback-style
  `onPositionChange(handler)` / `onLyricLinePlay(handler)` returning an
  unsubscribe. Payloads: `{ x, y }` and `{ text, extendedLyrics }`. A throwing
  bridge method is caught and logged (except `showDesktopLyricView` /
  `setSendLyricTextEvent`, whose rejection propagates so the app disables the
  setting); missing methods are treated as unavailable.

## Background timer

`react-native-background-timer` is imported by 13 files in `src` (player
progress polling, load/next timeouts, URL fetch timeouts, debounce/throttle
helpers in `src/utils/tools.ts`, user API timeouts, request timeouts, list
actions). Only `setTimeout` / `clearTimeout` / `setInterval` / `clearInterval`
are actually called; the rest of the native API is provided for parity.

- Numeric, non-zero ids (starting at 1), never reused; `if (timer)` works.
- `clearTimeout` and `clearInterval` share one registry, like the native
  package's `callbacks` map.
- `setInterval` is drift-corrected: ticks keep the original cadence; if the
  page was throttled and a tick is delivered late, missed ticks are skipped
  (no burst) and the cadence resumes.
- On `visibilitychange` → visible and on window `focus`, overdue timeouts and
  intervals fire once immediately, so a 25s load timeout / 1s progress poll
  that was throttled while hidden catches up as soon as the page is visible.
- `runBackgroundTimer(callback, delay)` / `stopBackgroundTimer()` run/stop a
  repeating background clock; `start()`/`stop()` are harmless no-ops;
  `backgroundClockMethod(callback, delay)` exists for parity.
- A throwing timer callback is re-thrown asynchronously (like an uncaught
  timer exception) and cannot break sibling timers or intervals.

**Limit:** a browser/WebView cannot keep JS timers alive while the host
suspends the page. When the WebView is minimized but alive, timers still run
(throttled to ~1s in Chromium; the catch-up above handles it). If Windows
suspends the UWP app, JS timers and possibly audio pause until it resumes —
true background playback on Windows 10 Mobile would need a UWP
`MediaPlayer`/`BackgroundMediaPlayback` host, which this shim does not
provide. On desktop, an `HTMLAudioElement` normally keeps playing while the
window is minimized; only the timers are throttled.

## Tests

```powershell
# Node unit / contract tests (no DOM, no browser, no build needed)
node --test windows/web/tests/player*.test.mjs

# Real-browser engine probe (headless Edge + real HTMLAudioElement + WAV data URIs)
node windows/web/tests/player-browser-smoke.mjs

# Whole web smoke (lead/nav's script; now shows real Home content with the
# player service registered)
node windows/web/tests/smoke.mjs
```

Evidence from the last run on this machine:

- `node --test windows/web/tests/player*.test.mjs` → **94 tests, 94 pass, 0 fail**
  (engine 50, service flow 7, media-URL resolution 18, timers 10, lyric desktop 5, alias shims 4).
- `player-browser-smoke.mjs` → `PLAYER BROWSER SMOKE OK`: real audio reached
  `Playing` (states `[8, 6, 3, 6, 3, 6, 3, 2]`), `currentTime` advanced, seek to
  0.55s took effect, natural end emitted `{ position: 1.2, nextTrack: 1, track: 0 }`
  and auto-advanced to the placeholder (duration 0.5s), `pause()` settled on
  `Paused`, four `remote-*` events were delivered through
  `window.__ZYGOTE_PLAYER__`, `navigator.mediaSession.playbackState` was
  mirrored as `paused`, no `PlaybackError`, bridge removed on `destroy()`.
  (Headless Edge needed ~370 ms after the first `playing` event before
  `currentTime` started moving; a real desktop WebView starts immediately.)
  **Local-media scenario** (same run): a `temp:/download/probe.wav` track with
  fake resolver hooks (80 ms simulated read, real `URL.createObjectURL` blob)
  went `Connecting` → `Buffering` → `Playing` (states `[8, 6, 3, 6, 3, 2]`),
  the resolver was called only with the raw local path (never the placeholder
  data URI), the resolved blob URL played over real audio (`currentTime`
  advanced, duration 1.2s), the natural end emitted the placeholder payload and
  advanced, `pause()` → `Paused`, and `destroy()` called
  `__ZYGOTE_RELEASE_MEDIA_URL__()` once (`['<all>']`); no `PlaybackError`.
- `node windows/web/tests/smoke.mjs` against the built bundle → real Home
  content renders (`Nothing playing / 00:00 / 00:00`, Home/Charts/Playlists/My),
  console shows `handle registerPlaybackService...` and `reg services...`,
  `bootErrors: []`, no `getState(...).then is not a function`.

## Known gaps and EdgeHTML 15 (Windows 10 Mobile 1703) risks

- **Codecs.** `HTMLAudioElement` on EdgeHTML 15 handles MP3, AAC/M4A and WAV.
  FLAC depends on the OS codec (Windows 10 1703 / Edge 15 added FLAC on
  desktop; verify on the device). Ogg Vorbis/Opus and HLS/DASH are not reliably
  supported by EdgeHTML 15; such sources fail with `PlaybackError`
  (`playback-source`/`playback-renderer`), after which the app retries the URL
  twice and skips to the next track. There is no MSE/HLS fallback in this shim.
- **No custom request headers / User-Agent.** Tracks carry
  `userAgent`/`headers` for ExoPlayer, but `HTMLAudioElement` cannot set them;
  the browser sends its own UA/Referer/Origin. Sources that require the Android
  UA string or a specific `Referer` may refuse playback. Setting `crossOrigin`
  is deliberately avoided so CORS headers are not required for plain
  cross-origin audio playback; the flip side is that a proxy/fetch-to-blob
  workaround would be needed to add headers (and would require CORS and full
  buffering, hurting streaming).
- **Mixed content.** If the app page is served over `https://`, plain-`http`
  audio URLs are blocked by the WebView. Serve the bundle from
  `http://localhost` / an http app host (or allow insecure content in the
  host) for LX sources that return http URLs.
- **Native disk cache on UWP only.** `cache-module.ts` exposes
  `window.__ZYGOTE_MEDIA_CACHE__` backed by `cache:/audio/<hash>.<ext>` through the
  bridge (`files.download` to `.part` → size verify → atomic `files.move`; max 3
  concurrent, oldest-first eviction, 45 s timeout). After a remote track actually
  starts `playing`, the engine stores it; on later plays `lookup()` returns the
  cached path, which is resolved to a blob URL through the local-media resolver
  (a corrupt cache entry is removed and the remote URL is streamed once).
  `isCached/getCacheSize/clearCache` delegate to that hook; `getAppCacheSize`
  excludes `cache:/audio` so Resource Cache does not double count. Pure browsers
  have no hook and keep `false`/`0`/no-op; the browser HTTP cache still avoids
  re-downloading. `preloadNextMusic.ts` falls back to `checkUrl()` when
  `isCached` is false. The native
  `migratePlayerCache` file-move in `src/plugins/player/utils.ts` goes through
  the fs shim (outside this scope) and is a no-op when those directories do not
  exist.
- **No separate next-track preload.** The native player preloads the next
  queue item; this queue only ever holds `[real, placeholder]`, and the
  placeholder is a tiny local asset. Preloading the *next real song's URL* is
  the app's own `src/core/init/player/preloadNextMusic.ts` job (it resolves and
  checks the URL); the engine does not keep a second audio element.
- **No gapless playback.** Auto-advance loads the next source after `ended`;
  a short gap is possible. The app's real→placeholder→next flow already
  involves an async URL fetch, so this is not observable as a regression.
- **Background suspension** — see the Background timer limit above.
- **Playback rate range** is whatever the WebView's `HTMLMediaElement`
  accepts; unsupported values are caught (the logical `getRate()` still
  reports the requested value). Typical rates (0.5×–2×) work in EdgeHTML.
- **`onStateChange` in `src/plugins/player/utils.ts`** has a pre-existing bug:
  it switches on the event object instead of `state.state`, so it always maps
  to `None`. It is unused in the app; `src/` was not modified. The shim emits
  the correct `{ state }` payload that `hook.ts`, `service.ts` and
  `playBufferProgress` consume.
- **Media Session** is optional: EdgeHTML 15 has none, so hardware media keys
  there must come from the UWP shell via `window.__ZYGOTE_PLAYER__.remote*`.
  Desktop Chromium/WebView2 gets action handlers (`play`, `pause`, `stop`,
  `previoustrack`, `nexttrack`, `seekto`) mapped to the same `remote-*` events.
- **Root tooling.** `npx tsc --noEmit` at the repo root includes all of
  `windows/web` and currently reports DOM-lib errors from other agents' web
  files (`main.tsx`, `polyfills.ts`, ...) because the root tsconfig `lib` has
  no DOM; the player shim files themselves add no tsc errors (they avoid DOM
  types via structural/globalThis code, and the `.mjs` engine is covered by
  `allowJs`). Root `npm run lint` currently fails repo-wide before linting
  anything: `@typescript-eslint/eslint-plugin` is not installed in
  `node_modules` (pre-existing).
- **Concurrent edits.** `windows/web/shims/react-native-background-timer.ts`
  and `windows/web/shims/player/lyricDesktop.ts` were briefly overwritten by
  another agent while the build was blocked; the versions here are the tested
  ones. Please don't replace them with ad-hoc copies — changes belong in this
  directory's `.mjs` cores plus tests.
