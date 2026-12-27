// Tests for the web/UWP desktop-lyric native-module replacement
// (windows/web/shims/player/lyric-desktop.mjs) and its optional
// `window.__ZYGOTE_DESKTOP_LYRIC__` bridge.
//
// Run with: node --test windows/web/tests/player*.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import * as lyric from '../shims/player/lyric-desktop.mjs'

const BRIDGE_NAME = '__ZYGOTE_DESKTOP_LYRIC__'

async function rejectsUnavailable(promise, what) {
  await assert.rejects(promise, function (err) {
    assert.equal(err.code, 'desktop_lyric_unavailable')
    assert.match(err.message, /desktop_lyric_unavailable/)
    if (what) assert.match(err.message, what)
    return true
  })
}

test('without a bridge every setter resolves as a no-op and enable paths reject cleanly', async () => {
  delete globalThis[BRIDGE_NAME]
  // The two entry points that turn a feature on reject so the app's own
  // `.catch()` handlers disable `desktopLyric.enable` / `isShowBluetoothLyric`.
  await rejectsUnavailable(lyric.showDesktopLyricView({ width: 600 }), /desktop lyric window/)
  await rejectsUnavailable(lyric.setSendLyricTextEvent(true), /sending lyric text/)
  // Everything else is a silent no-op and must never reject: the app calls
  // these from settings handlers without catching.
  assert.equal(await lyric.hideDesktopLyricView(), undefined)
  assert.equal(await lyric.play(1234), undefined)
  assert.equal(await lyric.pause(), undefined)
  assert.equal(await lyric.setLyric('lrc', 'tlrc', 'rlrc'), undefined)
  assert.equal(await lyric.setPlaybackRate(1.25), undefined)
  assert.equal(await lyric.toggleTranslation(true), undefined)
  assert.equal(await lyric.toggleRoma(false), undefined)
  assert.equal(await lyric.toggleLock(true), undefined)
  assert.equal(await lyric.setColor('#fff', '#000', '#333'), undefined)
  assert.equal(await lyric.setAlpha(0.8), undefined)
  assert.equal(await lyric.setTextSize(1.4), undefined)
  assert.equal(await lyric.setShowToggleAnima(true), undefined)
  assert.equal(await lyric.setSingleLine(false), undefined)
  assert.equal(await lyric.setPosition(10, 20), undefined)
  assert.equal(await lyric.setMaxLineNum(2), undefined)
  assert.equal(await lyric.setWidth(800), undefined)
  assert.equal(await lyric.setLyricTextPosition('left', 'bottom'), undefined)
  assert.equal(await lyric.checkOverlayPermission(), undefined)
  assert.equal(await lyric.openOverlayPermissionActivity(), undefined)
  // Event subscriptions return an unsubscribe function even without a bridge.
  const offPosition = lyric.onPositionChange(function () {})
  const offLine = lyric.onLyricLinePlay(function () {})
  assert.equal(typeof offPosition, 'function')
  assert.equal(typeof offLine, 'function')
  assert.doesNotThrow(function () {
    offPosition()
    offLine()
    offPosition()
  })
})

test('with a bridge the shim forwards calls with the same arguments as the native module', async () => {
  const calls = []
  const listeners = new Map()
  const bridge = {
    showDesktopLyricView: async function (options) {
      calls.push(['showDesktopLyricView', options])
    },
    hideDesktopLyricView: function () {
      calls.push(['hideDesktopLyricView'])
    },
    setSendLyricTextEvent: async function (isSend) {
      calls.push(['setSendLyricTextEvent', isSend])
    },
    play: function (time) {
      calls.push(['play', time])
    },
    pause: function () {
      calls.push(['pause'])
    },
    seek: function (time) {
      calls.push(['seek', time])
    },
    setLyric: function (a, b, c) {
      calls.push(['setLyric', a, b, c])
    },
    setPlaybackRate: function (rate) {
      calls.push(['setPlaybackRate', rate])
    },
    toggleTranslation: function (value) {
      calls.push(['toggleTranslation', value])
    },
    toggleRoma: function (value) {
      calls.push(['toggleRoma', value])
    },
    toggleLock: function (value) {
      calls.push(['toggleLock', value])
    },
    setColor: function (a, b, c) {
      calls.push(['setColor', a, b, c])
    },
    setAlpha: function (value) {
      calls.push(['setAlpha', value])
    },
    setTextSize: function (value) {
      calls.push(['setTextSize', value])
    },
    setShowToggleAnima: function (value) {
      calls.push(['setShowToggleAnima', value])
    },
    setSingleLine: function (value) {
      calls.push(['setSingleLine', value])
    },
    setPosition: function (x, y) {
      calls.push(['setPosition', x, y])
    },
    setMaxLineNum: function (value) {
      calls.push(['setMaxLineNum', value])
    },
    setWidth: function (value) {
      calls.push(['setWidth', value])
    },
    setLyricTextPosition: function (x, y) {
      calls.push(['setLyricTextPosition', x, y])
    },
    checkOverlayPermission: function () {
      calls.push(['checkOverlayPermission'])
      return true
    },
    openOverlayPermissionActivity: function () {
      calls.push(['openOverlayPermissionActivity'])
    },
    addListener: function (eventName, handler) {
      if (!listeners.has(eventName)) listeners.set(eventName, new Set())
      listeners.get(eventName).add(handler)
      return function () {
        listeners.get(eventName).delete(handler)
      }
    },
  }
  globalThis[BRIDGE_NAME] = bridge
  try {
    const options = { width: 600, isSingleLine: true, opacity: 0.8 }
    await lyric.showDesktopLyricView(options)
    await lyric.hideDesktopLyricView()
    await lyric.setSendLyricTextEvent(true)
    await lyric.play(4321)
    await lyric.pause()
    await lyric.seek(1234)
    await lyric.setLyric('lrc', 'tlrc', 'rlrc')
    await lyric.setLyric('only-lrc', '', '')
    await lyric.setPlaybackRate(1.5)
    await lyric.toggleTranslation(true)
    await lyric.toggleRoma(false)
    await lyric.toggleLock(true)
    await lyric.setColor('#111', '#222', '#333')
    await lyric.setAlpha(0.5)
    await lyric.setTextSize(1.2)
    await lyric.setShowToggleAnima(true)
    await lyric.setSingleLine(false)
    await lyric.setPosition(12, 34)
    await lyric.setMaxLineNum(3)
    await lyric.setWidth(900)
    await lyric.setLyricTextPosition('center', 'top')
    assert.equal(await lyric.checkOverlayPermission(), true)
    await lyric.openOverlayPermissionActivity()
    assert.deepEqual(calls, [
      ['showDesktopLyricView', options],
      ['hideDesktopLyricView'],
      ['setSendLyricTextEvent', true],
      ['play', 4321],
      ['pause'],
      ['seek', 1234],
      ['setLyric', 'lrc', 'tlrc', 'rlrc'],
      ['setLyric', 'only-lrc', '', ''],
      ['setPlaybackRate', 1.5],
      ['toggleTranslation', true],
      ['toggleRoma', false],
      ['toggleLock', true],
      ['setColor', '#111', '#222', '#333'],
      ['setAlpha', 0.5],
      ['setTextSize', 1.2],
      ['setShowToggleAnima', true],
      ['setSingleLine', false],
      ['setPosition', 12, 34],
      ['setMaxLineNum', 3],
      ['setWidth', 900],
      ['setLyricTextPosition', 'center', 'top'],
      ['checkOverlayPermission'],
      ['openOverlayPermissionActivity'],
    ])

    // Bridge-pushed events reach the app handlers; unsubscribe stops delivery.
    const positions = []
    const lines = []
    const offPosition = lyric.onPositionChange(function (position) {
      positions.push(position)
    })
    const offLine = lyric.onLyricLinePlay(function (line) {
      lines.push(line)
    })
    for (const handler of Array.from(listeners.get('set-position'))) handler({ x: 100, y: 200 })
    for (const handler of Array.from(listeners.get('lyric-line-play'))) handler({ text: 'hello', extendedLyrics: ['hello'] })
    assert.deepEqual(positions, [{ x: 100, y: 200 }])
    assert.deepEqual(lines, [{ text: 'hello', extendedLyrics: ['hello'] }])
    offPosition()
    offLine()
    for (const handler of Array.from(listeners.get('set-position'))) handler({ x: 1, y: 2 })
    for (const handler of Array.from(listeners.get('lyric-line-play'))) handler({ text: 'ignored', extendedLyrics: [] })
    assert.deepEqual(positions, [{ x: 100, y: 200 }])
    assert.deepEqual(lines, [{ text: 'hello', extendedLyrics: ['hello'] }])
  } finally {
    delete globalThis[BRIDGE_NAME]
  }
})

test('a bridge with missing or failing methods never breaks the app', async () => {
  // Only a subset of methods implemented: missing enable paths reject as
  // unavailable, missing setters are silent no-ops.
  globalThis[BRIDGE_NAME] = {
    setColor: function () {
      throw new Error('native blew up')
    },
  }
  try {
    await rejectsUnavailable(lyric.showDesktopLyricView({}), /desktop lyric window/)
    await rejectsUnavailable(lyric.setSendLyricTextEvent(true), /sending lyric text/)
    // A throwing setter is swallowed: settings UI calls it without catching.
    assert.equal(await lyric.setColor('#fff', '#000', '#333'), undefined)
    // Missing event support just yields a no-op unsubscribe.
    const off = lyric.onLyricLinePlay(function () {})
    assert.equal(typeof off, 'function')
    off()
  } finally {
    delete globalThis[BRIDGE_NAME]
  }
  // A bridge whose showDesktopLyricView rejects (e.g. the shell could not
  // create the window) propagates the failure so the app disables the setting.
  globalThis[BRIDGE_NAME] = {
    showDesktopLyricView: function () {
      return Promise.reject(new Error('lyric window creation failed'))
    },
  }
  try {
    await assert.rejects(() => lyric.showDesktopLyricView({}), /lyric window creation failed/)
  } finally {
    delete globalThis[BRIDGE_NAME]
  }
})

test('native-style bridge aliases (showDesktopLyric / hideDesktopLyric / onPositionChange) are accepted too', async () => {
  const calls = []
  let positionHandler = null
  let lineHandler = null
  globalThis[BRIDGE_NAME] = {
    showDesktopLyric: function (options) {
      calls.push(['showDesktopLyric', options])
    },
    hideDesktopLyric: function () {
      calls.push(['hideDesktopLyric'])
    },
    onPositionChange: function (handler) {
      positionHandler = handler
      return function () {
        positionHandler = null
      }
    },
    onLyricLinePlay: function (handler) {
      lineHandler = handler
      return function () {
        lineHandler = null
      }
    },
  }
  try {
    const options = { width: 640, isSingleLine: false }
    await lyric.showDesktopLyricView(options)
    await lyric.hideDesktopLyricView()
    assert.deepEqual(calls, [
      ['showDesktopLyric', options],
      ['hideDesktopLyric'],
    ])
    const positions = []
    const lines = []
    const offPosition = lyric.onPositionChange(function (position) {
      positions.push(position)
    })
    const offLine = lyric.onLyricLinePlay(function (line) {
      lines.push(line)
    })
    assert.equal(typeof positionHandler, 'function')
    assert.equal(typeof lineHandler, 'function')
    positionHandler({ x: 5, y: 6 })
    lineHandler({ text: 'line', extendedLyrics: [] })
    assert.deepEqual(positions, [{ x: 5, y: 6 }])
    assert.deepEqual(lines, [{ text: 'line', extendedLyrics: [] }])
    offPosition()
    offLine()
    assert.equal(positionHandler, null)
    assert.equal(lineHandler, null)
  } finally {
    delete globalThis[BRIDGE_NAME]
  }
})

test('the default export exposes the same 24 functions as the module', () => {
  const expected = [
    'setSendLyricTextEvent',
    'showDesktopLyricView',
    'hideDesktopLyricView',
    'play',
    'pause',
    'seek',
    'setLyric',
    'setPlaybackRate',
    'toggleTranslation',
    'toggleRoma',
    'toggleLock',
    'setColor',
    'setAlpha',
    'setTextSize',
    'setShowToggleAnima',
    'setSingleLine',
    'setPosition',
    'setMaxLineNum',
    'setWidth',
    'setLyricTextPosition',
    'checkOverlayPermission',
    'openOverlayPermissionActivity',
    'onPositionChange',
    'onLyricLinePlay',
  ]
  assert.deepEqual(Object.keys(lyric.default).sort(), expected.slice().sort())
  for (const name of expected) {
    assert.equal(typeof lyric[name], 'function', name + ' is exported')
    assert.equal(lyric.default[name], lyric[name], name + ' matches the default export')
  }
})
