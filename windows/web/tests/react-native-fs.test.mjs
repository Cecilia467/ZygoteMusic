// react-native-fs download shim tests (audit S-19): cancellation/timeout must
// not fire begin/progress as success, stopDownload aborts a pending browser
// fetch, and jobs are cleaned up only once their promise settles.
//
// Run with:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests

import test from 'node:test'
import assert from 'node:assert/strict'

import { createMockTransport, setTransport } from '../bridge/transport.ts'
import RNFS from '../shims/native/react-native-fs.ts'
import { FileSystem } from '../shims/native/react-native-file-system.ts'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('bridge downloads: success fires begin/progress; cancelled jobs resolve cancelled without callbacks (audit S-19)', async () => {
  const originalWindow = globalThis.window
  const mock = createMockTransport()
  setTransport(mock.clientTransport)
  globalThis.window = {
    __ZYGOTE_UWP__: { version: 1, platform: 'uwp', host: 'ZygoteUwp', capabilities: ['files', 'http'] },
    external: { notify(json) { mock.clientTransport.send(json) } },
    console: { warn() {}, log() {} },
  }
  try {
    let mode = 'ok'
    const calls = { begin: [], progress: [], cancel: [] }
    mock.host.onRequest((req) => {
      if (req.method === 'files.download') {
        const jobId = req.params.jobId
        if (mode === 'ok') {
          // Emit an interim progress event, then the final result.
          mock.host.emit('download.progress', { jobId: String(jobId), bytesWritten: 50, contentLength: 123 })
          mock.host.respond(req.id, { statusCode: 200, bytesWritten: 123, path: 'temp:/ok.mp3', name: 'ok.mp3', jobId, contentLength: 123 })
        } else if (mode === 'native-cancel') {
          mock.host.respond(req.id, { statusCode: 0, bytesWritten: 0, path: null, name: '', jobId, cancelled: true, error: 'Download cancelled or timed out' })
        } else if (mode === 'pending') {
          pendingRequests.push(req)
        }
        return
      }
      if (req.method === 'files.cancelDownload') {
        calls.cancel.push(req.params)
        mock.host.respond(req.id, { cancelled: true, jobId: req.params.jobId })
        // The native download then resolves as cancelled.
        const pending = pendingRequests.shift()
        if (pending) mock.host.respond(pending.id, { statusCode: 0, bytesWritten: 0, path: null, name: '', jobId: pending.params.jobId, cancelled: true, error: 'Download cancelled' })
        return
      }
      mock.host.fail(req.id, { code: 'ENOSUCHMETHOD', message: 'unexpected ' + req.method })
    })
    const pendingRequests = []

    // 1) Successful download: begin + interim progress event + final progress.
    const okJob = RNFS.downloadFile({
      fromUrl: 'https://cdn.example.com/ok.mp3',
      toFile: 'temp:/ok.mp3',
      headers: { 'User-Agent': 'test' },
      begin: (res) => calls.begin.push(res),
      progress: (res) => calls.progress.push(res),
    })
    const okResult = await okJob.promise
    assert.deepEqual(okResult, { jobId: okJob.jobId, statusCode: 200, bytesWritten: 123 })
    assert.equal(calls.begin.length, 1)
    assert.equal(calls.begin[0].statusCode, 200)
    assert.ok(calls.progress.some((p) => p.bytesWritten === 50), 'interim progress event delivered')
    assert.ok(calls.progress.some((p) => p.bytesWritten === 123), 'final progress delivered')

    // 2) Native cancelled/timeout result: no begin/progress, clean cancelled result.
    mode = 'native-cancel'
    calls.begin.length = 0
    calls.progress.length = 0
    const timeoutJob = RNFS.downloadFile({
      fromUrl: 'https://cdn.example.com/slow.mp3',
      toFile: 'temp:/slow.mp3',
      begin: (res) => calls.begin.push(res),
      progress: (res) => calls.progress.push(res),
    })
    const timeoutResult = await timeoutJob.promise
    assert.deepEqual(timeoutResult, { jobId: timeoutJob.jobId, statusCode: 0, bytesWritten: 0, cancelled: true })
    assert.deepEqual(calls.begin, [], 'begin must not fire for a cancelled/timed-out download')
    assert.deepEqual(calls.progress, [], 'progress must not fire for a cancelled/timed-out download')

    // 3) stopDownload() while pending: native cancel is requested, the promise
    // resolves cancelled (not rejected), and no begin/progress callbacks fire.
    mode = 'pending'
    calls.begin.length = 0
    calls.progress.length = 0
    const stoppedJob = RNFS.downloadFile({
      fromUrl: 'https://cdn.example.com/big.mp3',
      toFile: 'temp:/big.mp3',
      begin: (res) => calls.begin.push(res),
      progress: (res) => calls.progress.push(res),
    })
    await sleep(5)
    RNFS.stopDownload(stoppedJob.jobId)
    // A second stopDownload before settlement is harmless.
    RNFS.stopDownload(stoppedJob.jobId)
    const stoppedResult = await stoppedJob.promise
    assert.deepEqual(stoppedResult, { jobId: stoppedJob.jobId, statusCode: 0, bytesWritten: 0, cancelled: true })
    assert.ok(calls.cancel.length >= 1, 'files.cancelDownload was sent to the bridge')
    assert.equal(calls.cancel[0].jobId, stoppedJob.jobId)
    assert.deepEqual(calls.begin, [])
    assert.deepEqual(calls.progress, [])
    // Late progress events for the stopped job are ignored.
    mock.host.emit('download.progress', { jobId: String(stoppedJob.jobId), bytesWritten: 999, contentLength: 1000 })
    assert.deepEqual(calls.progress, [])
    // After settlement stopDownload is a no-op.
    const cancelCount = calls.cancel.length
    RNFS.stopDownload(stoppedJob.jobId)
    assert.equal(calls.cancel.length, cancelCount)
  } finally {
    setTransport(null)
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
  }
})

test('browser fallback: stopDownload aborts a pending fetch and suppresses callbacks (audit S-19)', async () => {
  const originalWindow = globalThis.window
  const originalFetch = globalThis.fetch
  delete globalThis.window
  setTransport(null)
  try {
    const calls = { begin: [], progress: [] }
    // A fetch that never responds until its AbortSignal fires.
    globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
      const signal = init && init.signal
      const abort = () => {
        const err = new Error('The operation was aborted')
        err.name = 'AbortError'
        reject(err)
      }
      if (signal && signal.aborted) { abort(); return }
      if (signal) signal.addEventListener('abort', abort)
    })
    const job = RNFS.downloadFile({
      fromUrl: 'https://cdn.example.com/slow.mp3',
      toFile: 'temp:/browser-slow.mp3',
      begin: (res) => calls.begin.push(res),
      progress: (res) => calls.progress.push(res),
    })
    await sleep(10)
    RNFS.stopDownload(job.jobId)
    const result = await job.promise
    assert.deepEqual(result, { jobId: job.jobId, statusCode: 0, bytesWritten: 0, cancelled: true })
    assert.deepEqual(calls.begin, [])
    assert.deepEqual(calls.progress, [])
  } finally {
    globalThis.fetch = originalFetch
    if (originalWindow !== undefined) globalThis.window = originalWindow
  }
})

test('browser fallback: streams to the virtual FS, reports progress, and handles non-2xx without callbacks-as-success', async () => {
  const originalWindow = globalThis.window
  const originalFetch = globalThis.fetch
  delete globalThis.window
  setTransport(null)
  try {
    const calls = { begin: [], progress: [] }
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('missing')) {
        return { ok: false, status: 404, headers: { get: () => null }, body: null }
      }
      const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])]
      let index = 0
      return {
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === 'content-length' ? '5' : null) },
        body: {
          getReader() {
            return {
              read: async () => {
                await sleep(2)
                if (init && init.signal && init.signal.aborted) {
                  const err = new Error('aborted')
                  err.name = 'AbortError'
                  throw err
                }
                if (index >= chunks.length) return { done: true, value: undefined }
                return { done: false, value: chunks[index++] }
              },
              cancel: async () => {},
            }
          },
        },
      }
    }
    const job = RNFS.downloadFile({
      fromUrl: 'https://cdn.example.com/stream.mp3',
      toFile: 'temp:/stream.mp3',
      begin: (res) => calls.begin.push(res),
      progress: (res) => calls.progress.push(res),
    })
    const result = await job.promise
    assert.deepEqual(result, { jobId: job.jobId, statusCode: 200, bytesWritten: 5 })
    assert.equal(calls.begin.length, 1)
    assert.equal(calls.begin[0].statusCode, 200)
    assert.equal(calls.begin[0].contentLength, 5)
    assert.ok(calls.progress.some((p) => p.bytesWritten === 5 && p.contentLength === 5), 'final progress reported')
    const stored = await FileSystem.readFile('temp:/stream.mp3', 'base64')
    assert.deepEqual(Array.from(Buffer.from(stored, 'base64')), [1, 2, 3, 4, 5])

    // Non-2xx: begin reports the status, no progress, resolves with the status.
    const before = calls.progress.length
    const missing = RNFS.downloadFile({
      fromUrl: 'https://cdn.example.com/missing.mp3',
      toFile: 'temp:/missing.mp3',
      begin: (res) => calls.begin.push(res),
      progress: (res) => calls.progress.push(res),
    })
    const missingResult = await missing.promise
    assert.deepEqual(missingResult, { jobId: missing.jobId, statusCode: 404, bytesWritten: 0 })
    assert.equal(calls.begin[calls.begin.length - 1].statusCode, 404)
    assert.equal(calls.progress.length, before, 'no progress callback for a non-2xx response')
  } finally {
    globalThis.fetch = originalFetch
    if (originalWindow !== undefined) globalThis.window = originalWindow
  }
})
