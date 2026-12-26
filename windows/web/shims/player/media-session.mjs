// Optional Media Session integration.
//
// Everything here is feature-detected and wrapped in try/catch: Windows 10
// Mobile's EdgeHTML 15 WebView has no navigator.mediaSession, and the app must
// keep working without it. On desktop Chromium / WebView2 the OS media keys and
// the system media overlay call the action handlers below; those handlers emit
// the same `remote-*` events the Android notification buttons emit, so the
// app's existing playback service handles them unchanged.

const ACTION_MAP = [
  ['play', 'remote-play', null],
  ['pause', 'remote-pause', null],
  ['stop', 'remote-stop', null],
  ['previoustrack', 'remote-previous', null],
  ['nexttrack', 'remote-next', null],
  ['seekto', 'remote-seek', 'seekTime'],
]

export function createMediaSession(globalObject, onAction) {
  let session = null
  let metadataCtor = null
  let metadata = null
  let attached = false

  try {
    const nav = globalObject && globalObject.navigator
    if (nav && nav.mediaSession && typeof nav.mediaSession === 'object') session = nav.mediaSession
    metadataCtor = globalObject && typeof globalObject.MediaMetadata === 'function' ? globalObject.MediaMetadata : null
  } catch (err) {
    session = null
  }

  function safe(fn) {
    try {
      fn()
    } catch (err) {
      // Media Session is an enhancement; never let it affect playback.
    }
  }

  function attach() {
    if (!session || attached) return
    attached = true
    for (let i = 0; i < ACTION_MAP.length; i++) {
      const action = ACTION_MAP[i][0]
      const eventName = ACTION_MAP[i][1]
      const detailKey = ACTION_MAP[i][2]
      safe(function () {
        if (typeof session.setActionHandler !== 'function') return
        session.setActionHandler(action, function (details) {
          if (detailKey) {
            const value = details && typeof details[detailKey] === 'number' ? details[detailKey] : null
            if (value === null || !isFinite(value)) return
            onAction(eventName, { position: value })
          } else {
            onAction(eventName, {})
          }
        })
      })
    }
  }

  function buildMetadata(nowPlaying) {
    if (!metadataCtor) return null
    const data = nowPlaying || {}
    const init = {}
    if (typeof data.title === 'string') init.title = data.title
    if (typeof data.artist === 'string') init.artist = data.artist
    if (typeof data.album === 'string') init.album = data.album
    if (typeof data.artwork === 'string' && data.artwork) init.artwork = [{ src: data.artwork }]
    try {
      return new metadataCtor(init)
    } catch (err) {
      return null
    }
  }

  function setMetadata(nowPlaying) {
    if (!session) return
    metadata = nowPlaying ? buildMetadata(nowPlaying) : null
    safe(function () {
      session.metadata = metadata
    })
  }

  function clearMetadata() {
    metadata = null
    if (!session) return
    safe(function () {
      session.metadata = null
    })
  }

  function setPlaybackState(value) {
    if (!session) return
    safe(function () {
      if (session.playbackState !== value) session.playbackState = value
    })
  }

  function setPositionState(duration, position, playbackRate) {
    if (!session || typeof session.setPositionState !== 'function') return
    safe(function () {
      session.setPositionState({
        duration: duration,
        playbackRate: playbackRate > 0 ? playbackRate : 1,
        position: position,
      })
    })
  }

  function dispose() {
    if (!session) return
    for (let i = 0; i < ACTION_MAP.length; i++) {
      const action = ACTION_MAP[i][0]
      safe(function () {
        if (typeof session.setActionHandler === 'function') session.setActionHandler(action, null)
      })
    }
    safe(function () {
      session.metadata = null
      if (session.playbackState !== 'none') session.playbackState = 'none'
    })
    attached = false
    metadata = null
  }

  return {
    available: !!session,
    attach: attach,
    setMetadata: setMetadata,
    clearMetadata: clearMetadata,
    setPlaybackState: setPlaybackState,
    setPositionState: setPositionState,
    dispose: dispose,
  }
}
