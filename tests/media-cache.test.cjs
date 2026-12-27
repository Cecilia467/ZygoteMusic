// Tests for the UWP player disk cache + CacheModule implementation
// (windows/web/shims/native/cache-module.ts), run through the TypeScript
// transpiler in a vm with an in-memory fake bridge:
//   - cache key/path: cache:/audio/<hash>.<ext>
//   - download -> .part -> verify -> move to final; complete files only
//   - isCached/lookup/getCacheSize/clearCache; maxBytes eviction; stale .part cleanup
//   - hung / failed / non-2xx / oversized downloads fail gracefully
//   - clearCache cancels in-flight jobs and an in-flight store cannot publish afterwards
//   - getAppCacheSize excludes cache:/audio (no double count with getCacheSize)
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const MODULE = 'windows/web/shims/native/cache-module.ts'
const code = ts.transpileModule(fs.readFileSync(path.join(ROOT, MODULE), 'utf8'), {
  fileName: MODULE,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText

const tick = async(n = 8) => { for (let i = 0; i < n; i++) await Promise.resolve(); await new Promise(resolve => setTimeout(resolve, 0)) }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// --- fake bridge --------------------------------------------------------------
const dirOf = p => p.slice(0, p.lastIndexOf('/'))
const baseOf = p => p.slice(p.lastIndexOf('/') + 1)
const normDir = p => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p)

function createFakeBridge(options = {}) {
  const files = new Map() // path -> { data, lastModified }
  const dirs = new Set(['temp:', 'cache:', 'local:'])
  const calls = { download: [], cancel: [], move: [], delete: [], list: [], stat: [], exists: [] }
  let clock = 1000
  const nextClock = () => ++clock
  const ensureParent = p => {
    const d = dirOf(p)
    if (d && d !== 'temp:' && d !== 'cache:' && d !== 'local:') dirs.add(d)
  }
  const writeFile = (p, data) => {
    files.set(p, { data: data instanceof Uint8Array ? data : new Uint8Array(data), lastModified: nextClock() })
    ensureParent(p)
    return files.get(p)
  }
  const makeDir = p => { dirs.add(normDir(p)); return p }
  const payloadFor = url => {
    const size = options.sizes && options.sizes[url] != null ? options.sizes[url] : (options.defaultSize != null ? options.defaultSize : 1000)
    const out = new Uint8Array(size)
    for (let i = 0; i < size; i++) out[i] = (url.charCodeAt(i % url.length) + i) & 0xff
    return out
  }
  const bridge = {
    available: options.available !== false,
    files: {
      async list(params) {
        calls.list.push(params.path)
        const dir = normDir(params.path)
        if (!dirs.has(dir)) throw new Error('ENOENT ' + params.path)
        const entries = []
        for (const d of dirs) {
          if (d !== dir && dirOf(d) === dir) entries.push({ name: baseOf(d), path: d, size: 0, isFolder: true, lastModified: 0 })
        }
        for (const [p, e] of files) {
          if (dirOf(p) === dir) entries.push({ name: baseOf(p), path: p, size: e.data.length, isFolder: false, lastModified: e.lastModified })
        }
        return { path: params.path, entries }
      },
      // The typed bridge facade takes a plain path and resolves to a boolean.
      async exists(pathOrParams) {
        const p = typeof pathOrParams === 'string' ? pathOrParams : pathOrParams.path
        calls.exists.push(p)
        return files.has(p) || dirs.has(normDir(p))
      },
      async stat(params) {
        calls.stat.push(params.path)
        if (files.has(params.path)) {
          const e = files.get(params.path)
          return { name: baseOf(params.path), path: params.path, size: e.data.length, isFolder: false, lastModified: e.lastModified }
        }
        if (dirs.has(normDir(params.path))) return { name: baseOf(params.path), path: params.path, size: 0, isFolder: true, lastModified: 0 }
        throw new Error('ENOENT ' + params.path)
      },
      async delete(params) {
        calls.delete.push(params.path)
        if (files.has(params.path)) { files.delete(params.path); return true }
        const dir = normDir(params.path)
        if (dirs.has(dir)) {
          for (const p of Array.from(files.keys())) if (p === dir || p.startsWith(dir + '/')) files.delete(p)
          for (const d of Array.from(dirs)) if (d === dir || d.startsWith(dir + '/')) dirs.delete(d)
          return true
        }
        throw new Error('ENOENT ' + params.path)
      },
      async move(from, to) {
        calls.move.push([from, to])
        if (options.moveError) throw new Error('EIO simulated move failure')
        if (!files.has(from)) throw new Error('ENOENT ' + from)
        const e = files.get(from)
        files.delete(from)
        files.set(to, e)
        ensureParent(to)
        return { path: to }
      },
      async download(params, requestOptions) {
        calls.download.push({ params, requestOptions })
        if (typeof options.download === 'function') return await options.download(params, requestOptions, { writeFile, payloadFor })
        const payload = payloadFor(params.url)
        writeFile(params.path, payload)
        return { statusCode: 200, bytesWritten: payload.length, path: params.path, name: baseOf(params.path), jobId: params.jobId }
      },
      async cancelDownload(jobId) {
        calls.cancel.push(jobId)
        return { cancelled: true, jobId }
      },
      async mkdir(p) { makeDir(p); return { path: p } },
    },
  }
  return { bridge, files, dirs, calls, writeFile, makeDir, payloadFor }
}

function loadModule(bridge) {
  const exports = {}
  const window = {}
  const NativeModules = {}
  const mocks = { '@web/bridge': { bridge } }
  vm.runInNewContext(code, {
    exports,
    module: { exports },
    require: name => mocks[name] ?? {},
    window,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Number,
    String,
    Object,
    Array,
    Promise,
    Uint8Array,
    isFinite,
  })
  exports.installCacheModule(NativeModules)
  return { exports, window, NativeModules, hook: window.__ZYGOTE_MEDIA_CACHE__ }
}

// ============================================================================
// cache keys
// ============================================================================
test('cache path: cache:/audio/<stable hash>.<audio ext>', () => {
  const { bridge } = createFakeBridge()
  const { exports } = loadModule(bridge)
  assert.equal(exports.AUDIO_CACHE_DIR, 'cache:/audio')
  const a = exports.mediaCachePath('https://cdn.test/music/song.mp3?token=1')
  assert.match(a, /^cache:\/audio\/[0-9a-f]{16}\.mp3$/)
  assert.equal(exports.mediaCachePath('https://cdn.test/music/song.mp3?token=1'), a, 'deterministic')
  assert.notEqual(exports.mediaCachePath('https://cdn.test/music/song.mp3?token=2'), a, 'different URL -> different entry')
  assert.notEqual(exports.mediaCachePath('https://cdn.test/music/other.mp3?token=1'), a)
  assert.match(exports.mediaCachePath('https://cdn.test/x.flac?x=1'), /\.flac$/)
  assert.match(exports.mediaCachePath('https://cdn.test/x.FLAC'), /\.flac$/)
  assert.match(exports.mediaCachePath('https://cdn.test/x.m4a'), /\.m4a$/)
  assert.match(exports.mediaCachePath('https://cdn.test/x.opus#frag'), /\.opus$/)
  assert.match(exports.mediaCachePath('https://cdn.test/stream?id=42'), /\.mp3$/, 'no audio extension -> mp3')
  assert.match(exports.mediaCachePath('https://cdn.test/file.bin'), /\.mp3$/, 'unknown extension -> mp3')
  assert.equal(exports.audioCacheExt('https://cdn.test/a.wav'), 'wav')
})

// ============================================================================
// store / lookup / size
// ============================================================================
test('store downloads to a unique .part file, verifies it, moves it to the final path; lookup/isCached/getCacheSize work', async() => {
  const fake = createFakeBridge({ defaultSize: 1234 })
  const { hook, NativeModules } = loadModule(fake.bridge)
  assert.ok(hook && hook.version === 1)
  assert.ok(NativeModules.CacheModule && typeof NativeModules.CacheModule.getAppCacheSize === 'function')
  const url = 'https://cdn.test/music/song.mp3?token=abc'

  assert.equal(await hook.isCached(url), false)
  assert.equal(await hook.lookup(url), null)
  assert.equal(await hook.getCacheSize(), 0)

  const result = await hook.store(url, { maxBytes: 1024 * 1024, timeoutMs: 5000, guardMs: 5000 })
  assert.ok(result)
  assert.match(result.path, /^cache:\/audio\/[0-9a-f]{16}\.mp3$/)
  assert.equal(result.bytes, 1234)
  assert.equal(result.cached, false)

  // Download went to <final>.<jobId>.part and was then moved to the final path.
  assert.equal(fake.calls.download.length, 1)
  const dl = fake.calls.download[0]
  assert.equal(dl.params.url, url)
  assert.equal(dl.params.timeoutMs, 5000)
  assert.ok(typeof dl.params.jobId === 'string' && dl.params.jobId.length > 0)
  assert.ok(dl.params.path.startsWith(result.path + '.'), 'temp file sits next to the final file')
  assert.ok(dl.params.path.endsWith('.part'))
  assert.ok(dl.requestOptions && dl.requestOptions.timeoutMs >= 5000, 'bridge client timeout covers the native timeout')
  assert.equal(fake.calls.move.length, 1)
  assert.deepEqual(fake.calls.move[0], [dl.params.path, result.path])
  assert.equal(fake.files.has(dl.params.path), false, 'no .part left behind')
  assert.deepEqual(Array.from(fake.files.get(result.path).data), Array.from(fake.payloadFor(url)))

  // isCached/lookup/getCacheSize reflect the complete file.
  assert.equal(await hook.isCached(url), true)
  assert.equal(await hook.lookup(url), result.path)
  assert.equal(await hook.getCacheSize(), 1234)

  // A second store for the same URL returns the existing entry without downloading.
  const again = await hook.store(url, { maxBytes: 1024 * 1024 })
  assert.equal(again.path, result.path)
  assert.equal(again.bytes, 1234)
  assert.equal(again.cached, true)
  assert.equal(fake.calls.download.length, 1)
  assert.equal(await hook.isCached('https://cdn.test/other.mp3'), false)

  // Removing one entry (corrupt cached copy fallback) deletes only that file.
  assert.equal(await hook.remove(url), true)
  assert.equal(await hook.isCached(url), false)
  assert.equal(await hook.getCacheSize(), 0)
})

test('concurrent store() calls for the same URL share one download', async() => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const fake = createFakeBridge({
    defaultSize: 500,
    download: async(params, _opts, helpers) => {
      await gate
      const payload = helpers.payloadFor(params.url)
      helpers.writeFile(params.path, payload)
      return { statusCode: 200, bytesWritten: payload.length, path: params.path, name: 'x', jobId: params.jobId }
    },
  })
  const { hook } = loadModule(fake.bridge)
  const url = 'https://cdn.test/concurrent.mp3'
  const p1 = hook.store(url, { timeoutMs: 5000, guardMs: 5000 })
  const p2 = hook.store(url, { timeoutMs: 5000, guardMs: 5000 })
  await tick()
  assert.equal(fake.calls.download.length, 1, 'one download for two concurrent stores')
  release()
  const [r1, r2] = await Promise.all([p1, p2])
  assert.ok(r1 && r2)
  assert.equal(r1.path, r2.path)
  assert.equal(r1.bytes, 500)
  assert.equal(fake.calls.download.length, 1)
  assert.equal(await hook.getCacheSize(), 500)
})

// ============================================================================
// graceful failures
// ============================================================================
test('failed downloads fail gracefully: HTTP error, cancelled/timeout, thrown, zero bytes, missing temp file, move failure', async() => {
  const url = 'https://cdn.test/bad.mp3'
  const scenarios = [
    { name: 'HTTP 404', download: async() => ({ statusCode: 404, bytesWritten: 0, path: null, error: 'HTTP 404' }) },
    { name: 'cancelled/timeout', download: async() => ({ statusCode: 0, bytesWritten: 0, path: null, cancelled: true, error: 'Download cancelled or timed out' }) },
    { name: 'download throws', download: async() => { throw new Error('bridge down') } },
    { name: 'zero bytes', download: async() => ({ statusCode: 200, bytesWritten: 0, path: null }) },
    { name: '200 but temp file missing', download: async() => ({ statusCode: 200, bytesWritten: 100, path: null }) },
    { name: 'move failure', moveError: true },
  ]
  for (const s of scenarios) {
    const fake = createFakeBridge({ download: s.download, moveError: s.moveError })
    const { hook } = loadModule(fake.bridge)
    const result = await hook.store(url, { timeoutMs: 500, guardMs: 500 })
    assert.equal(result, null, s.name + ': returns null')
    assert.equal(await hook.isCached(url), false, s.name + ': not cached')
    assert.equal(await hook.getCacheSize(), 0, s.name + ': nothing stored')
    assert.equal(fake.files.size, 0, s.name + ': no partial/temp file left behind')
  }
})

test('a hung bridge download is abandoned by the JS guard and cancelled; playback is never blocked', async() => {
  const fake = createFakeBridge({ download: () => new Promise(function() {}) }) // never settles
  const { hook } = loadModule(fake.bridge)
  const url = 'https://cdn.test/hang.mp3'
  const started = Date.now()
  const result = await hook.store(url, { timeoutMs: 10, guardMs: 35 })
  const elapsed = Date.now() - started
  assert.equal(result, null)
  assert.ok(elapsed >= 25 && elapsed < 2000, 'guard fired promptly: ' + elapsed + 'ms')
  assert.equal(fake.calls.download.length, 1)
  assert.equal(fake.calls.cancel.length, 1)
  assert.equal(fake.calls.cancel[0], fake.calls.download[0].params.jobId)
  assert.equal(await hook.isCached(url), false)
  assert.equal(await hook.getCacheSize(), 0)
})

test('a download that finishes after the guard abandoned it is not published', async() => {
  let finish
  const fake = createFakeBridge({
    defaultSize: 300,
    download: (params, _opts, helpers) => new Promise(resolve => {
      finish = () => {
        helpers.writeFile(params.path, helpers.payloadFor(params.url))
        resolve({ statusCode: 200, bytesWritten: 300, path: params.path, name: 'x', jobId: params.jobId })
      }
    }),
  })
  const { hook } = loadModule(fake.bridge)
  const url = 'https://cdn.test/late.mp3'
  const result = await hook.store(url, { timeoutMs: 10, guardMs: 25 })
  assert.equal(result, null)
  assert.equal(fake.calls.cancel.length, 1)
  // The native side eventually answers; the late completion must be cleaned up.
  finish()
  await tick(12)
  assert.equal(await hook.isCached(url), false)
  assert.equal(await hook.getCacheSize(), 0)
  assert.equal(fake.files.size, 0, 'late .part file removed')
})

// ============================================================================
// size limit / eviction
// ============================================================================
test('maxBytes: an oversized file is discarded; the oldest entries are evicted to stay within the limit; stale .part files are cleaned', async() => {
  const urlA = 'https://cdn.test/a.mp3'
  const urlB = 'https://cdn.test/b.mp3'
  const urlC = 'https://cdn.test/c.mp3'
  const urlBig = 'https://cdn.test/big.mp3'
  const fake = createFakeBridge({ sizes: { [urlA]: 400, [urlB]: 400, [urlC]: 400, [urlBig]: 2000 } })
  const { hook } = loadModule(fake.bridge)

  // Oversized single file: downloaded, then discarded (never cached, nothing left).
  assert.equal(await hook.store(urlBig, { maxBytes: 1000, timeoutMs: 500, guardMs: 500 }), null)
  assert.equal(await hook.isCached(urlBig), false)
  assert.equal(fake.files.size, 0)

  // Stale .part from a crashed earlier run is removed by the next eviction pass.
  fake.writeFile('cache:/audio/leftover.mp3.dead.part', new Uint8Array(700))
  fake.makeDir('cache:/audio')

  const a = await hook.store(urlA, { maxBytes: 1000 })
  assert.ok(a && a.bytes === 400)
  await sleep(2)
  const b = await hook.store(urlB, { maxBytes: 1000 })
  assert.ok(b)
  await sleep(2)
  assert.equal(await hook.getCacheSize(), 800)
  assert.equal(fake.files.has('cache:/audio/leftover.mp3.dead.part'), false, 'stale .part cleaned')

  // C pushes the total to 1200 > 1000: the oldest (A) is evicted.
  await sleep(2)
  const c = await hook.store(urlC, { maxBytes: 1000 })
  assert.ok(c)
  assert.equal(await hook.isCached(urlA), false, 'oldest entry evicted')
  assert.equal(await hook.isCached(urlB), true)
  assert.equal(await hook.isCached(urlC), true)
  assert.equal(await hook.getCacheSize(), 800)
  assert.deepEqual(Array.from(fake.files.keys()).sort(), [b.path, c.path].sort())

  // A larger limit keeps everything.
  const urlD = 'https://cdn.test/d.mp3'
  fake.payloadFor(urlD) // default 1000 bytes
  const d = await hook.store(urlD, { maxBytes: 5000 })
  assert.ok(d)
  assert.equal(await hook.getCacheSize(), 1800)
  assert.equal(await hook.isCached(urlB), true)
})

test('at most three downloads run at once; a fourth URL is skipped gracefully and can be cached once a slot frees up', async() => {
  const resolvers = {}
  const fake = createFakeBridge({
    defaultSize: 100,
    download: (params, _opts, helpers) => new Promise(resolve => {
      resolvers[params.url] = () => {
        helpers.writeFile(params.path, helpers.payloadFor(params.url))
        resolve({ statusCode: 200, bytesWritten: 100, path: params.path, name: 'x', jobId: params.jobId })
      }
    }),
  })
  const { hook } = loadModule(fake.bridge)
  const urls = ['a', 'b', 'c', 'd'].map(x => 'https://cdn.test/' + x + '.mp3')
  const pending = urls.slice(0, 3).map(u => hook.store(u, { timeoutMs: 5000, guardMs: 5000 }))
  await tick()
  assert.equal(fake.calls.download.length, 3)
  assert.equal(await hook.store(urls[3], { timeoutMs: 5000, guardMs: 5000 }), null, '4th concurrent download is skipped')
  assert.equal(fake.calls.download.length, 3)
  assert.equal(await hook.isCached(urls[3]), false)

  // Finish the oldest job: a slot frees up and the skipped URL can be cached.
  resolvers[urls[0]]()
  await pending[0]
  await tick()
  const d = hook.store(urls[3], { timeoutMs: 5000, guardMs: 5000 })
  await tick()
  assert.equal(fake.calls.download.length, 4)
  resolvers[urls[1]]()
  resolvers[urls[2]]()
  resolvers[urls[3]]()
  const results = await Promise.all([pending[1], pending[2], d])
  for (const r of results) assert.ok(r && r.bytes === 100)
  await tick(12)
  assert.equal(await hook.getCacheSize(), 400)
})

// ============================================================================
// clearCache
// ============================================================================
test('clearCache deletes every cached file + the folder, cancels active downloads, and an in-flight store cannot publish afterwards', async() => {
  let finish
  let mode = 'normal'
  const fake = createFakeBridge({
    defaultSize: 256,
    download: (params, _opts, helpers) => {
      if (mode === 'normal') {
        const payload = helpers.payloadFor(params.url)
        helpers.writeFile(params.path, payload)
        return Promise.resolve({ statusCode: 200, bytesWritten: payload.length, path: params.path, name: 'x', jobId: params.jobId })
      }
      // 'deferred': wait until the test finishes the download after clearCache().
      return new Promise(resolve => {
        finish = () => {
          helpers.writeFile(params.path, helpers.payloadFor(params.url))
          resolve({ statusCode: 200, bytesWritten: 256, path: params.path, name: 'x', jobId: params.jobId })
        }
      })
    },
  })
  const { hook } = loadModule(fake.bridge)
  const urlA = 'https://cdn.test/a.mp3'
  const urlB = 'https://cdn.test/b.mp3'
  await hook.store(urlA, { maxBytes: 1024 * 1024 })
  await hook.store(urlB, { maxBytes: 1024 * 1024 })
  assert.equal(await hook.getCacheSize(), 512)

  mode = 'deferred'
  const urlC = 'https://cdn.test/c.mp3'
  const inFlight = hook.store(urlC, { timeoutMs: 5000, guardMs: 5000 })
  await tick()
  assert.equal(fake.calls.download.length, 3)
  const jobId = fake.calls.download[2].params.jobId

  await hook.clearCache()
  assert.equal(fake.calls.cancel.includes(jobId), true, 'in-flight download cancelled')
  assert.equal(await hook.getCacheSize(), 0)
  assert.equal(await hook.isCached(urlA), false)
  assert.equal(await hook.isCached(urlB), false)
  assert.equal(fake.files.size, 0)
  assert.equal(fake.dirs.has('cache:/audio'), false, 'audio cache folder removed')
  assert.equal(fake.dirs.has('cache:'), true, 'other cache data untouched')

  // The abandoned download answers "success" after the clear: it must not be published.
  finish()
  assert.equal(await inFlight, null)
  await tick(12)
  assert.equal(await hook.isCached(urlC), false)
  assert.equal(await hook.getCacheSize(), 0)
  assert.equal(fake.files.size, 0)

  // A fresh store after clearCache works again (new job, same final path).
  mode = 'normal'
  const again = await hook.store(urlC, { maxBytes: 1024 * 1024 })
  assert.ok(again)
  assert.equal(again.cached, false)
  assert.equal(await hook.isCached(urlC), true)
  assert.equal(await hook.getCacheSize(), 256)
  await hook.clearCache()
  assert.equal(await hook.getCacheSize(), 0)
  // Clearing an already empty cache is a harmless no-op.
  await hook.clearCache()
  assert.equal(await hook.getCacheSize(), 0)
})

// ============================================================================
// CacheModule app cache (temp:/ + cache:/ minus cache:/audio)
// ============================================================================
test('CacheModule.getAppCacheSize covers temp:/ + cache:/ but skips cache:/audio (reported by the player getCacheSize); clearAppCache clears all', async() => {
  const fake = createFakeBridge()
  fake.writeFile('temp:/song-row-artwork/a.bin', new Uint8Array(2048))
  fake.writeFile('temp:/song-row-artwork/b.bin', new Uint8Array(100))
  fake.writeFile('temp:/error.log', new Uint8Array(500))
  fake.writeFile('temp:/download/part.tmp', new Uint8Array(300))
  fake.writeFile('cache:/other.bin', new Uint8Array(700))
  fake.writeFile('cache:/audio/x.mp3', new Uint8Array(1000))
  const { hook, NativeModules } = loadModule(fake.bridge)
  const CacheModule = NativeModules.CacheModule

  const appSize = await CacheModule.getAppCacheSize()
  assert.equal(appSize, 2048 + 100 + 700, 'temp (minus error.log/download) + cache other files; audio cache excluded')
  const playerSize = await hook.getCacheSize()
  assert.equal(playerSize, 1000, 'audio cache reported by the player hook')
  assert.equal(appSize + playerSize, 2048 + 100 + 700 + 1000, 'ResourceCache total counts every byte once')

  await CacheModule.clearAppCache()
  assert.equal(await hook.getCacheSize(), 0)
  assert.equal(await CacheModule.getAppCacheSize(), 0)
  assert.equal(fake.files.has('temp:/error.log'), true, 'error.log kept')
  assert.equal(fake.files.has('temp:/download/part.tmp'), true, 'in-progress download dir kept')
  assert.equal(fake.files.has('temp:/song-row-artwork/a.bin'), false)
  assert.equal(fake.files.has('cache:/other.bin'), false)
  assert.equal(fake.files.has('cache:/audio/x.mp3'), false)
})

test('plain browser (bridge unavailable): cache hooks are inert and CacheModule falls back to storage.estimate', async() => {
  const fake = createFakeBridge({ available: false })
  const exports = {}
  const window = {}
  const NativeModules = {}
  const mocks = { '@web/bridge': { bridge: fake.bridge } }
  vm.runInNewContext(code, {
    exports,
    module: { exports },
    require: n => mocks[n] ?? {},
    window,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Number,
    String,
    Object,
    Array,
    Promise,
    Uint8Array,
    isFinite,
    navigator: { storage: { estimate: async() => ({ usage: 4321.9 }) } },
  })
  exports.installCacheModule(NativeModules)
  const hook = window.__ZYGOTE_MEDIA_CACHE__
  assert.equal(hook.available, false, 'plain browser: the engine skips cache lookups entirely')
  assert.equal(await hook.lookup('https://cdn.test/a.mp3'), null)
  assert.equal(await hook.isCached('https://cdn.test/a.mp3'), false)
  assert.equal(await hook.store('https://cdn.test/a.mp3', { maxBytes: 1024 }), null)
  assert.equal(await hook.getCacheSize(), 0)
  assert.equal(await hook.remove('https://cdn.test/a.mp3'), false)
  await hook.clearCache()
  assert.equal(fake.calls.download.length, 0)
  assert.equal(await NativeModules.CacheModule.getAppCacheSize(), 4321)
  await NativeModules.CacheModule.clearAppCache()
})
