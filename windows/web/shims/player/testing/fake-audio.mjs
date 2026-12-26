// Deterministic HTMLAudioElement double for the player engine tests.
//
// This file lives under shims/player/testing/ only so it stays inside the
// player engine's write scope; it is never imported by the app or bundled by
// Vite. The fake implements the small slice of HTMLMediaElement the engine
// touches (src/load/play/pause/currentTime/duration/buffered/events) with
// browser-like asynchronous `playing` / AbortError semantics.

function namedError(name, message) {
  const err = new Error(message || name)
  err.name = name
  return err
}

function makeTimeRanges(ranges) {
  const list = (ranges || [])
    .map(function (range) {
      return [Number(range[0]), Number(range[1])]
    })
    .sort(function (a, b) {
      return a[0] - b[0]
    })
  return {
    length: list.length,
    start: function (index) {
      return list[index][0]
    },
    end: function (index) {
      return list[index][1]
    },
  }
}

export class FakeAudio {
  constructor(options) {
    const opts = options || {}
    this._listeners = new Map()
    this.preload = ''
    this.volume = 1
    this.playbackRate = 1
    this.defaultPlaybackRate = 1
    this._currentTime = 0
    this.duration = NaN
    this.paused = true
    this.ended = false
    this.readyState = 0
    this.error = null
    this._buffered = makeTimeRanges([])
    this._src = ''
    this.playCalls = 0
    this.pauseCalls = 0
    this.loadCalls = 0
    // autoPlay: play() emits 'playing' on the next microtask (like a browser
    // that can start immediately). Set false to drive events manually.
    this.autoPlay = opts.autoPlay !== false
    // blockPlay: play() rejects with NotAllowedError (autoplay policy).
    this.blockPlay = false
    this.blockPlayName = 'NotAllowedError'
    this._pendingPlay = null
    this.removedAttributes = []
  }

  get src() {
    return this._src
  }

  set src(value) {
    this._src = value == null ? '' : String(value)
  }

  get currentTime() {
    return this._currentTime
  }

  set currentTime(value) {
    const next = Number(value)
    if (!isFinite(next)) return
    const previous = this._currentTime
    this._currentTime = next
    // Real engines queue seeking/seeked asynchronously; a synchronous 'seeked'
    // is deterministic and exercises the same engine path.
    if (previous !== next && this.readyState >= 1) this.emit('seeked')
  }

  get buffered() {
    return this._buffered
  }

  setBuffered(ranges) {
    this._buffered = makeTimeRanges(ranges)
  }

  addEventListener(type, listener) {
    let set = this._listeners.get(type)
    if (!set) {
      set = new Set()
      this._listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type, listener) {
    const set = this._listeners.get(type)
    if (set) set.delete(listener)
  }

  listenerCount(type) {
    const set = this._listeners.get(type)
    return set ? set.size : 0
  }

  emit(type, event) {
    const set = this._listeners.get(type)
    if (!set || set.size === 0) return
    const payload = Object.assign({ type: type, target: this }, event || {})
    const snapshot = Array.from(set)
    for (let i = 0; i < snapshot.length; i++) snapshot[i](payload)
  }

  // --- HTMLMediaElement surface used by the engine -------------------------

  play() {
    this.playCalls++
    if (this.error) return Promise.reject(namedError('NotSupportedError', 'The element has no supported sources.'))
    if (this.blockPlay) return Promise.reject(namedError(this.blockPlayName, 'play() failed because the user did not interact with the document first.'))
    // The spec sets paused=false synchronously; 'playing' is queued.
    this.paused = false
    if (!this.autoPlay) return Promise.resolve()
    if (this._pendingPlay) {
      const previous = this._pendingPlay
      this._pendingPlay = null
      previous.reject(namedError('AbortError', 'The play() request was interrupted by a new load request.'))
    }
    return new Promise((resolve, reject) => {
      const pending = { resolve: resolve, reject: reject }
      this._pendingPlay = pending
      Promise.resolve().then(() => {
        if (this._pendingPlay !== pending) return
        this._pendingPlay = null
        if (this.error) {
          reject(namedError('NotSupportedError', 'The element has no supported sources.'))
          return
        }
        this.paused = false
        this.ended = false
        // Playing implies the element has data (HAVE_ENOUGH_DATA in a browser).
        this.readyState = 4
        this.emit('playing')
        resolve()
      })
    })
  }

  pause() {
    this.pauseCalls++
    const wasPlaying = this.paused === false
    this.paused = true
    if (this._pendingPlay) {
      const pending = this._pendingPlay
      this._pendingPlay = null
      pending.reject(namedError('AbortError', 'The play() request was interrupted by a call to pause().'))
    }
    if (wasPlaying) this.emit('pause')
  }

  load() {
    this.loadCalls++
    if (this._pendingPlay) {
      const pending = this._pendingPlay
      this._pendingPlay = null
      pending.reject(namedError('AbortError', 'The play() request was interrupted by a call to load().'))
    }
    this.readyState = 0
    this.duration = NaN
    this._currentTime = 0
    this.ended = false
    this.error = null
    this.paused = true
    this._buffered = makeTimeRanges([])
  }

  removeAttribute(name) {
    this.removedAttributes.push(name)
    if (name === 'src') this._src = ''
  }

  // --- test drivers ---------------------------------------------------------

  // Metadata + enough data to play. Fires the same event order a browser does.
  ready(duration) {
    this.duration = Number(duration)
    this.readyState = 4
    this.error = null
    this.emit('durationchange')
    this.emit('loadedmetadata')
    this.emit('canplay')
    this.emit('canplaythrough')
    return this
  }

  // Manually emit 'playing' (for autoPlay=false or after a simulated stall).
  simulatePlaying() {
    if (this.error) return this
    this.paused = false
    this.ended = false
    this.readyState = 4
    this.emit('playing')
    return this
  }

  // Emit 'waiting' as if the network stalled mid-playback.
  simulateWaiting() {
    this.emit('waiting')
    return this
  }

  // Reach the end of the media resource: fires 'ended' (browsers do not fire
  // 'pause' for natural end; paused becomes true).
  finish() {
    const end = isFinite(this.duration) && this.duration > 0 ? this.duration : this._currentTime
    this._currentTime = end
    this.paused = true
    this.ended = true
    this.emit('timeupdate')
    this.emit('ended')
    return this
  }

  // Fail the current resource with a MediaError code (1 abort, 2 network,
  // 3 decode, 4 src not supported).
  fail(code, message) {
    const numeric = code == null ? 4 : code
    this.error = { code: numeric, message: message || 'Media error ' + numeric }
    this.paused = true
    this.emit('error')
    return this
  }

  // Move the playhead without a seek (progress simulation).
  advanceTo(seconds) {
    this._currentTime = Number(seconds)
    this.emit('timeupdate')
    return this
  }
}

// Let queued promise continuations and timers settle.
export async function flush(times) {
  const count = times || 16
  for (let i = 0; i < count; i++) await Promise.resolve()
  await new Promise(function (resolve) {
    setTimeout(resolve, 0)
  })
}

export { namedError }
