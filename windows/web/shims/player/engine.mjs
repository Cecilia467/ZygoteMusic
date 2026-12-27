// Browser/UWP playback engine compatible with the Zygote fork of
// react-native-track-player (v2.1.2 + Android patches).
//
// The engine is a single HTMLAudioElement wrapped in the queue/playback state
// machine the app expects. It is deliberately plain ESM JavaScript (no DOM
// types, no optional chaining / nullish coalescing / globalThis assumptions)
// so it can be imported by Node's test runner with a fake audio element and
// bundled for EdgeHTML 15 by Vite.
//
// Event payloads and state values mirror the fork's Android native side
// (android/.../MusicManager.java, ExoPlayback.java, LocalPlayback.java):
//   playback-state          { state: number }
//   playback-track-changed  { track?: prevIndex, position: seconds, nextTrack?: nextIndex }
//   playback-queue-ended    { track?: lastIndex, position: seconds }
//   playback-error          { code, message }
//   remote-play / remote-pause / remote-stop / remote-next / remote-previous / remote-seek { position }
//
// The most important fork-specific behaviour: when a real track ends the
// native ExoPlayer auto-advances to the next queue item - which for this app is
// always the `...//default` end-placeholder track (a short silence asset). The
// `playback-track-changed` event emitted for that transition is what makes
// src/plugins/player/service.ts emit `playerEnded` -> `finishCurrentTrack`.
// See README.md for the full contract and known web gaps.

import { Capability, Event, PitchAlgorithm, RatingType, RepeatMode, State, TrackType } from './constants.mjs'
import { createEmitter } from './emitter.mjs'
import { createMediaSession } from './media-session.mjs'

const PLACEHOLDER_ID = /\/\/default$/
const PLAYBACK_EVENTS = {
  'playback-state': true,
  'playback-error': true,
  'playback-queue-ended': true,
  'playback-track-changed': true,
}

function getGlobalObject() {
  if (typeof globalThis !== 'undefined') return globalThis
  if (typeof window !== 'undefined') return window
  if (typeof self !== 'undefined') return self
  if (typeof global !== 'undefined') return global
  return {}
}

function isFiniteNumber(value) {
  return typeof value === 'number' && isFinite(value)
}

function clamp(value, min, max) {
  if (value < min) return min
  if (value > max) return max
  return value
}

function errorMessage(err) {
  if (!err) return 'Unknown playback error'
  if (typeof err === 'string') return err
  if (typeof err.message === 'string' && err.message) return err.message
  return String(err)
}

function errorName(err) {
  return err && typeof err.name === 'string' ? err.name : ''
}

// Tracks come from src/plugins/player/playList.ts. On web their URLs are
// already strings (http(s) URLs, blob/data URLs, or Vite asset URLs for the
// bundled silence placeholder). Accept the shapes other bundlers/RN produce so
// an asset import can never reach HTMLAudioElement.src as "[object Object]".
export function resolveAssetUrl(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    if (typeof value.uri === 'string') return value.uri
    if (typeof value.default === 'string') return value.default
    if (typeof value.href === 'string') return value.href
  }
  if (value == null) return ''
  return String(value)
}

function cloneTrack(track) {
  if (!track || typeof track !== 'object') return track
  const copy = {}
  const keys = Object.keys(track)
  for (let i = 0; i < keys.length; i++) copy[keys[i]] = track[keys[i]]
  return copy
}

function isPlaceholderTrack(track) {
  return !!track && typeof track.id === 'string' && PLACEHOLDER_ID.test(track.id)
}

function makeError(code, message) {
  // Native promises reject with a `code` plus a human message; keep both, and
  // put the code in the message too so logs show which failure it was.
  const err = new Error(code + ': ' + (message || code))
  err.code = code
  return err
}

const AUDIO_EVENTS = [
  'loadedmetadata',
  'durationchange',
  'canplay',
  'canplaythrough',
  'playing',
  'waiting',
  'pause',
  'ended',
  'error',
  'seeked',
  'timeupdate',
]

/**
 * Create an independent TrackPlayer instance.
 *
 * options:
 *   audio          pre-built HTMLAudioElement-like object (tests / custom host)
 *   createAudio    factory returning an HTMLAudioElement-like object
 *   globalObject   injectable global (defaults to globalThis/window/self)
 *   bridge         install globalThis.__ZYGOTE_PLAYER__ (enabled for the singleton)
 *   bridgeName     override the global bridge name (default '__ZYGOTE_PLAYER__')
 *   mediaUrlTimeoutMs  how long to wait for a host media-URL resolver before
 *                  reporting playback-source (default 30000; <= 0 disables)
 */
export function createTrackPlayer(config) {
  const cfg = config || {}
  const globalObject = cfg.globalObject || getGlobalObject()
  const emitter = createEmitter()
  const mediaUrlTimeoutMs = typeof cfg.mediaUrlTimeoutMs === 'number' ? cfg.mediaUrlTimeoutMs : 30000

  let setup = false
  let audio = null
  let attachedAudio = null
  // UWP native MediaPlayer adapter fallback bookkeeping.
  let usingNativeAudio = false
  let nativeAudioDisabled = false
  let nativeAudioFallbackTried = false
  let mediaSession = null
  let bridgeObject = null
  const bridgeSubscribers = new Set()

  // Queue / playback state. `currentIndex` is what getCurrentTrack() reports.
  // `lastKnownIndex` mirrors ExoPlayer's lastKnownWindow: it is what the next
  // playback-track-changed event reports as the previous track, and is reset
  // by stop()/reset() so a later skip reports no `track` (the app relies on
  // that in setStop()).
  let queue = []
  let currentIndex = null
  let lastKnownIndex = null
  let lastKnownPosition = -1
  let state = State.None
  let playWhenReady = false
  let repeatMode = RepeatMode.Off
  let volume = 1
  let rate = 1
  let options = {}

  // Audio element bookkeeping.
  let loadedIndex = null
  let loadedUrl = ''
  let pendingSeek = null
  let loadGeneration = 0
  let errorReportedForLoad = false
  let sourceChanging = false
  let endedHandling = false
  let autoplayBlocked = false
  let autoplayBlockedIndex = null
  let autoplayBlockedUrl = ''
  let autoplayRetryCleanup = null
  // True while the host media-URL resolver (local temp:/local:/pick: files) is
  // reading a file into a blob: URL. The element still holds the previous
  // source during that window, so its events/position/duration are ignored.
  let pendingSource = false
  let resolveTimer = null
  // Remote media disk cache (UWP): while a cached copy is being looked up the
  // original remote URL is kept in pendingRemoteFallback so a timeout or a
  // missing/unreadable cached copy can always fall back to streaming.
  let pendingRemoteFallback = ''
  let loadedFromCache = false
  let loadedCacheUrl = ''
  let cacheFallbackTried = false
  // url -> 'pending' | 'done' | 'failed' (one cache download attempt per URL per session)
  let cacheRequests = {}

  // Now-playing metadata (Media Session + optional native bridge).
  let nowPlaying = null

  // MARK: - helpers

  function emit(event, payload) {
    emitter.emit(event, payload)
    if (bridgeSubscribers.size > 0) notifyBridge(event, payload)
  }

  function notifyBridge(type, data) {
    if (bridgeSubscribers.size === 0) return
    const snapshot = Array.from(bridgeSubscribers)
    for (let i = 0; i < snapshot.length; i++) {
      try {
        snapshot[i]({ type: type, data: data })
      } catch (err) {
        if (typeof console !== 'undefined' && console.error) console.error('[track-player] bridge subscriber failed', err)
      }
    }
  }

  function applyAudioSettings() {
    if (!audio) return
    try {
      audio.volume = clamp(volume, 0, 1)
    } catch (err) {}
    try {
      audio.playbackRate = rate
    } catch (err) {}
    try {
      audio.defaultPlaybackRate = rate
    } catch (err) {}
  }

  function syncMediaSession() {
    if (!mediaSession) return
    let playbackState = 'none'
    if (state === State.Playing) playbackState = 'playing'
    else if (state === State.Paused || state === State.Buffering || state === State.Connecting) playbackState = playWhenReady ? 'playing' : 'paused'
    else if (state === State.Stopped) playbackState = 'none'
    mediaSession.setPlaybackState(playbackState)
    const duration = readDuration()
    const position = readPosition()
    if ((state === State.Playing || state === State.Paused) && isFiniteNumber(duration) && duration > 0 && isFiniteNumber(position)) {
      mediaSession.setPositionState(duration, clamp(position, 0, duration), rate)
    }
  }

  function applyNowPlaying() {
    if (mediaSession) mediaSession.setMetadata(nowPlaying)
    notifyBridge('now-playing', nowPlaying ? cloneTrack(nowPlaying) : null)
  }

  // MARK: - state transitions

  function setState(next) {
    if (state === next) return
    state = next
    emit(Event.PlaybackState, { state: next })
    syncMediaSession()
  }

  function clearAutoplayRetry() {
    if (!autoplayRetryCleanup) return
    const cleanup = autoplayRetryCleanup
    autoplayRetryCleanup = null
    try {
      cleanup()
    } catch (err) {}
  }

  // A blocked autoplay leaves the play intent active but the element paused.
  // The first later user gesture re-tries the pending play. The retry is
  // skipped when the app already reacted to the same gesture (tapped play,
  // paused, selected another track, ...), which keeps a tap on the play button
  // from resuming and then immediately pausing.
  function scheduleAutoplayRetry() {
    if (autoplayRetryCleanup) return
    if (!globalObject || typeof globalObject.addEventListener !== 'function') return
    autoplayBlockedIndex = currentIndex
    autoplayBlockedUrl = loadedUrl
    const onClick = function () {
      retryAutoplay()
    }
    const onKeyDown = function () {
      // Let the app's own keyboard shortcut run first.
      defer(function () {
        retryAutoplay()
      })
    }
    try {
      globalObject.addEventListener('click', onClick, false)
      globalObject.addEventListener('keydown', onKeyDown, false)
    } catch (err) {
      return
    }
    autoplayRetryCleanup = function () {
      try {
        globalObject.removeEventListener('click', onClick, false)
        globalObject.removeEventListener('keydown', onKeyDown, false)
      } catch (err) {}
    }
  }

  function retryAutoplay() {
    clearAutoplayRetry()
    if (!setup || !audio || !playWhenReady) return
    if (pendingSource) return
    if (currentIndex == null || loadedIndex !== currentIndex) return
    if (currentIndex !== autoplayBlockedIndex || loadedUrl !== autoplayBlockedUrl) return
    if (!audio.paused) return
    autoplayBlocked = false
    startPlayback(loadGeneration)
  }

  function defer(fn) {
    const schedule = globalObject && typeof globalObject.setTimeout === 'function' ? globalObject.setTimeout : typeof setTimeout === 'function' ? setTimeout : null
    if (!schedule) {
      fn()
      return
    }
    schedule(fn, 0)
  }

  // MARK: - audio element lifecycle

  function attachAudio() {
    if (!audio || typeof audio.addEventListener !== 'function') return
    attachedAudio = audio
    for (let i = 0; i < AUDIO_EVENTS.length; i++) {
      audio.addEventListener(AUDIO_EVENTS[i], audioEventHandlers[AUDIO_EVENTS[i]], false)
    }
  }

  function detachAudio() {
    if (!attachedAudio || typeof attachedAudio.removeEventListener !== 'function') {
      attachedAudio = null
      return
    }
    for (let i = 0; i < AUDIO_EVENTS.length; i++) {
      try {
        attachedAudio.removeEventListener(AUDIO_EVENTS[i], audioEventHandlers[AUDIO_EVENTS[i]], false)
      } catch (err) {}
    }
    attachedAudio = null
  }

  function createAudioElement() {
    if (cfg.audio) return cfg.audio
    if (typeof cfg.createAudio === 'function') return cfg.createAudio()
    // UWP: use the shell's native MediaPlayer (background playback + system media
    // controls) through an HTMLAudioElement-compatible adapter when advertised.
    if (!nativeAudioDisabled && globalObject && typeof globalObject.__ZYGOTE_CREATE_AUDIO__ === 'function') {
      try {
        const created = globalObject.__ZYGOTE_CREATE_AUDIO__()
        if (created && typeof created.play === 'function' && typeof created.pause === 'function') {
          usingNativeAudio = true
          return created
        }
      } catch (err) {}
    }
    usingNativeAudio = false
    const Ctor = globalObject && globalObject.Audio
    if (typeof Ctor !== 'function') throw new Error('audio_unavailable: HTMLAudioElement is not available')
    return new Ctor()
  }

  // MARK: - source loading / playback

  // --- local media URL resolution -----------------------------------------
  //
  // Tracks coming from local music / downloads use paths such as
  // `pick:<hex>:/song.mp3`, `temp:/download/x.mp3` or `local:/...` which an
  // HTMLAudioElement cannot load. The native/bridge layer installs
  // `window.__ZYGOTE_RESOLVE_MEDIA_URL__(url)` (reads the file through the UWP
  // bridge or the browser virtual FS and returns a cached blob:/data: URL) and
  // `window.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__(url)`. `loadCurrent()` awaits
  // the resolver while keeping the synchronous queue/state bookkeeping, then
  // assigns the resolved URL to audio.src. `loadedUrl` keeps the raw track path
  // (cache / autoplay-retry identity).

  function clearResolveTimer() {
    if (resolveTimer == null) return
    const timer = resolveTimer
    resolveTimer = null
    try {
      if (globalObject && typeof globalObject.clearTimeout === 'function') globalObject.clearTimeout(timer)
      else if (typeof clearTimeout === 'function') clearTimeout(timer)
    } catch (err) {}
  }

  function getMediaUrlHooks() {
    if (!globalObject) return null
    let resolve = null
    let needs = null
    try {
      resolve = globalObject.__ZYGOTE_RESOLVE_MEDIA_URL__
      needs = globalObject.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__
    } catch (err) {
      return null
    }
    if (typeof resolve !== 'function' || typeof needs !== 'function') return null
    return { resolve: resolve, needs: needs }
  }

  function needsMediaUrlResolution(url) {
    if (!url) return false
    const hooks = getMediaUrlHooks()
    if (!hooks) return false
    try {
      return !!hooks.needs(url)
    } catch (err) {
      // A broken predicate must not block direct URLs; fall through to the
      // element's own loading/error handling.
      return false
    }
  }

  function normalizeReleaseKey(url) {
    if (typeof url !== 'string') return url
    if (/^file:\/\//i.test(url)) {
      let path = url.replace(/^file:\/\//i, '')
      try {
        path = decodeURIComponent(path)
      } catch (err) {}
      return path
    }
    return url
  }

  // Tell the host it may revoke cached blob URLs for tracks that left the queue.
  // `urls === undefined` releases everything (reset/destroy).
  function releaseMediaUrls(urls) {
    if (!globalObject) return
    let release = null
    try {
      release = globalObject.__ZYGOTE_RELEASE_MEDIA_URL__
    } catch (err) {
      release = null
    }
    if (typeof release !== 'function') return
    try {
      if (urls === undefined) {
        release()
        return
      }
      for (let i = 0; i < urls.length; i++) {
        const raw = urls[i]
        if (!raw) continue
        release(raw)
        const normalized = normalizeReleaseKey(raw)
        if (normalized !== raw) release(normalized)
      }
    } catch (err) {}
  }

  // --- native media disk cache (UWP) ---------------------------------------
  //
  // The UWP host installs `window.__ZYGOTE_MEDIA_CACHE__` (cache-module.ts):
  //   lookup(url) -> Promise<localPath|null>     cached copy of a remote URL
  //   store(url, { maxBytes }) -> Promise<{ path, bytes }|null>
  //   remove(url), isCached(url), getCacheSize(), clearCache()
  // When the host provides it and the app enabled a cache (`maxCacheSize` is
  // passed by src/plugins/player/index.ts as player.cacheSize (MB) * 1024 KB),
  // a remote track is played from `cache:/audio/...` when a complete cached
  // copy exists, and downloaded in the background for the next play. All of it
  // is best effort: a missing hook, a failed/hung download or an unreadable
  // cached copy never blocks playback (the remote URL is streamed instead).
  function getMediaCacheHooks() {
    if (!globalObject) return null
    let cache = null
    try {
      cache = globalObject.__ZYGOTE_MEDIA_CACHE__
    } catch (err) {
      return null
    }
    if (!cache || typeof cache !== 'object') return null
    // cache-module.ts exposes `available` (false in a plain browser where there
    // is no native bridge); hooks injected by tests/hosts may omit it.
    if (cache.available === false) return null
    return cache
  }

  function isRemoteHttpUrl(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url)
  }

  function getMaxCacheBytes() {
    const kb = Number(options && options.maxCacheSize)
    return isFinite(kb) && kb > 0 ? kb * 1024 : 0
  }

  // Kick off (or reuse) a background download of a remote track into the disk
  // cache. Called once the remote track is actually playing (handlePlaying), so
  // a track that is only skipped through / never starts is not downloaded.
  // No-op when caching is disabled or the URL was already tried this session.
  function maybeCacheTrack(track, url) {
    if (!setup || !isRemoteHttpUrl(url) || isPlaceholderTrack(track)) return
    const maxBytes = getMaxCacheBytes()
    if (!(maxBytes > 0)) return
    const cache = getMediaCacheHooks()
    if (!cache || typeof cache.store !== 'function') return
    if (cacheRequests[url]) return
    cacheRequests[url] = 'pending'
    let pending = null
    try {
      pending = cache.store(url, { maxBytes: maxBytes })
    } catch (err) {
      cacheRequests[url] = 'failed'
      return
    }
    Promise.resolve(pending).then(
      function (result) {
        cacheRequests[url] = result && result.path ? 'done' : 'failed'
      },
      function () {
        cacheRequests[url] = 'failed'
      },
    )
  }

  function applyPendingSeek() {
    // Never seek the previous source while a local file is still being read.
    if (pendingSeek == null || !audio || pendingSource) return
    try {
      if (typeof audio.readyState === 'number' && audio.readyState < 1) return
      audio.currentTime = pendingSeek
    } catch (err) {
      // Some engines throw before metadata is available; the next canplay /
      // loadedmetadata event retries, and getPosition keeps returning the
      // requested target until the element confirms the seek.
    }
  }

  function handleReady() {
    if (pendingSource) return
    if (pendingSeek != null) applyPendingSeek()
    if (!playWhenReady && state === State.Connecting) setState(State.Paused)
  }

  function handleSeeked() {
    if (pendingSource) return
    pendingSeek = null
    syncMediaSession()
  }

  function handleTimeUpdate() {
    if (pendingSource) return
    if (pendingSeek != null && audio) {
      const position = audio.currentTime
      if (isFiniteNumber(position) && (Math.abs(position - pendingSeek) <= 1 || position > pendingSeek)) pendingSeek = null
    }
  }

  function handlePlaying() {
    if (pendingSource) return
    sourceChanging = false
    autoplayBlocked = false
    clearAutoplayRetry()
    applyAudioSettings()
    if (currentIndex != null && queue[currentIndex]) {
      const playingTrack = queue[currentIndex]
      maybeCacheTrack(playingTrack, resolveAssetUrl(playingTrack.url))
    }
    if (state !== State.Playing) {
      setState(State.Playing)
    } else {
      syncMediaSession()
    }
  }

  function handleWaiting() {
    if (pendingSource) return
    // A mid-track stall: Playing -> Buffering, then Playing again on resume.
    // While paused or already buffering this is a no-op.
    if (state === State.Playing) setState(State.Buffering)
  }

  function handleAudioPause() {
    if (endedHandling || sourceChanging || !playWhenReady) return
    if (audio && audio.ended) return
    // The browser/OS paused playback without going through our API.
    playWhenReady = false
    if (state === State.Playing || state === State.Buffering) setState(State.Paused)
  }

  function handleAudioError() {
    // Errors from the previous source while a local file is being resolved are
    // stale: the new source has not been assigned to the element yet.
    if (!audio || pendingSource) return
    // UWP native MediaPlayer unavailable on this OS/session (e.g. MediaPlayer
    // reports SourceNotSupported): fall back once to the WebView's HTMLAudio
    // element and retry the current track through the normal blob resolver.
    if (usingNativeAudio && !nativeAudioFallbackTried) {
      nativeAudioFallbackTried = true
      nativeAudioDisabled = true
      usingNativeAudio = false
      try { if (globalObject) globalObject.__ZYGOTE_NATIVE_AUDIO_ACTIVE__ = false } catch (err) {}
      let fallback = null
      try {
        const Ctor = globalObject && globalObject.Audio
        if (typeof Ctor === 'function') fallback = new Ctor()
      } catch (err) {
        fallback = null
      }
      if (fallback && typeof fallback.play === 'function' && typeof fallback.pause === 'function') {
        const previous = audio
        detachAudio()
        audio = fallback
        try { if (previous && typeof previous.dispose === 'function') previous.dispose() } catch (err) {}
        attachAudio()
        applyAudioSettings()
        loadCurrent('load')
        return
      }
    }
    // A cached copy failed to play (corrupt file, or the server once answered
    // HTTP 200 with an error page that got cached): drop it and stream the
    // original remote URL for this load. The next error reports normally.
    if (loadedFromCache && loadedCacheUrl && !cacheFallbackTried && loadedIndex === currentIndex) {
      const rawUrl = loadedCacheUrl
      cacheFallbackTried = true
      loadedFromCache = false
      loadedCacheUrl = ''
      const cache = getMediaCacheHooks()
      if (cache && typeof cache.remove === 'function') {
        try {
          const pending = cache.remove(rawUrl)
          if (pending && typeof pending.then === 'function') pending.then(function () {}, function () {})
        } catch (err) {}
      }
      applySource(rawUrl, loadGeneration)
      return
    }
    let mediaError = null
    try {
      mediaError = audio.error
    } catch (err) {
      mediaError = null
    }
    const code = mediaError && typeof mediaError.code === 'number' ? mediaError.code : 0
    // MEDIA_ERR_ABORTED: the load was cancelled (usually because the source
    // was replaced); that is not a playback failure.
    if (code === 1) return
    let errorCode = 'playback'
    if (code === 2 || code === 4) errorCode = 'playback-source'
    else if (code === 3) errorCode = 'playback-renderer'
    const message = mediaError && mediaError.message ? String(mediaError.message) : 'Playback error (code ' + (code || 'unknown') + ')'
    reportSourceError(errorCode, message, loadGeneration)
  }

  // Emit a PlaybackError exactly once per load. Mirrors the Android sequence:
  // manager.onError() first, then the state change to None (ExoPlayer IDLE).
  // Errors on the `...//default` end-placeholder are suppressed: they must not
  // trigger the app's URL-refresh retry loop, and the app has already moved on
  // when the placeholder fails.
  function reportSourceError(code, message, generation) {
    if (generation != null && generation !== loadGeneration) return
    if (errorReportedForLoad) return
    errorReportedForLoad = true
    clearResolveTimer()
    pendingSource = false
    loadedIndex = null
    sourceChanging = false
    clearAutoplayRetry()
    const track = currentIndex != null ? queue[currentIndex] : null
    if (isPlaceholderTrack(track)) {
      if (state === State.Playing || state === State.Buffering || state === State.Connecting) setState(State.Paused)
      return
    }
    playWhenReady = false
    emit(Event.PlaybackError, { code: code || 'playback', message: message || 'Playback error' })
    setState(State.None)
    syncMediaSession()
  }

  function startPlayback(generation) {
    if (!audio) return
    let result
    try {
      result = audio.play()
    } catch (err) {
      handlePlayRejection(err, generation)
      return
    }
    if (result && typeof result.then === 'function') {
      result.then(
        function () {
          if (generation !== loadGeneration) return
          autoplayBlocked = false
          clearAutoplayRetry()
        },
        function (err) {
          if (generation !== loadGeneration) return
          handlePlayRejection(err, generation)
        },
      )
    }
  }

  function handlePlayRejection(err, generation) {
    if (generation !== loadGeneration) return
    const name = errorName(err)
    // play() interrupted by pause()/a new load: expected, not an error.
    if (name === 'AbortError') return
    if (name === 'NotAllowedError') {
      // Autoplay policy blocked playback without a user gesture. Keep the play
      // intent, surface a paused state (no error event, so the app does not
      // start its retry/skip-on-error loop) and wait for the next user gesture
      // or an explicit TrackPlayer.play() from a click handler.
      autoplayBlocked = true
      if (state === State.Playing || state === State.Buffering || state === State.Connecting) setState(State.Paused)
      scheduleAutoplayRetry()
      return
    }
    if (name === 'NotSupportedError') {
      reportSourceError('playback-source', errorMessage(err), generation)
      return
    }
    // Many browsers reject play() because the media element failed to load;
    // the element's `error` event carries the useful MediaError details and
    // usually follows. Report here only if the element has no error.
    let elementError = null
    try {
      elementError = audio ? audio.error : null
    } catch (err2) {
      elementError = null
    }
    if (elementError) {
      handleAudioError()
      return
    }
    reportSourceError('playback', errorMessage(err), generation)
  }

  // Load the current queue item into the audio element.
  //   mode 'load'    : API-driven load (skip / play / seekTo / repeat). Emits
  //                    Buffering (play intent) or Connecting (paused) first,
  //                    like ExoPlayer entering STATE_BUFFERING.
  //   mode 'advance' : natural auto-advance to the next queue item. The native
  //                    player keeps PLAYING across the transition (the next
  //                    item is already prepared), so no state event is emitted
  //                    up-front; a `waiting` event turns it into Buffering if
  //                    the next item really has to buffer.
  //
  // Local tracks (temp:/local:/pick: paths) are resolved asynchronously through
  // the host hook before audio.src is touched; see the helpers above.
  function applySource(sourceUrl, generation) {
    if (!audio) return
    if (generation !== loadGeneration) return
    try {
      audio.src = sourceUrl
      if (typeof audio.load === 'function') audio.load()
    } catch (err) {
      reportSourceError('playback', errorMessage(err), generation)
      return
    }
    applyAudioSettings()
    if (playWhenReady) startPlayback(generation)
  }

  function loadCurrent(mode) {
    if (!audio || currentIndex == null) return
    const track = queue[currentIndex]
    const url = track ? resolveAssetUrl(track.url) : ''
    const advance = mode === 'advance'
    pendingSeek = null
    errorReportedForLoad = false
    clearResolveTimer()
    pendingSource = false
    pendingRemoteFallback = ''
    loadedFromCache = false
    loadedCacheUrl = ''
    cacheFallbackTried = false
    const generation = ++loadGeneration
    if (!url) {
      loadedIndex = null
      loadedUrl = ''
      sourceChanging = false
      if (isPlaceholderTrack(track)) {
        if (state === State.Playing || state === State.Buffering || state === State.Connecting) setState(State.Paused)
        return
      }
      reportSourceError('playback-source', 'Track has no playable URL', generation)
      return
    }
    loadedIndex = currentIndex
    loadedUrl = url
    sourceChanging = true
    if (!advance) {
      if (playWhenReady) setState(State.Buffering)
      else setState(State.Connecting)
    }

    if (needsMediaUrlResolution(url)) {
      // Local file: the host reads it (UWP bridge chunks / browser virtual FS)
      // and returns a cached blob: URL. Keep the state emitted above
      // (Buffering/Connecting) while that happens; stale resolutions are
      // dropped via the load generation.
      pendingSource = true
      // The previous source must not keep playing (or reporting progress /
      // ended / error) while the new file is being read.
      try {
        if (audio && !audio.paused) audio.pause()
      } catch (err) {}
      // Auto-advance normally stays PLAYING across the transition; reading a
      // local file is not instant, so surface Buffering until it can start.
      if (advance && playWhenReady && state === State.Playing) setState(State.Buffering)
      const hooks = getMediaUrlHooks()
      if (!hooks) {
        pendingSource = false
        reportSourceError('playback-source', 'Media URL resolver is not available: ' + url, generation)
        return
      }
      if (mediaUrlTimeoutMs > 0) {
        try {
          const schedule = globalObject && typeof globalObject.setTimeout === 'function' ? globalObject.setTimeout : typeof setTimeout === 'function' ? setTimeout : null
          if (schedule) {
            resolveTimer = schedule(function () {
              resolveTimer = null
              if (generation !== loadGeneration || !pendingSource) return
              reportSourceError('playback-source', 'Timed out resolving media URL: ' + url, generation)
            }, mediaUrlTimeoutMs)
          }
        } catch (err) {
          resolveTimer = null
        }
      }
      let pending = null
      try {
        pending = hooks.resolve(url)
      } catch (err) {
        clearResolveTimer()
        pendingSource = false
        reportSourceError('playback-source', errorMessage(err), generation)
        return
      }
      Promise.resolve(pending).then(
        function (resolved) {
          if (generation !== loadGeneration || !pendingSource) return
          clearResolveTimer()
          pendingSource = false
          const finalUrl = resolveAssetUrl(resolved)
          if (!finalUrl) {
            reportSourceError('playback-source', 'Unable to resolve media URL: ' + url, generation)
            return
          }
          applySource(finalUrl, generation)
        },
        function (err) {
          if (generation !== loadGeneration || !pendingSource) return
          clearResolveTimer()
          pendingSource = false
          reportSourceError('playback-source', errorMessage(err), generation)
        },
      )
      return
    }

    // Remote URL with the native disk cache available: prefer a cached local
    // copy when one exists, otherwise stream the remote URL directly. The
    // lookup is bounded by mediaUrlTimeoutMs; on timeout / error / unreadable
    // cached file we always fall back to streaming, never to a playback error.
    const cache = getMediaCacheHooks()
    if (cache && typeof cache.lookup === 'function' && isRemoteHttpUrl(url) && !isPlaceholderTrack(track) && getMaxCacheBytes() > 0) {
      pendingSource = true
      // The previous source must not keep playing while the cached copy is resolved.
      try {
        if (audio && !audio.paused) audio.pause()
      } catch (err) {}
      if (advance && playWhenReady && state === State.Playing) setState(State.Buffering)
      pendingRemoteFallback = url
      if (mediaUrlTimeoutMs > 0) {
        try {
          const schedule = globalObject && typeof globalObject.setTimeout === 'function' ? globalObject.setTimeout : typeof setTimeout === 'function' ? setTimeout : null
          if (schedule) {
            resolveTimer = schedule(function () {
              resolveTimer = null
              if (generation !== loadGeneration || !pendingSource) return
              const fallback = pendingRemoteFallback
              pendingRemoteFallback = ''
              pendingSource = false
              if (fallback) applySource(fallback, generation)
              else reportSourceError('playback-source', 'Timed out resolving media URL: ' + url, generation)
            }, mediaUrlTimeoutMs)
          }
        } catch (err) {
          resolveTimer = null
        }
      }
      let lookup = null
      try {
        lookup = cache.lookup(url)
      } catch (err) {
        lookup = null
      }
      Promise.resolve(lookup).then(
        function (cachedPath) {
          if (generation !== loadGeneration || !pendingSource) return null
          if (!cachedPath || typeof cachedPath !== 'string') return null
          // Cached file: resolve the local `cache:/audio/...` path to a blob URL
          // through the same host resolver used for local music.
          const hooks = getMediaUrlHooks()
          if (!hooks) return null
          let resolved = null
          try {
            resolved = hooks.resolve(cachedPath)
          } catch (err) {
            return null
          }
          return Promise.resolve(resolved).then(
            function (finalUrl) {
              const value = resolveAssetUrl(finalUrl)
              return value ? { finalUrl: value } : null
            },
            function () { return null },
          )
        },
        function () { return null },
      ).then(
        function (result) {
          if (generation !== loadGeneration || !pendingSource) return
          clearResolveTimer()
          pendingRemoteFallback = ''
          pendingSource = false
          if (result && result.finalUrl) {
            loadedFromCache = true
            loadedCacheUrl = url
            applySource(result.finalUrl, generation)
            return
          }
          // Not cached yet, or the cached copy could not be read: stream remote.
          loadedFromCache = false
          loadedCacheUrl = ''
          applySource(url, generation)
        },
        function () {
          if (generation !== loadGeneration || !pendingSource) return
          clearResolveTimer()
          pendingRemoteFallback = ''
          pendingSource = false
          loadedFromCache = false
          loadedCacheUrl = ''
          applySource(url, generation)
        },
      )
      return
    }

    applySource(url, generation)
    maybeCacheTrack(track, url)
  }

  function handleEnded() {
    // `pendingSource`: the ended event belongs to the previous source while a
    // local file is being read for the new current item.
    if (!setup || !audio || endedHandling || pendingSource) return
    endedHandling = true
    try {
      sourceChanging = false
      const prevIndex = currentIndex
      if (prevIndex == null) {
        setState(State.Stopped)
        return
      }
      // The native player uses the previous item's duration as the position of
      // the auto-transition event (not the last sampled position).
      const duration = readDuration()
      const prevPosition = duration > 0 ? duration : readPosition()
      const prevLast = lastKnownIndex

      // RepeatMode.Track loops the current item without a media item
      // transition, so no playback-track-changed event is emitted.
      if (repeatMode === RepeatMode.Track) {
        pendingSeek = null
        lastKnownPosition = 0
        try {
          audio.currentTime = 0
        } catch (err) {}
        if (playWhenReady) startPlayback(loadGeneration)
        return
      }

      let nextIndex = null
      if (prevIndex + 1 < queue.length) nextIndex = prevIndex + 1
      else if (repeatMode === RepeatMode.Queue && queue.length > 0) nextIndex = 0

      if (nextIndex != null) {
        currentIndex = nextIndex
        lastKnownIndex = nextIndex
        lastKnownPosition = 0
        const info = { position: prevPosition, nextTrack: nextIndex }
        if (prevLast != null) info.track = prevLast
        // Emit BEFORE loading the next source: the app's track-changed handler
        // reads the new current track and decides whether the real track just
        // ended (placeholder reached) or the queue simply moved on.
        emit(Event.PlaybackTrackChanged, info)
        pendingSeek = null
        loadCurrent('advance')
        return
      }

      // End of the queue: ExoPlayer reaches STATE_ENDED -> getState() STOPPED.
      lastKnownPosition = prevPosition
      setState(State.Stopped)
      const trackInfo = { position: prevPosition }
      if (prevLast != null) trackInfo.track = prevLast
      emit(Event.PlaybackTrackChanged, trackInfo)
      const endedInfo = { position: prevPosition }
      if (prevLast != null) endedInfo.track = prevLast
      emit(Event.PlaybackQueueEnded, endedInfo)
    } finally {
      endedHandling = false
    }
  }

  const audioEventHandlers = {
    loadedmetadata: handleReady,
    durationchange: handleReady,
    canplay: handleReady,
    canplaythrough: handleReady,
    playing: handlePlaying,
    waiting: handleWaiting,
    pause: handleAudioPause,
    ended: handleEnded,
    error: handleAudioError,
    seeked: handleSeeked,
    timeupdate: handleTimeUpdate,
  }

  // MARK: - bridge

  function installBridge() {
    if (!cfg.bridge || !globalObject) return
    const name = cfg.bridgeName || '__ZYGOTE_PLAYER__'
    bridgeObject = {
      version: 1,
      remotePlay: function () {
        emit(Event.RemotePlay, {})
      },
      remotePause: function () {
        emit(Event.RemotePause, {})
      },
      remoteStop: function () {
        emit(Event.RemoteStop, {})
      },
      remoteNext: function () {
        emit(Event.RemoteNext, {})
      },
      remotePrevious: function () {
        emit(Event.RemotePrevious, {})
      },
      remoteSeek: function (position) {
        const value = Number(position)
        if (!isFinite(value)) return
        emit(Event.RemoteSeek, { position: value < 0 ? 0 : value })
      },
      getState: function () {
        return readState()
      },
      getPosition: function () {
        return readPosition()
      },
      getDuration: function () {
        return readDuration()
      },
      getBufferedPosition: function () {
        return readBufferedPosition()
      },
      getCurrentTrack: function () {
        if (!setup || currentIndex == null) return null
        return currentIndex
      },
      getQueue: function () {
        if (!setup) return []
        return queue.map(cloneTrack)
      },
      getRepeatMode: function () {
        return repeatMode
      },
      isPlaying: function () {
        return setup && state === State.Playing
      },
      subscribe: function (listener) {
        if (typeof listener !== 'function') return function () {}
        bridgeSubscribers.add(listener)
        return function () {
          bridgeSubscribers.delete(listener)
        }
      },
    }
    try {
      globalObject[name] = bridgeObject
    } catch (err) {
      bridgeObject = null
    }
  }

  function uninstallBridge() {
    const name = cfg.bridgeName || '__ZYGOTE_PLAYER__'
    if (bridgeObject && globalObject) {
      try {
        if (globalObject[name] === bridgeObject) delete globalObject[name]
      } catch (err) {
        try {
          globalObject[name] = undefined
        } catch (err2) {}
      }
    }
    bridgeObject = null
    bridgeSubscribers.clear()
  }

  // MARK: - public API: general

  async function setupPlayer(playerOptions) {
    if (setup) {
      options = Object.assign({}, options, playerOptions || {})
      return
    }
    const element = createAudioElement()
    if (!element || typeof element.play !== 'function' || typeof element.pause !== 'function') {
      throw new Error('audio_unavailable: HTMLAudioElement is not available')
    }
    audio = element
    attachAudio()
    setup = true
    state = State.None
    playWhenReady = false
    queue = []
    currentIndex = null
    lastKnownIndex = null
    lastKnownPosition = -1
    loadedIndex = null
    loadedUrl = ''
    pendingSeek = null
    loadGeneration = 0
    errorReportedForLoad = false
    clearResolveTimer()
    pendingSource = false
    pendingRemoteFallback = ''
    loadedFromCache = false
    loadedCacheUrl = ''
    cacheFallbackTried = false
    cacheRequests = {}
    sourceChanging = false
    endedHandling = false
    autoplayBlocked = false
    clearAutoplayRetry()
    repeatMode = RepeatMode.Off
    volume = 1
    rate = 1
    nowPlaying = null
    options = Object.assign({}, playerOptions || {})
    try {
      audio.preload = 'auto'
    } catch (err) {}
    applyAudioSettings()
    mediaSession = createMediaSession(globalObject, function (event, payload) {
      emit(event, payload)
    })
    mediaSession.attach()
    installBridge()
  }

  async function destroy() {
    if (!setup) return
    playWhenReady = false
    clearAutoplayRetry()
    clearResolveTimer()
    pendingSource = false
    pendingRemoteFallback = ''
    loadedFromCache = false
    loadedCacheUrl = ''
    cacheFallbackTried = false
    cacheRequests = {}
    setup = false
    loadGeneration++
    detachAudio()
    const element = audio
    audio = null
    if (element) {
      try {
        element.pause()
      } catch (err) {}
      try {
        if (typeof element.removeAttribute === 'function') element.removeAttribute('src')
        else element.src = ''
        if (typeof element.load === 'function') element.load()
      } catch (err) {}
    }
    queue = []
    currentIndex = null
    lastKnownIndex = null
    lastKnownPosition = -1
    loadedIndex = null
    loadedUrl = ''
    pendingSeek = null
    state = State.None
    errorReportedForLoad = false
    sourceChanging = false
    endedHandling = false
    autoplayBlocked = false
    nowPlaying = null
    if (mediaSession) {
      mediaSession.dispose()
      mediaSession = null
    }
    // The element is released; the host may revoke every cached local blob URL.
    releaseMediaUrls()
    uninstallBridge()
  }

  function addEventListener(event, listener) {
    return emitter.addListener(event, listener)
  }

  // The app registers its service directly, but keep the library API working:
  // run the factory on the next tick and invoke the returned service handler.
  function registerPlaybackService(factory) {
    if (typeof factory !== 'function') return
    defer(function () {
      try {
        const handler = factory()
        if (typeof handler === 'function') {
          const result = handler()
          if (result && typeof result.catch === 'function') {
            result.catch(function (err) {
              if (typeof console !== 'undefined' && console.error) console.error('[track-player] playback service failed', err)
            })
          }
        }
      } catch (err) {
        if (typeof console !== 'undefined' && console.error) console.error('[track-player] playback service failed', err)
      }
    })
  }

  // MARK: - public API: queue

  async function add(tracks, insertBeforeIndex) {
    if (!setup) return undefined
    let list
    if (Array.isArray(tracks)) list = tracks.slice()
    else if (tracks == null) list = []
    else list = [tracks]
    if (list.length < 1) return undefined
    const clones = []
    for (let i = 0; i < list.length; i++) {
      const source = list[i]
      if (!source || typeof source !== 'object') throw makeError('invalid_track_object', 'Track is missing a required key')
      const copy = cloneTrack(source)
      copy.url = resolveAssetUrl(copy.url)
      if (copy.artwork !== undefined) copy.artwork = resolveAssetUrl(copy.artwork)
      clones.push(copy)
    }
    let index
    if (insertBeforeIndex === undefined || insertBeforeIndex === null || insertBeforeIndex === -1) index = queue.length
    else index = Number(insertBeforeIndex)
    if (!isFinite(index) || Math.floor(index) !== index || index < 0 || index > queue.length) {
      throw makeError('index_out_of_bounds', 'The track index is out of bounds')
    }
    const wasEmpty = queue.length === 0
    for (let i = 0; i < clones.length; i++) queue.splice(index + i, 0, clones[i])
    if (wasEmpty) {
      // ExoPlayer's current media item becomes the first inserted item.
      currentIndex = 0
    } else if (currentIndex != null && index <= currentIndex) {
      currentIndex += clones.length
      if (lastKnownIndex != null && index <= lastKnownIndex) lastKnownIndex += clones.length
      if (loadedIndex != null && index <= loadedIndex) loadedIndex += clones.length
    }
    return index
  }

  // Revoke host-owned blob URLs of tracks that left the queue, keeping any URL
  // still referenced by the remaining queue or by the source currently
  // assigned to the element. Only host-resolved local media owns a cached blob
  // URL; remote URLs (and caller-supplied blob:/data: URLs) are not ours to revoke.
  function releaseRemovedUrls(removedUrls) {
    if (!removedUrls || removedUrls.length === 0) return
    const keep = {}
    for (let i = 0; i < queue.length; i++) keep[resolveAssetUrl(queue[i].url)] = true
    if (loadedUrl) keep[loadedUrl] = true
    const release = []
    for (let i = 0; i < removedUrls.length; i++) {
      const url = removedUrls[i]
      if (!url || keep[url]) continue
      if (!needsMediaUrlResolution(url)) continue
      if (release.indexOf(url) === -1) release.push(url)
    }
    if (release.length > 0) releaseMediaUrls(release)
  }

  async function remove(tracks) {
    if (!setup) return
    let list
    if (Array.isArray(tracks)) list = tracks.slice()
    else if (tracks == null) list = []
    else list = [tracks]
    const current = currentIndex
    const indexes = []
    for (let i = 0; i < list.length; i++) {
      const index = Number(list[i])
      if (!isFinite(index) || Math.floor(index) !== index) continue
      // The current item is never removed (same as the native module).
      if (index === current) continue
      if (index < 0 || index >= queue.length) continue
      if (indexes.indexOf(index) === -1) indexes.push(index)
    }
    if (indexes.length === 0) return
    indexes.sort(function (a, b) {
      return a - b
    })
    // Remember local tracks that are about to leave the queue so their cached
    // blob URLs can be revoked once they are no longer referenced.
    const removedUrls = []
    for (let i = indexes.length - 1; i >= 0; i--) {
      const index = indexes[i]
      const removed = queue[index]
      if (removed) removedUrls.push(resolveAssetUrl(removed.url))
      queue.splice(index, 1)
      if (currentIndex != null && index < currentIndex) currentIndex--
      if (lastKnownIndex != null && index < lastKnownIndex) lastKnownIndex--
      if (loadedIndex != null && index < loadedIndex) loadedIndex--
    }
    releaseRemovedUrls(removedUrls)
  }

  async function removeUpcomingTracks() {
    if (!setup || currentIndex == null) return
    // Like remove(), release the blob URLs of the removed upcoming tracks
    // (unless the same local file is still queued / loaded as the current one).
    const removed = queue.splice(currentIndex + 1, queue.length - currentIndex - 1)
    const removedUrls = []
    for (let i = 0; i < removed.length; i++) {
      const url = removed[i] ? resolveAssetUrl(removed[i].url) : ''
      if (url) removedUrls.push(url)
    }
    releaseRemovedUrls(removedUrls)
  }

  async function reset() {
    if (!setup) return
    const prevIndex = currentIndex
    const prevPosition = readPosition()
    await stop()
    queue = []
    currentIndex = null
    lastKnownIndex = null
    lastKnownPosition = -1
    loadedIndex = null
    loadedUrl = ''
    pendingSeek = null
    loadGeneration++
    if (audio) {
      try {
        audio.pause()
        if (typeof audio.removeAttribute === 'function') audio.removeAttribute('src')
        else audio.src = ''
        if (typeof audio.load === 'function') audio.load()
      } catch (err) {}
    }
    // Queue is gone: revoke every cached local blob URL held by the host.
    releaseMediaUrls()
    // LocalPlayback.reset(): manager.onTrackUpdate(prevIndex, position, null, null)
    const info = { position: prevPosition }
    if (prevIndex != null) info.track = prevIndex
    emit(Event.PlaybackTrackChanged, info)
  }

  async function skip(trackIndex) {
    if (!setup) return
    const index = Number(trackIndex)
    if (typeof trackIndex !== 'number' || !isFinite(index) || Math.floor(index) !== index || index < 0 || index >= queue.length) {
      throw makeError('index_out_of_bounds', 'The index is out of bounds')
    }
    const previous = currentIndex
    const previousLast = lastKnownIndex
    if (index === previous && loadedIndex === index) {
      // Seeking to the current item restarts it; ExoPlayer does not fire a
      // media item transition for that.
      await seekTo(0)
      if (playWhenReady && !pendingSource) startPlayback(loadGeneration)
      return
    }
    let prevPosition = -1
    if (previousLast != null) {
      prevPosition = previousLast === previous ? readPosition() : lastKnownPosition
      if (!isFiniteNumber(prevPosition) || prevPosition < 0) prevPosition = 0
    }
    currentIndex = index
    const info = { position: prevPosition, nextTrack: index }
    if (previousLast != null) info.track = previousLast
    lastKnownIndex = index
    lastKnownPosition = 0
    loadedIndex = null
    // The native player emits playback-track-changed while seeking, before the
    // new source reports its buffering state.
    emit(Event.PlaybackTrackChanged, info)
    loadCurrent('load')
  }

  function nextIndexForSkip() {
    if (currentIndex == null) return null
    if (repeatMode === RepeatMode.Track) return currentIndex
    if (currentIndex + 1 < queue.length) return currentIndex + 1
    if (repeatMode === RepeatMode.Queue && queue.length > 0) return 0
    return null
  }

  function previousIndexForSkip() {
    if (currentIndex == null) return null
    if (repeatMode === RepeatMode.Track) return currentIndex
    if (currentIndex - 1 >= 0) return currentIndex - 1
    if (repeatMode === RepeatMode.Queue && queue.length > 0) return queue.length - 1
    return null
  }

  async function skipToNext() {
    if (!setup) return
    const next = nextIndexForSkip()
    if (next == null) throw makeError('queue_exhausted', 'There is no tracks left to play')
    await skip(next)
  }

  async function skipToPrevious() {
    if (!setup) return
    const previous = previousIndexForSkip()
    if (previous == null) throw makeError('no_previous_track', 'There is no previous track')
    await skip(previous)
  }

  // MARK: - public API: playback control

  async function play() {
    if (!setup) return
    playWhenReady = true
    if (currentIndex == null) return
    if (loadedIndex !== currentIndex || !audio) {
      loadCurrent('load')
      return
    }
    if (state === State.Connecting) {
      // The play intent arrived while the source was still loading (paused
      // load); ExoPlayer reports BUFFERING once playWhenReady flips to true.
      setState(State.Buffering)
    }
    if (pendingSource) {
      // A local file is still being read; the resolution continuation starts
      // playback once the blob URL is assigned.
      return
    }
    if (audio.paused || audio.ended) startPlayback(loadGeneration)
  }

  async function pause() {
    if (!setup) return
    playWhenReady = false
    clearAutoplayRetry()
    if (audio && !audio.paused) {
      try {
        audio.pause()
      } catch (err) {}
    }
    if (state === State.Playing || state === State.Buffering) setState(State.Paused)
  }

  async function stop() {
    if (!setup) return
    playWhenReady = false
    clearAutoplayRetry()
    // ExoPlayback.stop(): player.stop(); setPlayWhenReady(false); seekTo(0).
    // lastKnownWindow / lastKnownPosition are reset to INDEX_UNSET, so the next
    // skip reports no previous `track`.
    lastKnownIndex = null
    lastKnownPosition = -1
    pendingSeek = null
    clearResolveTimer()
    pendingSource = false
    loadGeneration++
    // ExoPlayback.stop() sets prepared=false: the element must be (re)loaded by
    // the next play()/seekTo()/skip() rather than resumed from stale state. This
    // also makes sure a stopped local track is resolved again (cached blob).
    loadedIndex = null
    if (audio) {
      try {
        audio.pause()
      } catch (err) {}
      try {
        if (typeof audio.readyState !== 'number' || audio.readyState >= 1) audio.currentTime = 0
      } catch (err) {}
    }
    setState(State.None)
  }

  async function seekTo(position) {
    if (!setup || currentIndex == null) return
    const value = Number(position)
    if (!isFinite(value)) return
    const target = value < 0 ? 0 : value
    if (loadedIndex !== currentIndex || !audio) loadCurrent('load')
    pendingSeek = target
    // While a local file is being resolved, keep the target pending for the
    // new source; never seek the previous source still attached to the element.
    if (audio && !pendingSource && (typeof audio.readyState !== 'number' || audio.readyState >= 1)) applyPendingSeek()
    syncMediaSession()
  }

  async function setVolume(level) {
    if (!setup) return
    const next = Number(level)
    if (!isFinite(next)) return
    volume = next
    applyAudioSettings()
  }

  async function setRate(value) {
    if (!setup) return
    const next = Number(value)
    if (!isFinite(next) || next <= 0) return
    rate = next
    applyAudioSettings()
    syncMediaSession()
  }

  async function setRepeatMode(mode) {
    if (!setup) return repeatMode
    if (mode === RepeatMode.Off || mode === RepeatMode.Track || mode === RepeatMode.Queue) repeatMode = mode
    else {
      const numeric = Number(mode)
      if (numeric === RepeatMode.Off || numeric === RepeatMode.Track || numeric === RepeatMode.Queue) repeatMode = numeric
    }
    return repeatMode
  }

  // MARK: - public API: options / metadata

  async function updateOptions(nextOptions) {
    options = Object.assign({}, options, nextOptions || {})
  }

  async function updateMetadataForTrack(trackIndex, metadata) {
    if (!setup) return
    const index = Number(trackIndex)
    if (typeof trackIndex !== 'number' || !isFinite(index) || Math.floor(index) !== index || index < 0 || index >= queue.length) {
      throw makeError('index_out_of_bounds', 'The index is out of bounds')
    }
    const merged = Object.assign({}, queue[index], metadata || {})
    if (merged.artwork !== undefined) merged.artwork = resolveAssetUrl(merged.artwork)
    if (merged.url !== undefined) merged.url = resolveAssetUrl(merged.url)
    queue[index] = merged
    if (index === currentIndex) {
      nowPlaying = Object.assign({}, nowPlaying || {}, metadata || {})
      if (nowPlaying.artwork !== undefined) nowPlaying.artwork = resolveAssetUrl(nowPlaying.artwork)
      applyNowPlaying()
      syncMediaSession()
    }
  }

  async function clearNowPlayingMetadata() {
    if (!setup) return
    nowPlaying = null
    applyNowPlaying()
  }

  async function updateNowPlayingMetadata(metadata, playing) {
    if (!setup) return
    const next = Object.assign({}, metadata || {})
    if (next.artwork !== undefined) next.artwork = resolveAssetUrl(next.artwork)
    nowPlaying = next
    applyNowPlaying()
    syncMediaSession()
  }

  async function updateNowPlayingTitles(titles) {
    if (!setup) return
    const input = titles || {}
    const next = Object.assign({}, nowPlaying || {})
    if (input.title !== undefined) next.title = input.title
    if (input.artist !== undefined) next.artist = input.artist
    if (input.album !== undefined) next.album = input.album
    if (input.lyric !== undefined) next.lyric = input.lyric
    nowPlaying = next
    applyNowPlaying()
    syncMediaSession()
  }

  // MARK: - public API: getters
  //
  // The fork's JS wrapper returns Promises for every getter (the native bridge
  // is asynchronous). Some app code calls `.then()` on them directly, e.g.
  // src/plugins/player/hook.ts: `TrackPlayer.getState().then(...)`, so the
  // public getters MUST return Promises. The synchronous `read*` helpers below
  // are used internally (state transitions, Media Session, bridge) where a
  // microtask would be wrong.

  async function getVolume() {
    return volume
  }

  async function getRate() {
    if (!setup) return 0
    return rate
  }

  async function getTrack(trackIndex) {
    if (!setup) return null
    if (typeof trackIndex !== 'number' || !isFinite(trackIndex) || Math.floor(trackIndex) !== trackIndex) return null
    if (trackIndex < 0 || trackIndex >= queue.length) return null
    return cloneTrack(queue[trackIndex])
  }

  async function getQueue() {
    if (!setup) return []
    return queue.map(cloneTrack)
  }

  async function getCurrentTrack() {
    if (!setup) return null
    return currentIndex == null ? null : currentIndex
  }

  async function getDuration() {
    return readDuration()
  }

  async function getBufferedPosition() {
    return readBufferedPosition()
  }

  async function getPosition() {
    return readPosition()
  }

  async function getState() {
    return readState()
  }

  async function getRepeatMode() {
    return readRepeatMode()
  }

  function readDuration() {
    if (!setup || currentIndex == null) return 0
    const track = queue[currentIndex]
    // ExoPlayback.getDuration(): a known track duration wins over the media
    // element's own duration.
    if (track && typeof track.duration === 'number' && isFinite(track.duration) && track.duration > 0) return track.duration
    // While a local file is being read, the element still holds the previous
    // source; report the new track's declared duration only.
    if (loadedIndex === currentIndex && audio && !pendingSource) {
      let duration = NaN
      try {
        duration = audio.duration
      } catch (err) {
        duration = NaN
      }
      if (isFiniteNumber(duration) && duration > 0) return duration
    }
    return 0
  }

  function readBufferedPosition() {
    if (!setup || currentIndex == null) return 0
    if (loadedIndex !== currentIndex || !audio || pendingSource) return 0
    let buffered = null
    try {
      buffered = audio.buffered
    } catch (err) {
      buffered = null
    }
    if (!buffered || typeof buffered.length !== 'number' || buffered.length <= 0) return 0
    const position = readPosition()
    let maxEnd = 0
    let containing = -1
    for (let i = 0; i < buffered.length; i++) {
      let start = 0
      let end = 0
      try {
        start = buffered.start(i)
        end = buffered.end(i)
      } catch (err) {
        continue
      }
      if (!isFiniteNumber(end) || end <= 0) continue
      if (end > maxEnd) maxEnd = end
      if (position >= start - 0.25 && position <= end + 0.25) containing = end
    }
    let result = containing >= 0 ? containing : maxEnd
    const duration = readDuration()
    // Clamp to the duration so useBufferProgress() sees buffered == duration
    // exactly once the file is fully buffered.
    if (duration > 0 && result > duration) result = duration
    return result > 0 ? result : 0
  }

  function readPosition() {
    if (!setup || currentIndex == null) return 0
    if (loadedIndex !== currentIndex || !audio || pendingSource) return pendingSeek != null ? pendingSeek : 0
    if (pendingSeek != null) return pendingSeek
    let position = NaN
    try {
      position = audio.currentTime
    } catch (err) {
      position = NaN
    }
    return isFiniteNumber(position) && position >= 0 ? position : 0
  }

  function readState() {
    if (!setup) return State.None
    return state
  }

  function readRepeatMode() {
    if (!setup) return RepeatMode.Off
    return repeatMode
  }

  async function isCached(url) {
    // UWP: the host's disk cache checks bridge file existence for
    // `cache:/audio/<hash>.<ext>` (see cache-module.ts). In a plain browser (or
    // Android-style host without the hook) there is no media disk cache, so
    // preloadNextMusic() falls back to checkUrl().
    const cache = getMediaCacheHooks()
    if (!cache || typeof cache.isCached !== 'function' || typeof url !== 'string' || !url) return false
    try {
      return !!(await cache.isCached(url))
    } catch (err) {
      return false
    }
  }

  async function getCacheSize() {
    // Bytes currently stored under cache:/audio.
    const cache = getMediaCacheHooks()
    if (!cache || typeof cache.getCacheSize !== 'function') return 0
    try {
      const size = Number(await cache.getCacheSize())
      return isFinite(size) && size > 0 ? size : 0
    } catch (err) {
      return 0
    }
  }

  async function clearCache() {
    // Forget per-session download attempts so tracks can be cached again.
    cacheRequests = {}
    const cache = getMediaCacheHooks()
    if (!cache || typeof cache.clearCache !== 'function') return
    try {
      await cache.clearCache()
    } catch (err) {}
  }

  const TrackPlayer = {
    // General
    setupPlayer: setupPlayer,
    destroy: destroy,
    registerPlaybackService: registerPlaybackService,
    addEventListener: addEventListener,
    // Queue
    add: add,
    remove: remove,
    removeUpcomingTracks: removeUpcomingTracks,
    skip: skip,
    skipToNext: skipToNext,
    skipToPrevious: skipToPrevious,
    // Control center / notifications / metadata
    updateOptions: updateOptions,
    updateMetadataForTrack: updateMetadataForTrack,
    clearNowPlayingMetadata: clearNowPlayingMetadata,
    updateNowPlayingMetadata: updateNowPlayingMetadata,
    updateNowPlayingTitles: updateNowPlayingTitles,
    // Playback
    reset: reset,
    play: play,
    pause: pause,
    stop: stop,
    seekTo: seekTo,
    setVolume: setVolume,
    setRate: setRate,
    setRepeatMode: setRepeatMode,
    // Getters
    getVolume: getVolume,
    getRate: getRate,
    getTrack: getTrack,
    getQueue: getQueue,
    getCurrentTrack: getCurrentTrack,
    getDuration: getDuration,
    getBufferedPosition: getBufferedPosition,
    getPosition: getPosition,
    getState: getState,
    getRepeatMode: getRepeatMode,
    isCached: isCached,
    getCacheSize: getCacheSize,
    clearCache: clearCache,
  }

  return TrackPlayer
}

// The app-facing singleton. No audio element is created until setupPlayer(), so
// importing this module in Node (tests, SSR) is side-effect free.
const TrackPlayer = createTrackPlayer({ bridge: true })

export { Capability, Event, PitchAlgorithm, RatingType, RepeatMode, State, TrackType }
export { TrackPlayer }
export default TrackPlayer
