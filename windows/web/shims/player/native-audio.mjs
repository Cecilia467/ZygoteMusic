// HTMLAudioElement-compatible adapter backed by the UWP shell's native
// Windows.Media.Playback.MediaPlayer (BridgeHost.Media.cs / NativeAudioHost.cs).
//
// The WebView's <audio> element is suspended/throttled when the UWP app is in
// the background and on Windows 10 Mobile it cannot keep playing at all. The
// native MediaPlayer (AudioCategory=Media + the backgroundMediaPlayback
// capability) continues in the background and is driven by the same system
// media controls that MediaSessionHost exposes.
//
// The adapter implements the subset of HTMLAudioElement used by
// shims/player/engine.mjs: src/load/play/pause/currentTime/duration/paused/
// ended/readyState/buffered/error/volume/playbackRate and the media events.
// It never touches the DOM, so it can be tested with a mock bridge.

export function createNativeAudio(globalObject) {
  var g = globalObject || (typeof globalThis !== 'undefined' ? globalThis : null)
  if (!g) return null
  var bridge = null
  try {
    bridge = g.__ZYGOTE_BRIDGE__
  } catch (err) {
    bridge = null
  }
  if (!bridge || typeof bridge.request !== 'function') return null

  var listeners = {}
  var disposed = false
  var loadSeq = 0
  var lastNativeState = ''

  var state = {
    src: '',
    paused: true,
    ended: false,
    readyState: 0,
    currentTime: 0,
    duration: NaN,
    volume: 1,
    playbackRate: 1,
    defaultPlaybackRate: 1,
    error: null,
    bufferedEnd: 0,
    preload: 'auto',
  }

  function emit(type, event) {
    var list = listeners[type]
    if (!list || !list.length) return
    var copy = list.slice()
    for (var i = 0; i < copy.length; i++) {
      try {
        copy[i].call(audio, event || { type: type, target: audio })
      } catch (err) {
        if (g.console && typeof g.console.error === 'function') {
          try { g.console.error('[native-audio] listener failed for ' + type, err) } catch (err2) {}
        }
      }
    }
  }

  function request(method, params) {
    if (disposed) return Promise.reject(new Error('native audio disposed'))
    return Promise.resolve(bridge.request(method, params || {}, { timeoutMs: 10000 }))
  }

  function processState(payload) {
    if (!payload || typeof payload !== 'object' || disposed) return
    var nextState = typeof payload.state === 'string' ? payload.state : ''
    var previousState = lastNativeState

    var position = Number(payload.positionMs) / 1000
    if (isFinite(position) && position >= 0) {
      if (Math.abs(position - state.currentTime) >= 0.001) {
        state.currentTime = position
        emit('timeupdate', { type: 'timeupdate', target: audio })
      }
    }
    var duration = Number(payload.durationMs) / 1000
    if (isFinite(duration) && duration > 0) {
      if (!(Math.abs(duration - state.duration) < 0.001)) {
        state.duration = duration
        emit('durationchange', { type: 'durationchange', target: audio })
      }
    }
    var buffered = Number(payload.bufferedMs) / 1000
    if (isFinite(buffered) && buffered >= 0) {
      state.bufferedEnd = buffered
      bufferedRanges.length = buffered > 0 ? 1 : 0
    }
    if (payload.seeked) emit('seeked', { type: 'seeked', target: audio })

    if (nextState && nextState !== previousState) {
      lastNativeState = nextState
      switch (nextState) {
        case 'opened':
          state.readyState = 4
          state.error = null
          emit('loadedmetadata', { type: 'loadedmetadata', target: audio })
          emit('durationchange', { type: 'durationchange', target: audio })
          emit('canplay', { type: 'canplay', target: audio })
          emit('canplaythrough', { type: 'canplaythrough', target: audio })
          break
        case 'playing':
          state.paused = false
          state.ended = false
          state.readyState = 4
          state.error = null
          emit('playing', { type: 'playing', target: audio })
          break
        case 'paused':
          if (!state.paused) {
            state.paused = true
            emit('pause', { type: 'pause', target: audio })
          }
          break
        case 'buffering':
          emit('waiting', { type: 'waiting', target: audio })
          break
        case 'ended':
          state.ended = true
          state.paused = true
          emit('ended', { type: 'ended', target: audio })
          break
        case 'error':
          state.paused = true
          state.error = { code: 4, message: String(payload.error || 'Playback failed') }
          emit('error', { type: 'error', target: audio })
          break
        case 'idle':
          state.paused = true
          state.readyState = 0
          break
        default:
          break
      }
    } else if (nextState === 'error' && payload.error && state.error) {
      state.error = { code: 4, message: String(payload.error) }
    }
  }

  function onNativeState(payload) {
    processState(payload)
  }

  var unsubscribe = null
  if (typeof bridge.on === 'function') {
    try { unsubscribe = bridge.on('audio.state', onNativeState) } catch (err) { unsubscribe = null }
  }

  function configure() {
    try {
      var pending = request('audio.configure', { volume: state.volume, rate: state.playbackRate })
      if (pending && typeof pending.catch === 'function') pending.catch(function () {})
    } catch (err) {}
  }

  var bufferedRanges = {
    length: 0,
    start: function () { return 0 },
    end: function () { return state.bufferedEnd },
  }

  var audio = {
    get src() { return state.src },
    set src(value) {
      var next = value == null ? '' : String(value)
      state.src = next
      state.paused = true
      state.ended = false
      state.readyState = 0
      state.currentTime = 0
      state.duration = NaN
      state.error = null
      state.bufferedEnd = 0
      lastNativeState = ''
      bufferedRanges.length = 0
      loadSeq++
    },
    get preload() { return state.preload },
    set preload(value) { state.preload = String(value == null ? '' : value) },
    get paused() { return state.paused },
    get ended() { return state.ended },
    get readyState() { return state.readyState },
    get currentTime() { return state.currentTime },
    set currentTime(value) {
      var next = Number(value)
      if (!isFinite(next) || next < 0) return
      state.currentTime = next
      state.ended = false
      try {
        var pending = request('audio.seek', { positionMs: Math.round(next * 1000) })
        if (pending && typeof pending.catch === 'function') pending.catch(function () {})
      } catch (err) {}
    },
    get duration() { return state.duration },
    get buffered() { return bufferedRanges },
    get error() { return state.error },
    get volume() { return state.volume },
    set volume(value) {
      var next = Number(value)
      if (!isFinite(next)) return
      state.volume = Math.max(0, Math.min(1, next))
      configure()
    },
    get playbackRate() { return state.playbackRate },
    set playbackRate(value) {
      var next = Number(value)
      if (!isFinite(next) || next <= 0) return
      state.playbackRate = Math.max(0.25, Math.min(4, next))
      configure()
    },
    get defaultPlaybackRate() { return state.defaultPlaybackRate },
    set defaultPlaybackRate(value) {
      var next = Number(value)
      if (isFinite(next) && next > 0) state.defaultPlaybackRate = next
    },
    load: function () {
      var seq = ++loadSeq
      state.readyState = 0
      state.error = null
      state.ended = false
      state.paused = true
      state.currentTime = 0
      state.duration = NaN
      state.bufferedEnd = 0
      lastNativeState = ''
      bufferedRanges.length = 0
      if (!state.src) {
        try {
          var stop = request('audio.stop')
          if (stop && typeof stop.catch === 'function') stop.catch(function () {})
        } catch (err) {}
        return
      }
      var pending
      try {
        pending = request('audio.load', { url: state.src })
      } catch (err) {
        pending = Promise.reject(err)
      }
      pending.then(function (result) {
        if (seq !== loadSeq || disposed) return
        // State transitions are delivered through the audio.state event stream;
        // the RPC result can be a slightly older snapshot (e.g. "opening").
        if (result && result.state === 'error') processState(result)
      }, function (err) {
        if (seq !== loadSeq || disposed) return
        state.paused = true
        state.error = { code: 4, message: String((err && (err.message || err.code)) || err || 'Unable to load audio') }
        lastNativeState = 'error'
        emit('error', { type: 'error', target: audio })
      })
    },
    play: function () {
      state.paused = false
      state.ended = false
      var pending
      try {
        pending = request('audio.play')
      } catch (err) {
        pending = Promise.reject(err)
      }
      return pending.then(function (result) {
        // Ignore the RPC snapshot here: a "paused" snapshot racing ahead of the
        // asynchronous MediaPlayer.Play() must not look like an OS-initiated pause.
        return result
      }, function (err) {
        state.paused = true
        throw err
      })
    },
    pause: function () {
      state.paused = true
      try {
        var pending = request('audio.pause')
        if (pending && typeof pending.catch === 'function') pending.catch(function () {})
      } catch (err) {}
    },
    addEventListener: function (type, handler) {
      if (typeof handler !== 'function') return
      var list = listeners[type]
      if (!list) { list = []; listeners[type] = list }
      if (list.indexOf(handler) < 0) list.push(handler)
    },
    removeEventListener: function (type, handler) {
      var list = listeners[type]
      if (!list) return
      var index = list.indexOf(handler)
      if (index >= 0) list.splice(index, 1)
    },
    removeAttribute: function (name) {
      if (String(name).toLowerCase() === 'src') {
        audio.src = ''
      }
    },
    dispatchEvent: function (event) {
      if (!event || !event.type) return true
      emit(event.type, event)
      return true
    },
    dispose: function () {
      if (disposed) return
      disposed = true
      if (typeof unsubscribe === 'function') {
        try { unsubscribe() } catch (err) {}
      }
      unsubscribe = null
      try {
        var stop = request('audio.stop')
        if (stop && typeof stop.catch === 'function') stop.catch(function () {})
      } catch (err) {}
    },
  }

  try {
    g.__ZYGOTE_NATIVE_AUDIO_ACTIVE__ = true
    g.__ZYGOTE_NATIVE_AUDIO__ = {
      available: true,
      getState: function () { return request('audio.getState') },
      getStatus: function () {
        return {
          state: lastNativeState,
          paused: state.paused,
          ended: state.ended,
          readyState: state.readyState,
          currentTime: state.currentTime,
          duration: state.duration,
          bufferedEnd: state.bufferedEnd,
          error: state.error,
          src: state.src,
        }
      },
    }
  } catch (err) {}

  return audio
}
