'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { loadTs } = require('./flows-a-helpers.cjs')

const ROOT = path.resolve(__dirname, '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const flush = async(rounds = 6) => {
  for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve))
}

// ---------------------------------------------------------------------------
// JS native wrappers (NAT2-01 / NAT2-12 / NAT2-22)
// ---------------------------------------------------------------------------

test('NAT2-01: utils wrapper imports and degrades safely without UtilsModule', async() => {
  const window = { width: 390, height: 844, scale: 3 }
  const utils = loadTs('src/utils/nativeModules/utils.ts', {
    'react-native': {
      NativeModules: {},
      NativeEventEmitter: class { addListener() { return { remove() {} } } },
      AppState: { currentState: 'active', addEventListener() { return { remove() {} } } },
      Dimensions: { get: () => window },
      Platform: { OS: 'ios' },
      StatusBar: { currentHeight: 0 },
    },
  }, { global: { lx: {} } })

  assert.equal(await utils.getSystemLocales(), '')
  assert.deepEqual(Array.from(await utils.getSupportedAbis()), [])
  assert.equal(await utils.getDeviceName(), 'Unknown')
  assert.equal(await utils.getWIFIIPV4Address(), '0.0.0.0')
  assert.equal(await utils.isNotificationsEnabled(), false)
  assert.equal(await utils.isIgnoringBatteryOptimization(), true)
  assert.equal(await utils.requestNotificationPermission(), false)
  assert.equal(await utils.requestIgnoreBatteryOptimization(), false)
  const windowSize = await utils.getWindowSize()
  assert.equal(windowSize.width, 1170)
  assert.equal(windowSize.height, 2532)
  assert.equal(await utils.getSystemBarInsets(), null)
  assert.doesNotThrow(() => utils.exitApp())
  assert.doesNotThrow(() => utils.shareText('t', 's', 'text'))
  assert.equal(typeof utils.onScreenStateChange(() => {}), 'function')
  await assert.rejects(() => utils.installApk('/tmp/a.apk', 'authority'), /not supported/)
})

test('NAT2-22: cache wrapper returns neutral values when CacheModule is absent', async() => {
  const cache = loadTs('src/utils/nativeModules/cache.ts', {
    'react-native': { NativeModules: {} },
  })
  assert.equal(await cache.getAppCacheSize(), 0)
  await assert.doesNotReject(() => cache.clearAppCache())
})

test('NAT2-12: lyric desktop wrapper never forwards non-positive/non-finite playback rates', async() => {
  const rates = []
  const lyricDesktop = loadTs('src/utils/nativeModules/lyricDesktop.ts', {
    'react-native': {
      NativeModules: {
        LyricModule: {
          async setPlaybackRate(rate) { rates.push(rate) },
        },
      },
      NativeEventEmitter: class {},
    },
  })
  await lyricDesktop.setPlaybackRate(-1)
  await lyricDesktop.setPlaybackRate(0)
  await lyricDesktop.setPlaybackRate(Number.NaN)
  await lyricDesktop.setPlaybackRate(Number.POSITIVE_INFINITY)
  await lyricDesktop.setPlaybackRate(1.25)
  assert.deepEqual(rates, [1, 1, 1, 1, 1.25])
})

// ---------------------------------------------------------------------------
// User API preload (NAT2-13 / NAT2-14 / NAT2-15 / NAT2-37)
// ---------------------------------------------------------------------------

function loadPreload() {
  const calls = []
  const sandbox = {
    console: { log() {}, info() {}, warn() {}, error() {} },
    __lx_native_call__: (...args) => {
      calls.push({ type: 'native', args })
      return null
    },
    __lx_native_call__set_timeout: (id, delay) => {
      calls.push({ type: 'timeout', id, delay })
      return null
    },
    __lx_native_call__utils_str2b64: value => Buffer.from(String(value), 'utf8').toString('base64'),
    __lx_native_call__utils_b642buf: value => JSON.stringify(Array.from(Buffer.from(String(value), 'base64'))),
    __lx_native_call__utils_str2md5: () => 'md5',
    __lx_native_call__utils_aes_encrypt: () => '',
    __lx_native_call__utils_rsa_encrypt: () => '',
    __lx_native_call__utils_random_bytes: () => '',
  }
  vm.createContext(sandbox)
  vm.runInContext(read('android/app/src/main/assets/script/user-api-preload.js'), sandbox, {
    filename: 'user-api-preload.js',
  })
  sandbox.lx_setup('test-key', 'source-id', 'Source', '', '1.0.0', 'author', '', '')
  return { sandbox, calls }
}

function nativeCallTo(calls, action) {
  return calls.find(call => call.type === 'native' && call.args[1] === action)
}

test('NAT2-13: preload setTimeout rejects values outside the 32-bit delay range', () => {
  const { sandbox, calls } = loadPreload()
  assert.throws(() => sandbox.setTimeout(() => {}, 2147483648), /between 0 and 2147483647/)
  assert.throws(() => sandbox.setTimeout(() => {}, -1), /between 0 and 2147483647/)
  assert.throws(() => sandbox.setTimeout(() => {}, Number.NaN), /between 0 and 2147483647/)
  const id = sandbox.setTimeout(() => {}, 2147483647)
  assert.equal(typeof id, 'number')
  assert.equal(calls.at(-1).type, 'timeout')
  assert.equal(calls.at(-1).delay, 2147483647)
})

test('NAT2-14: a request handler rejecting without a reason still sends one failure response', async() => {
  const { sandbox, calls } = loadPreload()
  // eslint-disable-next-line prefer-promise-reject-errors
  await sandbox.lx.on('request', () => Promise.reject())
  sandbox.__lx_native__('test-key', 'request', JSON.stringify({
    requestKey: 'rk-1',
    data: { source: 'kw', action: 'musicUrl', info: { type: '128k' } },
  }))
  await flush()
  const responses = calls
    .filter(call => call.type === 'native' && call.args[1] === 'response')
    .map(call => JSON.parse(call.args[2]))
  assert.equal(responses.length, 1)
  assert.equal(responses[0].requestKey, 'rk-1')
  assert.equal(responses[0].status, false)
  assert.equal(responses[0].errorMessage, 'request failed')
})

test('NAT2-15: only binary requests revive Buffer/numeric-key bodies; JSON objects stay objects', async() => {
  const { sandbox, calls } = loadPreload()
  const requestBodies = []

  const jsonResponse = await new Promise((resolve, reject) => {
    sandbox.lx.request('https://example.com/json', { binary: false }, (err, resp, body) => {
      if (err) reject(err)
      else resolve({ resp, body })
    })
    const requestCall = nativeCallTo(calls, 'request')
    const requestKey = JSON.parse(requestCall.args[2]).requestKey
    sandbox.__lx_native__('test-key', 'response', JSON.stringify({
      requestKey,
      error: null,
      response: { statusCode: 200, statusMessage: 'OK', headers: {}, body: { 0: 'a', 1: 'b' } },
    }))
  })
  requestBodies.push(jsonResponse.body)
  assert.equal(jsonResponse.body[0], 'a')
  assert.equal(jsonResponse.body[1], 'b')
  assert.equal(Object.prototype.toString.call(jsonResponse.body), '[object Object]')

  const binaryResponse = await new Promise((resolve, reject) => {
    sandbox.lx.request('https://example.com/bin', { binary: true }, (err, resp, body) => {
      if (err) reject(err)
      else resolve({ resp, body })
    })
    const requestCall = calls.filter(call => call.type === 'native' && call.args[1] === 'request').at(-1)
    const requestKey = JSON.parse(requestCall.args[2]).requestKey
    sandbox.__lx_native__('test-key', 'response', JSON.stringify({
      requestKey,
      error: null,
      response: { statusCode: 200, statusMessage: 'OK', headers: {}, body: { type: 'Buffer', data: [1, 2, 3] } },
    }))
  })
  requestBodies.push(binaryResponse.body)
  assert.equal(Object.prototype.toString.call(binaryResponse.body), '[object Uint8Array]')
  assert.deepEqual(Array.from(binaryResponse.body), [1, 2, 3])
})

test('NAT2-37: buffer.from accepts empty hex and rejects malformed hex', () => {
  const { sandbox } = loadPreload()
  const empty = sandbox.lx.utils.buffer.from('', 'hex')
  assert.equal(empty.length, 0)
  assert.deepEqual(Array.from(sandbox.lx.utils.buffer.from('0aFF', 'hex')), [10, 255])
  assert.throws(() => sandbox.lx.utils.buffer.from('0', 'hex'), /Invalid hex string/)
  assert.throws(() => sandbox.lx.utils.buffer.from('zz', 'hex'), /Invalid hex string/)
})

// ---------------------------------------------------------------------------
// Java / build static regression checks (no Gradle in this task)
// ---------------------------------------------------------------------------

test('NAT2-03/04/06/23: release, overlay invalidation and event guards are wired', () => {
  const lyric = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/Lyric.java')
  const lyricModule = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricModule.java')
  const lyricView = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricView.java')
  const lyricEvent = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricEvent.java')
  const utilsModule = read('android/app/src/main/java/cn/yamakiri/zygote/utils/UtilsModule.java')
  const utilsEvent = read('android/app/src/main/java/cn/yamakiri/zygote/utils/UtilsEvent.java')
  const userApiEvent = read('android/app/src/main/java/cn/yamakiri/zygote/userApi/UtilsEvent.java')

  assert.match(lyric, /isRunPlayer = false;[\s\S]*isSendLyricTextEvent = false;[\s\S]*isShowLyricView = false;[\s\S]*if \(isPlay\) pause\(\);/)
  assert.match(lyric, /lyricEvent = null;/)
  assert.match(lyric, /releaseOnLyricThread/)
  assert.match(lyric, /addBeforeDestroyListener\(beforeDestroyListener\)/)
  assert.match(lyric, /latch\.await\(500, TimeUnit\.MILLISECONDS\)/)
  assert.match(lyricModule, /current\.releaseOnLyricThread\(\)/)
  assert.match(lyricView, /public boolean runOnLyricThread\(Runnable action\)/)
  assert.match(lyricView, /fixViewPositionHandler\.post\(action\)/)
  assert.match(lyricEvent, /hasActiveReactInstance\(\)/)
  assert.match(utilsModule, /if \(invalidated \|\| !reactContext\.hasActiveReactInstance\(\)\) return;/)
  assert.match(utilsEvent, /hasActiveReactInstance\(\)/)
  assert.match(userApiEvent, /hasActiveReactInstance\(\)/)
})

test('NAT2-05/16/17/38: QuickJS failure and user API handler lifecycle are hardened', () => {
  const quickJS = read('android/app/src/main/java/cn/yamakiri/zygote/userApi/QuickJS.java')
  const thread = read('android/app/src/main/java/cn/yamakiri/zygote/userApi/JavaScriptThread.java')
  const handler = read('android/app/src/main/java/cn/yamakiri/zygote/userApi/JsHandler.java')
  const module = read('android/app/src/main/java/cn/yamakiri/zygote/userApi/UserApiModule.java')

  assert.doesNotMatch(quickJS, /if \(inited\) return "";/)
  assert.match(quickJS, /inited = true;[\s\S]*callJS\("__run_error__"\)[\s\S]*destroy\(\);/)
  assert.match(quickJS, /if \(preloadScript == null\) \{[\s\S]*destroy\(\);[\s\S]*return false;/)
  assert.match(thread, /private void destroyExecutor\(\)/)
  assert.match(thread, /if \(javaScriptExecutor != null\) javaScriptExecutor\.callJS/)
  assert.match(handler, /activeCheck\.getAsBoolean\(\)/)
  assert.match(module, /invalidated/)
  assert.match(module, /!invalidated && !currentThread\.isStopped\(\)/)
  assert.match(module, /if \(jsHandler == null\) return;/)
  assert.match(module, /if \(handler != null\) handler\.sendEmptyMessage\(HandlerWhat\.DESTROY\)/)
})

test('NAT2-07/08/09/10: installApk, lyric setters and window rollback settle failures', () => {
  const utilsModule = read('android/app/src/main/java/cn/yamakiri/zygote/utils/UtilsModule.java')
  const lyricModule = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricModule.java')
  const lyricView = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricView.java')

  assert.match(utilsModule, /installApk startActivity failed/)
  assert.match(utilsModule, /catch \(Exception e\) \{[\s\S]*promise\.reject\("Utils", "installApk startActivity failed/)
  assert.match(lyricModule, /private void runAndSettle\(Promise promise, Runnable action\)/)
  assert.match(lyricModule, /runAndSettle\(promise, \(\) -> \{[\s\S]*setSingleLine/)
  assert.match(lyricView, /boolean removedOld = false;/)
  assert.match(lyricView, /windowManager\.addView\(oldView, layoutParams\)/)
  assert.match(lyricView, /throw e;/)
  assert.match(lyricView, /finally \{\s*textView = null;\s*removeOrientationEvent\(\);/)
})

test('NAT2-11/12/30/31: lyric timeline uses old rate, validates rate, and clamps time', () => {
  const player = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricPlayer.java')
  const module = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricModule.java')

  assert.match(player, /if \(Float\.isNaN\(playbackRate\) \|\| Float\.isInfinite\(playbackRate\) \|\| playbackRate <= 0\)/)
  assert.match(player, /int currentTime = getCurrentTime\(\);\s*pause\(\);\s*this\.playbackRate = playbackRate;/)
  assert.match(module, /playbackRate must be a finite positive number/)
  assert.match(player, /existingText == null \|\| existingText\.isEmpty\(\)/)
  assert.match(player, /Long\.parseLong\(hours\) \* 60L \* 60L \* 1000L/)
  assert.match(player, /long performanceTime = 0;/)
  assert.match(player, /long elapsed = getNow\(\) - this\.performanceTime;/)
})

test('NAT2-18/24/25/26: cover color extraction has headers, redirects, raw paths and bounded work', () => {
  const color = read('android/app/src/main/java/cn/yamakiri/zygote/color/ColorModule.java')
  assert.match(color, /setRequestProperty\("Referer", "https:\/\/www\.bilibili\.com\/"\)/)
  assert.match(color, /setInstanceFollowRedirects\(false\)/)
  assert.match(color, /boolean upgrade = "http"\.equalsIgnoreCase\(base\.getProtocol\(\)\) && "https"\.equalsIgnoreCase\(protocol\)/)
  assert.match(color, /!new File\(rest\)\.exists\(\)/)
  assert.match(color, /newSingleThreadExecutor/)
  assert.match(color, /extractGeneration\.incrementAndGet\(\)/)
})

test('NAT2-19/20: locale uses Locale.ROOT and Android 11 settings queries are declared', () => {
  const utilsModule = read('android/app/src/main/java/cn/yamakiri/zygote/utils/UtilsModule.java')
  const manifest = read('android/app/src/main/AndroidManifest.xml')
  const battery = read('android/app/src/main/java/cn/yamakiri/zygote/utils/BatteryOptimizationUtil.java')
  const notification = read('android/app/src/main/java/cn/yamakiri/zygote/utils/NotificationPermissionUtil.java')

  assert.match(utilsModule, /language\.toLowerCase\(Locale\.ROOT\)/)
  assert.match(utilsModule, /country\.toLowerCase\(Locale\.ROOT\)/)
  assert.match(manifest, /<queries>[\s\S]*android\.settings\.APP_NOTIFICATION_SETTINGS[\s\S]*android\.settings\.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS[\s\S]*<\/queries>/)
  assert.match(battery, /Still try startActivity/)
  assert.match(notification, /Still try startActivity/)
})

test('NAT2-21/36: universal APK versionCode is above splits and debug bundle tracks lockfile', () => {
  const gradle = read('android/app/build.gradle')
  assert.match(gradle, /defaultConfig\.versionCode \* 1000 \+ 5/)
  assert.match(gradle, /inputs\.file\(new File\(repositoryRoot, "package-lock\.json"\)\)/)
})

test('NAT2-28/29/32/33/34: lyric rendering, cache/crypto offload and AES IV validation', () => {
  const textView = read('android/app/src/main/java/cn/yamakiri/zygote/lyric/LyricTextView.java')
  const cache = read('android/app/src/main/java/cn/yamakiri/zygote/cache/CacheModule.java')
  const crypto = read('android/app/src/main/java/cn/yamakiri/zygote/crypto/CryptoModule.java')
  const aes = read('android/app/src/main/java/cn/yamakiri/zygote/crypto/AES.java')

  assert.doesNotMatch(textView, /Log\.d\("Lyric", "getHeight:/)
  assert.match(textView, /private void restartScrollDelay\(\)/)
  assert.match(textView, /postDelayed\(mStartScrollRunnable, startScrollDelay\)/)
  assert.match(cache, /new Thread\(\(\) -> \{[\s\S]*zygote-cache-size/)
  assert.match(crypto, /new Thread\(\(\) -> \{[\s\S]*zygote-rsa-keygen/)
  assert.match(aes, /private static void validateKey\(byte\[\] key\)/)
  assert.match(aes, /private static void validateIv\(byte\[\] iv\)/)
  assert.match(aes, /new IvParameterSpec\(iv\)/)
})
