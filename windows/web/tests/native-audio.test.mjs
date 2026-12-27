// Tests for the UWP native MediaPlayer HTMLAudioElement adapter.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createNativeAudio } from '../shims/player/native-audio.mjs'

function setup(failLoad = false) {
  const requests = []
  const listeners = {}
  const bridge = {
    available: true,
    request(method, params) {
      requests.push({ method, params })
      if (method === 'audio.load') {
        if (failLoad) return Promise.reject(new Error('file not found'))
        return Promise.resolve({ state: 'opening', positionMs: 0, durationMs: 0 })
      }
      if (method === 'audio.getState') return Promise.resolve({ state: 'playing', positionMs: 1000, durationMs: 5000 })
      return Promise.resolve({ state: 'paused' })
    },
    on(event, listener) {
      ;(listeners[event] || (listeners[event] = [])).push(listener)
      return () => {
        const list = listeners[event]
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
    },
  }
  const g = { __ZYGOTE_BRIDGE__: bridge, console: { error() {} } }
  const audio = createNativeAudio(g)
  const emit = (payload) => { for (const listener of (listeners['audio.state'] || []).slice()) listener(payload) }
  return { g, audio, requests, emit }
}

const tick = () => new Promise((resolve) => setImmediate(resolve))

test('native audio adapter loads through the bridge and maps media events', async() => {
  const { g, audio, requests, emit } = setup()
  assert.ok(audio)
  assert.equal(g.__ZYGOTE_NATIVE_AUDIO_ACTIVE__, true)
  const events = []
  for (const type of ['loadedmetadata', 'durationchange', 'canplay', 'canplaythrough', 'playing', 'pause', 'waiting', 'ended', 'error', 'timeupdate', 'seeked']) {
    audio.addEventListener(type, () => events.push(type))
  }
  audio.src = 'cache:/audio/abc.mp3'
  audio.load()
  await tick()
  assert.equal(requests[0].method, 'audio.load')
  assert.equal(requests[0].params.url, 'cache:/audio/abc.mp3')
  assert.equal(audio.readyState, 0)
  assert.equal(audio.paused, true)

  emit({ state: 'opening', positionMs: 0, durationMs: 0 })
  emit({ state: 'opened', positionMs: 0, durationMs: 213000, bufferedMs: 1000 })
  assert.equal(audio.readyState, 4)
  assert.equal(audio.duration, 213)
  assert.ok(events.includes('loadedmetadata'))
  assert.ok(events.includes('canplay'))
  emit({ state: 'paused', positionMs: 0, durationMs: 213000 })
  emit({ state: 'playing', positionMs: 1000, durationMs: 213000, bufferedMs: 5000 })
  assert.equal(audio.paused, false)
  assert.equal(audio.ended, false)
  assert.equal(audio.currentTime, 1)
  assert.equal(audio.buffered.length, 1)
  assert.equal(audio.buffered.end(0), 5)
  assert.ok(events.includes('playing'))
  assert.ok(events.includes('timeupdate'))

  audio.currentTime = 30
  assert.equal(requests.some((r) => r.method === 'audio.seek' && r.params.positionMs === 30000), true)
  emit({ state: 'playing', positionMs: 30000, durationMs: 213000, seeked: true })
  assert.ok(events.includes('seeked'))
  assert.equal(audio.currentTime, 30)

  audio.volume = 0.4
  audio.playbackRate = 1.5
  assert.ok(requests.some((r) => r.method === 'audio.configure' && r.params.volume === 0.4 && r.params.rate === 1.5))
  assert.equal(audio.volume, 0.4)
  assert.equal(audio.playbackRate, 1.5)

  audio.pause()
  assert.equal(requests.some((r) => r.method === 'audio.pause'), true)
  assert.equal(audio.paused, true)

  audio.play()
  await tick()
  assert.equal(requests.some((r) => r.method === 'audio.play'), true)
  emit({ state: 'playing', positionMs: 30000, durationMs: 213000 })
  emit({ state: 'ended', positionMs: 213000, durationMs: 213000 })
  assert.equal(audio.ended, true)
  assert.equal(audio.paused, true)
  assert.ok(events.includes('ended'))

  audio.src = 'https://example.com/next.mp3'
  audio.load()
  await tick()
  emit({ state: 'error', error: 'unsupported format', durationMs: 0, positionMs: 0 })
  assert.equal(audio.error.code, 4)
  assert.match(audio.error.message, /unsupported format/)
  assert.ok(events.includes('error'))
})

test('native audio adapter reports load failures as media errors and stops on empty src', async() => {
  const { audio, requests } = setup(true)
  const events = []
  audio.addEventListener('error', () => events.push('error'))
  audio.src = 'temp:/missing.mp3'
  audio.load()
  await tick()
  assert.equal(audio.error.code, 4)
  assert.match(audio.error.message, /file not found/)
  assert.deepEqual(events, ['error'])
  assert.equal(audio.paused, true)
  audio.src = ''
  audio.load()
  await tick()
  assert.equal(requests.some((r) => r.method === 'audio.stop'), true)
  assert.equal(audio.readyState, 0)
})

test('native audio adapter keeps working after switching sources', async() => {
  const { audio, emit } = setup()
  audio.src = 'https://example.com/one.mp3'
  audio.load()
  audio.src = 'https://example.com/two.mp3'
  audio.load()
  await tick()
  // Late events from the old source are filtered by the shell generation check;
  // the adapter still accepts the new source's state.
  emit({ state: 'opening', positionMs: 0, durationMs: 0 })
  emit({ state: 'opened', positionMs: 0, durationMs: 1000 })
  assert.equal(audio.duration, 1)
})
