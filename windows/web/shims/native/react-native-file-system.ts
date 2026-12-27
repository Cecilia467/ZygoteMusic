// Web/UWP implementation of react-native-file-system.
//
// UWP: every operation goes through the native bridge (`files.*`), which maps
// `temp:/...` to ApplicationData.TemporaryFolder and `local:/...` to
// ApplicationData.LocalFolder, and `pick:<token>:/...` to picked folders.
// Browser: an in-memory VFS keeps the app functional for development and for
// imports/exports that round-trip through the picker / download paths.
import { gzip as pakoGzip, ungzip as pakoUngzip } from 'pako'
import CryptoJS from 'crypto-js'
// Relative imports (not the `@web/*` Vite alias) so this module can also be
// imported directly by `node --test` for the playable-url / download tests.
import { bridge } from '../../bridge/index.ts'
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from '../../bridge/codec.ts'

export type Encoding = 'base64' | 'utf8'
export type HashAlgorithm = 'md5' | 'sha1' | 'sha224' | 'sha256' | 'sha384' | 'sha512'

export interface FileType {
  name: string
  path: string
  isDirectory: boolean
  isFile: boolean
  lastModified: number
  canRead: boolean
  data: string
  mimeType: string
  size: number
}

export interface OpenDocumentOptions {
  mimeTypes?: string[]
  extTypes?: string[]
  multi?: boolean
  toPath?: string
  encoding?: Encoding
}

export const Dirs = {
  CacheDir: 'temp:',
  DocumentDir: 'local:',
  MainBundleDir: 'local:',
  SDCardDir: 'local:',
  DatabaseDir: 'local:',
}

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------
export const normalizePath = (input: string): string => {
  let value = String(input ?? '').replace(/\\/g, '/')
  if (!value) return value
  // Collapse duplicate slashes but keep the scheme separator (`temp:/x`).
  const schemeMatch = /^([a-zA-Z][\w+.-]*:|pick:[^/]+:)(\/+)?/.exec(value)
  if (schemeMatch) {
    const rest = value.slice(schemeMatch[0].length).replace(/\/+/g, '/').replace(/^\/+/, '')
    return `${schemeMatch[1]}/${rest}`
  }
  value = value.replace(/\/+/g, '/').replace(/^\/+/, '')
  return value
}

const baseName = (p: string) => {
  const clean = p.replace(/\/+$/, '')
  const i = clean.lastIndexOf('/')
  return i >= 0 ? clean.slice(i + 1) : clean
}

const dirName = (p: string) => {
  const clean = p.replace(/\/+$/, '')
  const i = clean.lastIndexOf('/')
  if (i < 0) return ''
  // `temp:/a` -> `temp:` (joinPath adds the slash back)
  return clean.slice(0, i)
}

const joinPath = (dir: string, name: string) => {
  const d = dir.replace(/\/+$/, '')
  const n = name.replace(/^\/+/, '')
  if (!d) return n
  if (d.endsWith(':')) return `${d}/${n}`
  return `${d}/${n}`
}

const mimeFromName = (name: string): string => {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  const map: Record<string, string> = {
    mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ape: 'audio/ape', wma: 'audio/x-ms-wma',
    lrc: 'text/plain', txt: 'text/plain', json: 'application/json', js: 'application/javascript', mjs: 'application/javascript',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  }
  return map[ext] || 'application/octet-stream'
}

// ---------------------------------------------------------------------------
// Browser fallback VFS (in memory)
// ---------------------------------------------------------------------------
interface VfsNode { isDirectory: boolean, bytes: Uint8Array, lastModified: number }

const vfs = new Map<string, VfsNode>()
const VFS_ROOT = new Set(['temp:', 'local:', 'local:/'])

const vfsKey = (p: string) => {
  const n = normalizePath(p)
  return n.endsWith('/') && n.length > 1 ? n.slice(0, -1) : n
}

const vfsEnsureDirs = (p: string) => {
  const key = vfsKey(p)
  const scheme = /^(temp:|local:|pick:[^/]+:)/.exec(key)
  if (scheme) {
    let prefix = scheme[1]
    const rest = key.slice(prefix.length).replace(/^\/+/, '').split('/').filter(Boolean)
    vfs.set(prefix, vfs.get(prefix) ?? { isDirectory: true, bytes: new Uint8Array(0), lastModified: Date.now() })
    vfs.set(`${prefix}/`, vfs.get(`${prefix}/`) ?? { isDirectory: true, bytes: new Uint8Array(0), lastModified: Date.now() })
    for (const part of rest) {
      prefix = joinPath(prefix, part)
      const node = vfs.get(prefix)
      if (node && !node.isDirectory) throw new Error(`ENOTDIR: ${prefix}`)
      if (!node) vfs.set(prefix, { isDirectory: true, bytes: new Uint8Array(0), lastModified: Date.now() })
    }
  }
}

const vfsStat = (p: string): FileType => {
  const key = vfsKey(p)
  if (key === 'temp:' || key === 'local:' || key === 'temp:/' || key === 'local:/') {
    return { name: baseName(key) || key, path: key.endsWith('/') ? key : key + '/', isDirectory: true, isFile: false, lastModified: 0, canRead: true, data: '', mimeType: '', size: 0 }
  }
  const node = vfs.get(key) ?? vfs.get(key + '/')
  if (!node) throw new Error(`ENOENT: no such file or directory, stat '${p}'`)
  return {
    name: baseName(key),
    path: key,
    isDirectory: node.isDirectory,
    isFile: !node.isDirectory,
    lastModified: node.lastModified,
    canRead: true,
    data: '',
    mimeType: node.isDirectory ? '' : mimeFromName(key),
    size: node.isDirectory ? 0 : node.bytes.length,
  }
}

const vfsReadBytes = (p: string): Uint8Array => {
  const key = vfsKey(p)
  const node = vfs.get(key)
  if (!node) throw new Error(`ENOENT: no such file or directory, open '${p}'`)
  if (node.isDirectory) throw new Error(`EISDIR: illegal operation on a directory, read '${p}'`)
  return node.bytes
}

const vfsWriteBytes = (p: string, bytes: Uint8Array, append = false) => {
  const key = vfsKey(p)
  vfsEnsureDirs(dirName(key))
  const prev = vfs.get(key)
  if (prev?.isDirectory) throw new Error(`EISDIR: illegal operation on a directory, open '${p}'`)
  let next = bytes
  if (append && prev) {
    next = new Uint8Array(prev.bytes.length + bytes.length)
    next.set(prev.bytes, 0)
    next.set(bytes, prev.bytes.length)
  }
  vfs.set(key, { isDirectory: false, bytes: next, lastModified: Date.now() })
}

const vfsChildren = (dir: string): FileType[] => {
  const key = vfsKey(dir)
  vfsEnsureDirs(key)
  const prefix = key.endsWith('/') ? key : key + '/'
  const out: FileType[] = []
  for (const [p, node] of vfs) {
    if (!p.startsWith(prefix)) continue
    const rest = p.slice(prefix.length)
    if (!rest || rest.includes('/')) continue
    out.push({
      name: rest,
      path: p,
      isDirectory: node.isDirectory,
      isFile: !node.isDirectory,
      lastModified: node.lastModified,
      canRead: true,
      data: '',
      mimeType: node.isDirectory ? '' : mimeFromName(rest),
      size: node.isDirectory ? 0 : node.bytes.length,
    })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// ---------------------------------------------------------------------------
// Bridge helpers
// ---------------------------------------------------------------------------
const hasBridge = () => bridge.available
const READ_CHUNK = 360000
const WRITE_CHUNK = 360000

interface BridgeFile {
  name?: string
  path?: string
  size?: number
  isFolder?: boolean
  lastModified?: number
  mime?: string
  id?: string
}

const toFileType = (info: BridgeFile, requestedPath?: string): FileType => {
  const path = info.path || requestedPath || ''
  const isDirectory = !!info.isFolder
  return {
    name: info.name || baseName(path),
    path,
    isDirectory,
    isFile: !isDirectory,
    lastModified: info.lastModified ?? 0,
    canRead: true,
    data: '',
    mimeType: info.mime || (isDirectory ? '' : mimeFromName(info.name || path)),
    size: info.size ?? 0,
  }
}

const bridgeReadBytes = async(p: string): Promise<Uint8Array> => {
  const info = await bridge.files.stat({ path: p })
  const size = Number(info?.size ?? 0)
  if (!size) return new Uint8Array(0)
  const parts: Uint8Array[] = []
  let offset = 0
  while (offset < size) {
    const chunk = await bridge.files.read({ path: p, offset, length: Math.min(READ_CHUNK, size - offset), encoding: 'base64' })
    const data = base64ToBytes(chunk?.data || '')
    if (!data.length) break
    parts.push(data)
    offset += data.length
    if (chunk?.eof) break
  }
  let total = 0
  for (const part of parts) total += part.length
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

const bridgeWriteBytes = async(p: string, bytes: Uint8Array, append = false): Promise<void> => {
  let start = 0
  if (append) {
    try {
      const info = await bridge.files.stat({ path: p })
      start = Number(info?.size ?? 0)
    } catch { start = 0 }
  }
  if (bytes.length === 0) {
    if (!append) await bridge.files.write({ path: p, data: '', encoding: 'base64', offset: 0 })
    return
  }
  let offset = 0
  let first = true
  while (offset < bytes.length) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + WRITE_CHUNK))
    await bridge.files.write({
      path: p,
      data: bytesToBase64(slice),
      encoding: 'base64',
      offset: start + offset,
      append: false,
    })
    // The first write with offset 0 truncates an existing file; later chunks
    // are written at their byte offset.
    first = false
    offset += slice.length
  }
  void first
}

const readBytes = async(p: string): Promise<Uint8Array> => hasBridge() ? bridgeReadBytes(p) : vfsReadBytes(p)
const writeBytes = async(p: string, bytes: Uint8Array, append = false): Promise<void> => hasBridge() ? bridgeWriteBytes(p, bytes, append) : vfsWriteBytes(p, bytes, append)

// ---------------------------------------------------------------------------
// FileSystem API
// ---------------------------------------------------------------------------
const FileSystem = {
  async cp(source: string, target: string): Promise<void> {
    if (hasBridge()) {
      await bridge.request('files.copy', { from: source, to: target })
      return
    }
    const bytes = vfsReadBytes(source)
    vfsWriteBytes(target, bytes)
  },
  async exists(path: string): Promise<boolean> {
    if (hasBridge()) {
      try { return await bridge.files.exists(path) } catch { return false }
    }
    const key = vfsKey(path)
    return vfs.has(key) || vfs.has(key + '/') || VFS_ROOT.has(key) || VFS_ROOT.has(key + '/')
  },
  async ls(path: string): Promise<FileType[]> {
    if (hasBridge()) {
      const res = await bridge.files.list({ path })
      return (res?.entries || []).map(entry => toFileType(entry))
    }
    return vfsChildren(path)
  },
  async mkdir(path: string): Promise<FileType> {
    if (hasBridge()) {
      await bridge.files.mkdir(path)
      return { name: baseName(path), path, isDirectory: true, isFile: false, lastModified: Date.now(), canRead: true, data: '', mimeType: '', size: 0 }
    }
    vfsEnsureDirs(path)
    return vfsStat(path)
  },
  async mv(source: string, target: string): Promise<boolean> {
    if (hasBridge()) {
      await bridge.request('files.move', { from: source, to: target })
      return true
    }
    const bytes = vfsReadBytes(source)
    vfsWriteBytes(target, bytes)
    vfs.delete(vfsKey(source))
    return true
  },
  async rename(source: string, name: string): Promise<boolean> {
    const parent = dirName(source)
    return this.mv(source, joinPath(parent, name))
  },
  async readFile(path: string, encoding: Encoding = 'utf8'): Promise<string> {
    const bytes = await readBytes(path)
    return encoding === 'base64' ? bytesToBase64(bytes) : utf8Decode(bytes)
  },
  async stat(path: string): Promise<FileType> {
    if (hasBridge()) {
      const info = await bridge.files.stat({ path })
      return toFileType(info, path)
    }
    return vfsStat(path)
  },
  async unlink(path: string): Promise<boolean> {
    if (hasBridge()) {
      await bridge.files.delete({ path })
      return true
    }
    const key = vfsKey(path)
    let removed = false
    for (const p of Array.from(vfs.keys())) {
      if (p === key || p === key + '/' || p.startsWith(key + '/')) { vfs.delete(p); removed = true }
    }
    return removed
  },
  async writeFile(path: string, data: string, encoding: Encoding = 'utf8'): Promise<void> {
    const bytes = encoding === 'base64' ? base64ToBytes(String(data ?? '')) : utf8Encode(String(data ?? ''))
    await writeBytes(path, bytes, false)
  },
  async appendFile(path: string, data: string, encoding: Encoding = 'utf8'): Promise<void> {
    const bytes = encoding === 'base64' ? base64ToBytes(String(data ?? '')) : utf8Encode(String(data ?? ''))
    if (!bytes.length) return
    await writeBytes(path, bytes, true)
  },
  async gzipFile(source: string, target: string): Promise<void> {
    const bytes = await readBytes(source)
    const gz = pakoGzip(bytes)
    await writeBytes(target, gz, false)
  },
  async unGzipFile(source: string, target: string): Promise<void> {
    const bytes = await readBytes(source)
    const raw = pakoUngzip(bytes)
    await writeBytes(target, raw, false)
  },
  async gzipString(data: string, encoding: Encoding = 'utf8'): Promise<string> {
    const bytes = encoding === 'base64' ? base64ToBytes(String(data ?? '')) : utf8Encode(String(data ?? ''))
    return bytesToBase64(pakoGzip(bytes))
  },
  async unGzipString(data: string, encoding: Encoding = 'utf8'): Promise<string> {
    const raw = pakoUngzip(base64ToBytes(String(data ?? '')))
    return encoding === 'base64' ? bytesToBase64(raw) : utf8Decode(raw)
  },
  async hash(path: string, algorithm: HashAlgorithm = 'md5'): Promise<string> {
    const bytes = await readBytes(path)
    const word = CryptoJS.lib.WordArray.create(bytes as any)
    switch (algorithm) {
      case 'md5': return CryptoJS.MD5(word).toString()
      case 'sha1': return CryptoJS.SHA1(word).toString()
      case 'sha224': return CryptoJS.SHA224(word).toString()
      case 'sha256': return CryptoJS.SHA256(word).toString()
      case 'sha384': return CryptoJS.SHA384(word).toString()
      case 'sha512': return CryptoJS.SHA512(word).toString()
      default: throw new Error(`Invalid hash algorithm: ${String(algorithm)}`)
    }
  },
}

// ---------------------------------------------------------------------------
// Document pickers
// ---------------------------------------------------------------------------
const readBrowserFile = (file: File): Promise<Uint8Array> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
  reader.onerror = () => reject(reader.error || new Error('Failed to read file'))
  reader.readAsArrayBuffer(file)
})

const pickBrowserFile = (options: OpenDocumentOptions): Promise<FileType | null> => new Promise((resolve, reject) => {
  if (typeof document === 'undefined') { resolve(null); return }
  const input = document.createElement('input')
  input.type = 'file'
  input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;'
  const exts = (options.extTypes || []).map(e => e.replace(/^\./, '').toLowerCase())
  const mimes = options.mimeTypes || []
  if (exts.length) input.accept = exts.map(e => '.' + e).join(',')
  else if (mimes.length) input.accept = mimes.join(',')
  let settled = false
  const finish = (value: FileType | null) => {
    if (settled) return
    settled = true
    if (input.parentNode) input.parentNode.removeChild(input)
    resolve(value)
  }
  input.onchange = () => {
    const file = input.files && input.files[0]
    if (!file) { finish(null); return }
    void readBrowserFile(file).then(bytes => {
      // `toPath` (TEMP_FILE_PATH = 'temp:/tempFile') is a directory prefix on
      // Android: the picked file is copied INTO it, keeping its own name.
      const toDir = options.toPath ? normalizePath(options.toPath) : Dirs.CacheDir
      const destPath = joinPath(toDir, file.name)
      try { vfsWriteBytes(destPath, bytes) } catch {}
      finish({
        name: file.name,
        path: destPath,
        isDirectory: false,
        isFile: true,
        lastModified: file.lastModified || Date.now(),
        canRead: true,
        data: destPath,
        mimeType: file.type || mimeFromName(file.name),
        size: bytes.length,
      })
    }).catch(reject)
  }
  input.oncancel = () => finish(null)
  document.body.appendChild(input)
  input.click()
  // If the user dismisses the dialog some engines never fire cancel; keep the
  // promise pending (same as the native picker) rather than rejecting.
})

export const AndroidScoped = {
  async getPersistedUriPermissions(): Promise<string[]> {
    return []
  },
  releasePersistableUriPermission(_path: string): void {},
  async openDocumentTree(isPersist = true): Promise<FileType> {
    if (hasBridge()) {
      const res = await bridge.files.pickFolder()
      const folder = res?.folder
      if (!folder) return null as any
      return {
        name: folder.name || baseName(folder.path),
        path: folder.path,
        isDirectory: true,
        isFile: false,
        lastModified: Date.now(),
        canRead: true,
        data: '',
        mimeType: '',
        size: 0,
      }
    }
    // Browser development fallback: a virtual folder inside the VFS.
    const path = 'local:/Download'
    vfsEnsureDirs(path)
    void isPersist
    return vfsStat(path)
  },
  async openDocument(options: OpenDocumentOptions = {}): Promise<FileType | null> {
    if (hasBridge()) {
      const res = await bridge.request<{ files: BridgeFile[], cancelled?: boolean }>('files.pickFile', {
        multiple: false,
        types: options.extTypes || options.mimeTypes || [],
        toPath: options.toPath,
      }, { timeoutMs: 0 })
      const file = res?.files?.[0]
      if (!file) return null
      // UWP copies picked files to `toPath` and returns the destination in
      // `data`; otherwise the opaque pick id doubles as a readable path.
      const destPath = (file as any).data || file.path || file.id || ''
      return {
        name: file.name || baseName(destPath),
        path: destPath,
        isDirectory: false,
        isFile: true,
        lastModified: file.lastModified ?? Date.now(),
        canRead: true,
        data: destPath,
        mimeType: file.mime || mimeFromName(file.name || destPath),
        size: file.size ?? 0,
      }
    }
    return pickBrowserFile(options)
  },
}

export const getExternalStoragePaths = async(_isRemovable = false): Promise<string[]> => []

export { FileSystem, joinPath }
export default { Dirs, FileSystem, AndroidScoped, getExternalStoragePaths }
