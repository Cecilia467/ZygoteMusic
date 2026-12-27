// Web/UWP replacement for the parts of react-native-fs used by the app
// (downloadFile / stopDownload). Downloads are executed by the UWP bridge in
// the background (with progress events and cancellation); in a plain browser
// we fall back to fetch + the in-memory file system.
import { bridge } from '@web/bridge'
import { FileSystem } from './react-native-file-system'

export interface DownloadFileOptions {
  fromUrl: string
  toFile: string
  headers?: Record<string, string>
  progress?: (res: { jobId: number, statusCode: number, bytesWritten: number, contentLength: number }) => void
  begin?: (res: { jobId: number, statusCode: number, contentLength: number }) => void
  progressInterval?: number
  connectionTimeout?: number
  readTimeout?: number
  background?: boolean
  discretionary?: boolean
  cacheable?: boolean
}

interface Job {
  jobId: number
  cancelled: boolean
  cancel: () => void
  options: DownloadFileOptions
  bridgeJobId?: string | number
}

const jobs = new Map<number, Job>()
let jobSeed = 1
let progressBound = false
const bridgeJobToLocal = new Map<string, number>()

const bindProgress = () => {
  if (progressBound) return
  progressBound = true
  try {
    bridge.on('download.progress', (payload: any) => {
      const localId = bridgeJobToLocal.get(String(payload?.jobId))
      if (localId == null) return
      const job = jobs.get(localId)
      if (!job || job.cancelled) return
      try {
        job.options.progress?.({
          jobId: localId,
          statusCode: 200,
          bytesWritten: Number(payload?.bytesWritten ?? 0),
          contentLength: Number(payload?.contentLength ?? 0),
        })
      } catch {}
    })
  } catch {}
}

const browserDownload = async(job: Job): Promise<{ jobId: number, statusCode: number, bytesWritten: number }> => {
  const { fromUrl, toFile, headers, progress, begin } = job.options
  const res = await fetch(fromUrl, { headers: headers || {} })
  if (!res.ok) {
    begin?.({ jobId: job.jobId, statusCode: res.status, contentLength: 0 })
    return { jobId: job.jobId, statusCode: res.status, bytesWritten: 0 }
  }
  const total = Number(res.headers.get('content-length') || 0)
  begin?.({ jobId: job.jobId, statusCode: res.status, contentLength: total })
  let bytes: Uint8Array
  if (res.body && (res.body as any).getReader) {
    const reader = (res.body as any).getReader()
    const parts: Uint8Array[] = []
    let received = 0
    let lastReport = 0
    for (;;) {
      if (job.cancelled) { try { await reader.cancel() } catch {}; return { jobId: job.jobId, statusCode: res.status, bytesWritten: received } }
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        parts.push(value)
        received += value.length
        const now = Date.now()
        if (now - lastReport > 250) {
          lastReport = now
          try { progress?.({ jobId: job.jobId, statusCode: res.status, bytesWritten: received, contentLength: total }) } catch {}
        }
      }
    }
    bytes = new Uint8Array(received)
    let at = 0
    for (const p of parts) { bytes.set(p, at); at += p.length }
  } else {
    bytes = new Uint8Array(await res.arrayBuffer())
  }
  if (job.cancelled) return { jobId: job.jobId, statusCode: res.status, bytesWritten: 0 }
  await FileSystem.writeFile(toFile, bytesToBase64(bytes), 'base64')
  try { progress?.({ jobId: job.jobId, statusCode: res.status, bytesWritten: bytes.length, contentLength: total || bytes.length }) } catch {}
  return { jobId: job.jobId, statusCode: res.status, bytesWritten: bytes.length }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as any)
  return btoa(binary)
}

const RNFS: Record<string, any> = {
  downloadFile(options: DownloadFileOptions): { jobId: number, promise: Promise<{ jobId: number, statusCode: number, bytesWritten: number }> } {
    if (!options || !options.fromUrl || !options.toFile) throw new Error('downloadFile requires fromUrl and toFile')
    const jobId = jobSeed++
    const job: Job = { jobId, cancelled: false, cancel: () => { job.cancelled = true }, options }
    jobs.set(jobId, job)
    if (bridge.available) {
      bindProgress()
      const bridgeJobId = jobId
      bridgeJobToLocal.set(String(bridgeJobId), jobId)
      job.bridgeJobId = bridgeJobId
      // The bridge download applies timeoutMs to the whole job; combine the
      // caller's connection + read budgets so a black-holed request can't stay
      // "running" forever (previously both options were dropped and 0 = no limit).
      const connectTimeout = Number(options.connectionTimeout) || 0
      const readTimeout = Number(options.readTimeout) || 0
      const timeoutMs = connectTimeout + readTimeout
      const promise = bridge.files.download({
        url: options.fromUrl,
        path: options.toFile,
        headers: options.headers || {},
        jobId: bridgeJobId,
        timeoutMs,
      }, { timeoutMs: 0 }).then(result => {
        jobs.delete(jobId)
        bridgeJobToLocal.delete(String(bridgeJobId))
        const statusCode = Number(result?.statusCode ?? 0)
        const bytesWritten = Number(result?.bytesWritten ?? 0)
        try { options.begin?.({ jobId, statusCode, contentLength: bytesWritten }) } catch {}
        if (statusCode >= 200 && statusCode < 300 && bytesWritten > 0) {
          try { options.progress?.({ jobId, statusCode, bytesWritten, contentLength: bytesWritten }) } catch {}
        }
        return { jobId, statusCode, bytesWritten }
      }).catch(err => {
        jobs.delete(jobId)
        bridgeJobToLocal.delete(String(bridgeJobId))
        throw err
      })
      return { jobId, promise }
    }
    const promise = browserDownload(job).finally(() => { jobs.delete(jobId) })
    return { jobId, promise }
  },
  stopDownload(jobId: number | string) {
    const job = jobs.get(Number(jobId))
    if (!job) return
    job.cancelled = true
    if (bridge.available) {
      const target = job.bridgeJobId ?? jobId
      void bridge.files.cancelDownload(target).catch(() => {})
    }
    jobs.delete(Number(jobId))
  },
  // Path constants used by some react-native-fs consumers; kept for parity.
  DocumentDirectoryPath: 'local:',
  CachesDirectoryPath: 'temp:',
  TemporaryDirectoryPath: 'temp:',
  ExternalDirectoryPath: 'local:',
  ExternalStorageDirectoryPath: 'local:',
  MainBundlePath: 'local:',
}

export default RNFS
