// UWP native media integration (U-1 / U-2): System Media Transport Controls + background execution.
//
// EdgeHTML 15/18 has no navigator.mediaSession, so media-session.mjs cannot expose the
// now-playing card, lock-screen / media-flyout metadata, timeline, hardware media keys or
// Bluetooth headset buttons on UWP. The native shell (BridgeHost.Media.cs + MediaSessionHost.cs)
// does: this module bridges the web player to it.
//
//   JS player state  -> bridge RPC "media.update" {title, artist, album, artwork, state,
//                        positionMs, durationMs, rate, hasTrack}
//   OS buttons       <- bridge event "media.button" {action: play|pause|stop|next|previous|seek,
//                        positionMs?} -> __ZYGOTE_PLAYER__.remotePlay()/remotePause()/remoteStop()/
//                        remoteNext()/remotePrevious()/remoteSeek(seconds)
//
// It subscribes to the existing `globalThis.__ZYGOTE_PLAYER__` bridge (installed by
// shims/player/engine.mjs when the app calls setupPlayer) and never modifies the engine. All
// work is feature-detected and guarded so browsers / Node tests / Windows 10 Mobile (where the
// native SMTC may be absent) keep working: failures only set diagnostics on
// `__ZYGOTE_NATIVE_MEDIA__.getStatus()`.

var MEDIA_EVENTS = {
  'playback-state': 1,
  'now-playing': 1,
  'playback-track-changed': 1,
  'playback-metadata-received': 1,
  'playback-error': 1,
  'playback-queue-ended': 1,
}

function getGlobal() {
  if (typeof globalThis !== 'undefined') return globalThis
  if (typeof window !== 'undefined') return window
  if (typeof self !== 'undefined') return self
  return null
}

function str(value) {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

function artworkUrl(value) {
  var s = str(value).trim()
  if (/^https?:\/\//i.test(s)) return s
  return ''
}

// TrackPlayer State enum values (shims/player/constants.mjs).
function stateName(value) {
  switch (Number(value)) {
    case 3:
      return 'playing'
    case 6:
    case 8:
      return 'buffering'
    case 2:
      return 'paused'
    case 1:
      return 'stopped'
    default:
      return 'none'
  }
}

export function installNativeMedia(globalObject) {
  var g = globalObject || getGlobal()
  if (!g) return null
  try {
    if (g.__ZYGOTE_NATIVE_MEDIA__) return g.__ZYGOTE_NATIVE_MEDIA__
  } catch (err) {}
  var host = null
  try {
    host = g.__ZYGOTE_UWP__
  } catch (err) {
    host = null
  }
  if (!host || host.platform !== 'uwp') return null

  var bridge = null
  var attachedPlayer = null
  var playerUnsubscribe = null
  var nowPlaying = null
  var lastPayload = null
  var lastError = ''
  var pushes = 0
  var pushFailures = 0
  var pushing = false
  var dirty = false
  var buttons = 0
  var lastAction = ''
  var buttonErrors = 0
  var playerAttachCount = 0
  var disposed = false
  var attachTimer = null
  var tickTimer = null
  var scheduleTimer = null
  var bridgeReady = false
  var buttonUnsubscribe = null

  function getBridge() {
    if (bridge && bridgeReady) return bridge
    try {
      var candidate = g.__ZYGOTE_BRIDGE__
      if (candidate && typeof candidate.request === 'function' && candidate.available !== false) {
        bridge = candidate
        bridgeReady = true
        wireButtons()
        return bridge
      }
    } catch (err) {}
    return null
  }

  function wireButtons() {
    if (buttonUnsubscribe || !bridge || typeof bridge.on !== 'function') return
    try {
      buttonUnsubscribe = bridge.on('media.button', onMediaButton)
    } catch (err) {
      buttonUnsubscribe = null
    }
  }

  function onMediaButton(payload) {
    var action = payload && typeof payload.action === 'string' ? payload.action.toLowerCase() : ''
    buttons++
    lastAction = action
    try {
      var player = attachedPlayer || g.__ZYGOTE_PLAYER__
      if (!player) return
      switch (action) {
        case 'play':
          if (typeof player.remotePlay === 'function') player.remotePlay()
          break
        case 'pause':
          if (typeof player.remotePause === 'function') player.remotePause()
          break
        case 'stop':
          if (typeof player.remoteStop === 'function') player.remoteStop()
          break
        case 'next':
          if (typeof player.remoteNext === 'function') player.remoteNext()
          break
        case 'previous':
          if (typeof player.remotePrevious === 'function') player.remotePrevious()
          break
        case 'seek': {
          var ms = Number(payload && payload.positionMs)
          if (isFinite(ms) && ms >= 0 && typeof player.remoteSeek === 'function') player.remoteSeek(ms / 1000)
          break
        }
        default:
          break
      }
      schedulePush(40)
    } catch (err) {
      buttonErrors++
    }
  }

  function onPlayerEvent(message) {
    if (!message || typeof message !== 'object') return
    if (message.type === 'now-playing') {
      nowPlaying = message.data && typeof message.data === 'object' ? message.data : null
    }
    // Any state / track / metadata event can change what the system card should show. Position
    // updates are sent by the ticker below while playing.
    if (MEDIA_EVENTS[message.type]) schedulePush(30)
  }

  function attachPlayer() {
    var player = null
    try {
      player = g.__ZYGOTE_PLAYER__
    } catch (err) {
      player = null
    }
    if (player && typeof player.subscribe === 'function') {
      if (attachedPlayer !== player || !playerUnsubscribe) {
        if (playerUnsubscribe) {
          try {
            playerUnsubscribe()
          } catch (err) {}
          playerUnsubscribe = null
        }
        attachedPlayer = player
        try {
          var unsub = player.subscribe(onPlayerEvent)
          playerUnsubscribe = typeof unsub === 'function' ? unsub : null
          playerAttachCount++
        } catch (err) {
          playerUnsubscribe = null
        }
        schedulePush(0)
      }
    } else if (attachedPlayer) {
      // The engine bridge was removed (destroy): clear the system card.
      attachedPlayer = null
      playerUnsubscribe = null
      nowPlaying = null
      schedulePush(0)
    }
  }

  function buildPayload() {
    var player = attachedPlayer
    var state = 0
    if (player) {
      try {
        state = player.getState()
      } catch (err) {
        state = 0
      }
    }
    var name = stateName(state)
    if (!player || name === 'none') {
      return {
        state: 'none',
        hasTrack: false,
        title: '',
        artist: '',
        album: '',
        artwork: '',
        positionMs: 0,
        durationMs: 0,
      }
    }
    var queue = []
    var index = null
    try {
      index = player.getCurrentTrack()
    } catch (err) {
      index = null
    }
    try {
      queue = player.getQueue() || []
    } catch (err) {
      queue = []
    }
    var track = index != null && queue && queue[index] ? queue[index] : null
    var meta = nowPlaying && typeof nowPlaying === 'object' ? nowPlaying : track || {}
    var position = 0
    var duration = 0
    try {
      position = Number(player.getPosition())
    } catch (err) {
      position = 0
    }
    try {
      duration = Number(player.getDuration())
    } catch (err) {
      duration = 0
    }
    if (!isFinite(position) || position < 0) position = 0
    if (!isFinite(duration) || duration < 0) duration = 0
    if (!(duration > 0) && track && isFinite(Number(track.duration)) && Number(track.duration) > 0) {
      duration = Number(track.duration)
    }
    var fallback = function (key) {
      return meta[key] !== undefined ? meta[key] : track ? track[key] : ''
    }
    return {
      state: name,
      hasTrack: true,
      title: str(fallback('title') || fallback('name') || ''),
      artist: str(fallback('artist') || ''),
      album: str(fallback('album') || ''),
      artwork: artworkUrl(fallback('artwork') || ''),
      positionMs: Math.max(0, Math.round(position * 1000)),
      durationMs: Math.max(0, Math.round(duration * 1000)),
    }
  }

  function sendPayload(payload) {
    var b = getBridge()
    if (!b || !payload) return Promise.resolve(false)
    if (pushing) {
      dirty = true
      return Promise.resolve(true)
    }
    pushing = true
    lastPayload = payload
    return Promise.resolve(b.request('media.update', payload, { timeoutMs: 8000 })).then(function () {
      pushes++
      lastError = ''
      pushing = false
      if (dirty) {
        dirty = false
        var next = buildPayload()
        if (next) return sendPayload(next).then(function () {
          return true
        })
      }
      return true
    }, function (err) {
      pushFailures++
      lastError = String((err && (err.message || err.code)) || err)
      pushing = false
      dirty = false
      return false
    })
  }

  function pushNow() {
    var payload = buildPayload()
    return sendPayload(payload)
  }

  function schedulePush(delay) {
    if (disposed) return
    if (scheduleTimer != null) return
    scheduleTimer = g.setTimeout(function () {
      scheduleTimer = null
      attachPlayer()
      pushNow()
    }, typeof delay === 'number' && delay >= 0 ? delay : 30)
  }

  function tick() {
    attachPlayer()
    if (!attachedPlayer) return
    var state = 0
    try {
      state = attachedPlayer.getState()
    } catch (err) {
      state = 0
    }
    // Keep the SMTC timeline moving while audio is playing/buffering.
    if (state === 3 || state === 6 || state === 8) pushNow()
  }

  function start() {
    if (disposed) return
    if (!getBridge()) {
      if (attachTimer == null) {
        attachTimer = g.setInterval(function () {
          if (disposed) return
          if (getBridge()) {
            g.clearInterval(attachTimer)
            attachTimer = null
            attachPlayer()
            pushNow()
          }
        }, 200)
      }
      return
    }
    attachPlayer()
    pushNow()
  }

  var api = {
    version: 1,
    native: true,
    refresh: function () {
      return pushNow()
    },
    push: function (payload) {
      // Diagnostic / explicit snapshot: same RPC path as the automatic player push.
      return sendPayload(payload || {})
    },
    getState: function () {
      var b = getBridge()
      if (!b) return Promise.reject(new Error('bridge unavailable'))
      return b.request('media.getState', {}, { timeoutMs: 8000 })
    },
    simulateButton: function (action, positionMs) {
      var b = getBridge()
      if (!b) return Promise.reject(new Error('bridge unavailable'))
      var params = { action: String(action || '') }
      if (typeof positionMs === 'number') params.positionMs = positionMs
      return b.request('media.simulateButton', params, { timeoutMs: 8000 })
    },
    getStatus: function () {
      return {
        installed: true,
        bridgeReady: bridgeReady,
        playerAttached: !!attachedPlayer,
        playerAttachCount: playerAttachCount,
        pushes: pushes,
        pushFailures: pushFailures,
        lastError: lastError,
        lastPayload: lastPayload,
        buttons: buttons,
        lastAction: lastAction,
        buttonErrors: buttonErrors,
        hostMobile: !!host.isMobile,
      }
    },
    dispose: function () {
      disposed = true
      if (attachTimer != null) {
        g.clearInterval(attachTimer)
        attachTimer = null
      }
      if (tickTimer != null) {
        g.clearInterval(tickTimer)
        tickTimer = null
      }
      if (scheduleTimer != null) {
        g.clearTimeout(scheduleTimer)
        scheduleTimer = null
      }
      if (playerUnsubscribe) {
        try {
          playerUnsubscribe()
        } catch (err) {}
        playerUnsubscribe = null
      }
      if (buttonUnsubscribe) {
        try {
          buttonUnsubscribe()
        } catch (err) {}
        buttonUnsubscribe = null
      }
    },
  }

  try {
    g.__ZYGOTE_NATIVE_MEDIA__ = api
  } catch (err) {}

  // Poll for the bridge / player bridge; both may appear slightly after this module loads.
  start()
  if (attachTimer == null) {
    attachTimer = g.setInterval(function () {
      if (disposed) {
        g.clearInterval(attachTimer)
        attachTimer = null
        return
      }
      attachPlayer()
    }, 400)
  }
  tickTimer = g.setInterval(tick, 1000)
  return api
}
