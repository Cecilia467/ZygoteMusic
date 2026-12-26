// Real-browser smoke test for the player engine over an actual
// HTMLAudioElement (not FakeAudio).
//
// Serves windows/web over localhost, loads the engine as an ES module in
// headless Edge (Chromium) and plays generated WAV data-URI tracks: verifies
// real `playing`/`ended` events, seek/progress/buffered values, the
// real->placeholder auto-advance payload the app service relies on, the
// Media Session feature detection and the __ZYGOTE_PLAYER__ bridge.
//
// Usage: node windows/web/tests/player-browser-smoke.mjs
// (Requires playwright-core + local Edge, same as tests/smoke.mjs. Not part of
// `node --test` because it launches a browser.)

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const port = 5211
const edgePath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p))
if (!edgePath) {
  console.error('Edge not found; skipping browser player smoke')
  process.exit(0)
}

function makeWavDataUri(seconds, freq) {
  const sampleRate = 8000
  const samples = Math.floor(seconds * sampleRate)
  const data = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 6000), i * 2)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return 'data:audio/wav;base64,' + Buffer.concat([header, data]).toString('base64')
}

const PAGE = [
  '<!doctype html><html><head><meta charset="utf-8"><title>player probe</title></head>',
  '<body><button id="tap" style="width:200px;height:80px">tap</button></body></html>',
].join('')

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0]
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(PAGE)
    return
  }
  if (url === '/shims/player/engine.mjs' || url === '/shims/player/constants.mjs' || url === '/shims/player/emitter.mjs' || url === '/shims/player/media-session.mjs') {
    try {
      const body = fs.readFileSync(path.join(webRoot, url.slice(1)))
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
      res.end(body)
    } catch (err) {
      res.writeHead(404)
      res.end('not found')
    }
    return
  }
  res.writeHead(404)
  res.end('not found')
})

const sleep = (ms) =>
  new Promise(function (resolve) {
    setTimeout(resolve, ms)
  })

let browser = null
let exitCode = 0
try {
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  browser = await chromium.launch({
    executablePath: edgePath,
    headless: true,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=msEdgeFirstRunExperience'],
  })
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } })
  const page = await context.newPage()
  const logs = []
  page.on('console', (msg) => logs.push('[' + msg.type() + '] ' + msg.text()))
  page.on('pageerror', (err) => logs.push('[pageerror] ' + (err.stack || err.message)))
  await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'load' })

  const realUri = makeWavDataUri(1.2, 440)
  const placeholderUri = makeWavDataUri(0.5, 220)

  const result = await page.evaluate(async (input) => {
    const mod = await import('/shims/player/engine.mjs')
    const TrackPlayer = mod.default
    const { Event, State } = mod
    const out = { events: [], trackChanges: [], states: [], remote: [], errors: [], mediaSession: false, steps: [] }
    out.mediaSession = typeof navigator !== 'undefined' && !!navigator.mediaSession
    const push = (name) => (payload) => {
      if (name === Event.PlaybackState) {
        out.states.push(payload.state)
        out.events.push({ name: name, payload: payload })
      } else if (name === Event.PlaybackTrackChanged) {
        out.trackChanges.push(payload)
        out.events.push({ name: name, payload: payload })
      } else if (name === Event.PlaybackError) {
        out.errors.push(payload)
        out.events.push({ name: name, payload: payload })
      } else {
        out.remote.push({ name: name, payload: payload })
        out.events.push({ name: name, payload: payload })
      }
    }
    for (const name of [Event.PlaybackState, Event.PlaybackTrackChanged, Event.PlaybackQueueEnded, Event.PlaybackError, Event.RemotePlay, Event.RemotePause, Event.RemoteNext, Event.RemotePrevious, Event.RemoteStop, Event.RemoteSeek]) {
      TrackPlayer.addEventListener(name, push(name))
    }
    const waitFor = async (predicate, timeoutMs) => {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        if (await predicate()) return true
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
      return false
    }
    await TrackPlayer.setupPlayer({ maxBuffer: 1000 })
    const realId = 'm1__//probe__//' + input.realUri
    const placeholderId = 'm1__//probe__//default'
    await TrackPlayer.add([
      { id: realId, url: input.realUri, title: 'Probe', artist: 'Probe', musicId: 'm1', duration: 0 },
      { id: placeholderId, url: input.placeholderUri, title: 'Probe', artist: 'Probe', musicId: 'm1', duration: 0 },
    ])
    await TrackPlayer.skip(0)
    out.steps.push('skipped')
    await TrackPlayer.play()
    // Wait for real playback to start. If autoplay is blocked, click the page
    // (the engine re-tries the pending play on the first user gesture).
    let started = await waitFor(async () => (await TrackPlayer.getState()) === State.Playing, 2000)
    if (!started) {
      document.getElementById('tap').click()
      started = await waitFor(async () => (await TrackPlayer.getState()) === State.Playing, 2000)
    }
    out.started = started
    out.statesAfterStart = out.states.slice()
    // getState() is a Promise; the app's hook uses .then().
    out.stateViaThen = await new Promise((resolve) => {
      TrackPlayer.getState().then(resolve)
    })
    // Real progress: the playhead advances. Headless Edge may take a few
    // hundred ms to start moving currentTime after the first `playing` event,
    // so poll for the first movement and record how long it took.
    const positionStart = Date.now()
    const samples = []
    let position = 0
    while (Date.now() - positionStart < 3000) {
      position = await TrackPlayer.getPosition()
      samples.push([Date.now() - positionStart, Math.round(position * 1000) / 1000, await TrackPlayer.getState()])
      if (position > 0.05) break
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    out.positionSamples = samples
    out.positionAfter250ms = position
    out.timeToFirstMovementMs = Date.now() - positionStart
    out.duration = await TrackPlayer.getDuration()
    out.buffered = await TrackPlayer.getBufferedPosition()
    // Seek within the real track.
    await TrackPlayer.seekTo(0.55)
    await new Promise((resolve) => setTimeout(resolve, 120))
    out.positionAfterSeek = await TrackPlayer.getPosition()
    // Let the real track finish: the engine must auto-advance to the
    // placeholder and emit { track: 0, position: ~1.2, nextTrack: 1 }.
    const advanced = await waitFor(async () => out.trackChanges.some((c) => c.nextTrack === 1), 4000)
    out.advanced = advanced
    out.currentAfterAdvance = await TrackPlayer.getCurrentTrack()
    out.stateAfterAdvance = await TrackPlayer.getState()
    out.durationAfterAdvance = await TrackPlayer.getDuration()
    out.trackChangesSnapshot = out.trackChanges.slice()
    // The app service would pause the placeholder now.
    await TrackPlayer.pause()
    out.stateAfterPause = await TrackPlayer.getState()
    out.statesAfterPause = out.states.slice()
    // Bridge + remote events.
    const bridge = window.__ZYGOTE_PLAYER__
    out.bridge = !!bridge
    if (bridge) {
      bridge.remotePause()
      bridge.remotePlay()
      bridge.remoteSeek(0.25)
      bridge.remoteNext()
      out.bridgeState = bridge.getState()
      out.bridgeCurrent = bridge.getCurrentTrack()
      out.bridgeQueueLength = bridge.getQueue().length
      out.bridgePosition = bridge.getPosition()
    }
    out.mediaSessionPlaybackState = out.mediaSession ? navigator.mediaSession.playbackState : 'n/a'
    await TrackPlayer.destroy()
    out.bridgeAfterDestroy = typeof window.__ZYGOTE_PLAYER__ !== 'undefined'
    return out
  }, { realUri: realUri, placeholderUri: placeholderUri })

  // --- Scenario 2: local track (temp:/local:/pick: path) through the host
  // resolver hook, over a real blob: URL and a real HTMLAudioElement. This is
  // the contract native/index.ts installs as
  // window.__ZYGOTE_RESOLVE_MEDIA_URL__ / __ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__
  // / __ZYGOTE_RELEASE_MEDIA_URL__.
  const localResult = await page.evaluate(async (input) => {
    const mod = await import('/shims/player/engine.mjs')
    const { createTrackPlayer, Event, State } = mod
    const bin = atob(input.wavBase64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
    const calls = { resolve: [], release: [] }
    window.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__ = function (url) {
      return /^(temp:|local:|pick:|file:)/.test(String(url))
    }
    window.__ZYGOTE_RESOLVE_MEDIA_URL__ = function (url) {
      calls.resolve.push(String(url))
      // Simulate the bridge/FS read latency before the cached blob URL is ready.
      return new Promise(function (resolve) {
        setTimeout(function () {
          resolve(blobUrl)
        }, 80)
      })
    }
    window.__ZYGOTE_RELEASE_MEDIA_URL__ = function (url) {
      calls.release.push(url === undefined ? '<all>' : String(url))
    }
    const tp = createTrackPlayer()
    const out = { states: [], trackChanges: [], errors: [], calls: calls }
    tp.addEventListener(Event.PlaybackState, (p) => out.states.push(p.state))
    tp.addEventListener(Event.PlaybackTrackChanged, (p) => out.trackChanges.push(p))
    tp.addEventListener(Event.PlaybackError, (p) => out.errors.push(p))
    const waitFor = async (predicate, timeoutMs) => {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        if (await predicate()) return true
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
      return false
    }
    await tp.setupPlayer()
    await tp.add([
      { id: 'm1__//localprobe__//temp:/download/probe.wav', url: 'temp:/download/probe.wav', title: 'Local', artist: 'Probe', musicId: 'm1', duration: 0 },
      { id: 'm1__//localprobe__//default', url: input.placeholderUri, title: 'Local', artist: 'Probe', musicId: 'm1', duration: 0 },
    ])
    await tp.skip(0)
    out.afterSkip = { state: await tp.getState(), position: await tp.getPosition(), duration: await tp.getDuration(), resolveCalls: calls.resolve.slice() }
    await new Promise((resolve) => setTimeout(resolve, 30))
    out.duringResolve = { state: await tp.getState(), position: await tp.getPosition(), duration: await tp.getDuration(), resolveCalls: calls.resolve.slice() }
    await tp.play()
    out.afterPlayIntent = await tp.getState()
    out.started = await waitFor(async () => (await tp.getState()) === State.Playing, 4000)
    const positionStart = Date.now()
    let position = 0
    while (Date.now() - positionStart < 3000) {
      position = await tp.getPosition()
      if (position > 0.05) break
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    out.position = position
    out.duration = await tp.getDuration()
    out.statesWhilePlaying = out.states.slice()
    out.advanced = await waitFor(async () => out.trackChanges.some((c) => c.nextTrack === 1), 5000)
    out.ending = out.trackChanges.find((c) => c.nextTrack === 1) || null
    out.currentAfterAdvance = await tp.getCurrentTrack()
    out.resolveCallsAfterAdvance = calls.resolve.slice()
    await tp.pause()
    out.stateAfterPause = await tp.getState()
    await tp.destroy()
    out.releaseCallsAfterDestroy = calls.release.slice()
    URL.revokeObjectURL(blobUrl)
    delete window.__ZYGOTE_NEEDS_MEDIA_URL_RESOLUTION__
    delete window.__ZYGOTE_RESOLVE_MEDIA_URL__
    delete window.__ZYGOTE_RELEASE_MEDIA_URL__
    return out
  }, { wavBase64: realUri.split(',')[1], placeholderUri: placeholderUri })

  const failures = []
  if (!result.started) failures.push('real HTMLAudioElement never reached Playing')
  if (result.stateViaThen !== 3) failures.push('getState().then() did not resolve to Playing, got ' + result.stateViaThen)
  if (!(result.positionAfter250ms > 0.05)) failures.push('playhead did not advance: ' + result.positionAfter250ms)
  if (!(result.duration > 1 && result.duration < 1.4)) failures.push('unexpected duration: ' + result.duration)
  if (!(result.positionAfterSeek >= 0.5 && result.positionAfterSeek < 1.2)) failures.push('seek did not move playhead: ' + result.positionAfterSeek)
  if (!result.advanced) failures.push('no auto-advance to the placeholder')
  if (result.currentAfterAdvance !== 1) failures.push('current track after advance != 1: ' + result.currentAfterAdvance)
  const ending = result.trackChanges.find((c) => c.nextTrack === 1)
  if (!ending || ending.track !== 0 || !(ending.position > 1.1 && ending.position < 1.35)) failures.push('unexpected ending payload: ' + JSON.stringify(ending))
  if (result.stateAfterPause !== 2) failures.push('pause after advance did not reach Paused: ' + result.stateAfterPause)
  if (result.errors.length) failures.push('unexpected PlaybackError: ' + JSON.stringify(result.errors))
  if (!result.bridge || result.bridgeAfterDestroy) failures.push('bridge lifecycle wrong')
  if (result.remote.length !== 4) failures.push('remote events not delivered: ' + JSON.stringify(result.remote.map((r) => r.name)))

  // Local-media scenario assertions.
  if (localResult.afterSkip.state !== 8) failures.push('local: skip() did not emit Connecting: ' + localResult.afterSkip.state)
  if (localResult.afterSkip.position !== 0 || localResult.afterSkip.duration !== 0) failures.push('local: stale progress reported while resolving: ' + JSON.stringify(localResult.afterSkip))
  if (JSON.stringify(localResult.afterSkip.resolveCalls) !== JSON.stringify(['temp:/download/probe.wav'])) failures.push('local: resolver not called with the raw path: ' + JSON.stringify(localResult.afterSkip.resolveCalls))
  if (localResult.duringResolve.state !== 8) failures.push('local: state changed before the file was resolved: ' + localResult.duringResolve.state)
  if (localResult.afterPlayIntent !== 6) failures.push('local: play intent during resolve did not emit Buffering: ' + localResult.afterPlayIntent)
  if (!localResult.started) failures.push('local: blob: source never reached Playing over real audio')
  if (!(localResult.position > 0.05)) failures.push('local: playhead did not advance for the resolved blob: ' + localResult.position)
  if (!(localResult.duration > 1 && localResult.duration < 1.4)) failures.push('local: unexpected duration: ' + localResult.duration)
  if (localResult.errors.length) failures.push('local: unexpected PlaybackError: ' + JSON.stringify(localResult.errors))
  if (!localResult.advanced) failures.push('local: no auto-advance to the placeholder')
  if (!localResult.ending || localResult.ending.track !== 0 || !(localResult.ending.position > 1.1 && localResult.ending.position < 1.35)) failures.push('local: unexpected ending payload: ' + JSON.stringify(localResult.ending))
  if (localResult.currentAfterAdvance !== 1) failures.push('local: current track after advance != 1: ' + localResult.currentAfterAdvance)
  if (JSON.stringify(localResult.resolveCallsAfterAdvance) !== JSON.stringify(['temp:/download/probe.wav'])) failures.push('local: placeholder went through the resolver: ' + JSON.stringify(localResult.resolveCallsAfterAdvance))
  if (localResult.stateAfterPause !== 2) failures.push('local: pause after advance did not reach Paused: ' + localResult.stateAfterPause)
  if (JSON.stringify(localResult.releaseCallsAfterDestroy) !== JSON.stringify(['<all>'])) failures.push('local: destroy did not release cached blob URLs: ' + JSON.stringify(localResult.releaseCallsAfterDestroy))

  const summary = {
    realAudioStarted: result.started,
    states: result.statesAfterPause,
    positionSamples: result.positionSamples,
    timeToFirstMovementMs: result.timeToFirstMovementMs,
    positionAfter250ms: result.positionAfter250ms,
    duration: result.duration,
    buffered: result.buffered,
    positionAfterSeek: result.positionAfterSeek,
    autoAdvanced: result.advanced,
    endingPayload: ending,
    currentAfterAdvance: result.currentAfterAdvance,
    stateAfterAdvance: result.stateAfterAdvance,
    durationAfterAdvance: result.durationAfterAdvance,
    stateAfterPause: result.stateAfterPause,
    bridge: result.bridge,
    remoteEvents: result.remote.map((r) => r.name),
    mediaSessionAvailable: result.mediaSession,
    mediaSessionPlaybackState: result.mediaSessionPlaybackState,
    errors: result.errors,
    localTrack: {
      states: localResult.states,
      afterSkip: localResult.afterSkip,
      duringResolve: localResult.duringResolve,
      afterPlayIntent: localResult.afterPlayIntent,
      started: localResult.started,
      position: localResult.position,
      duration: localResult.duration,
      endingPayload: localResult.ending,
      currentAfterAdvance: localResult.currentAfterAdvance,
      resolveCalls: localResult.resolveCallsAfterAdvance,
      stateAfterPause: localResult.stateAfterPause,
      releaseCallsAfterDestroy: localResult.releaseCallsAfterDestroy,
      errors: localResult.errors,
    },
    failures: failures,
  }
  console.log(JSON.stringify(summary, null, 2))
  if (logs.length) console.log('--- page console ---\n' + logs.join('\n'))
  if (failures.length) {
    console.error('PLAYER BROWSER SMOKE FAILED')
    exitCode = 1
  } else {
    console.log('PLAYER BROWSER SMOKE OK')
  }
} catch (err) {
  console.error('player browser smoke crashed:', err)
  exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
  server.close()
  await sleep(50)
}
process.exit(exitCode)
