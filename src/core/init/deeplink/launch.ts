/**
 * Normalisation helpers for UWP launch activations (protocol + file
 * associations). Pure functions so they can be unit-tested with `node --test`.
 *
 * Native launch contract (legacy UWP shell notes are historical):
 *   app.getLaunchInfo -> { launches: [{ kind, uri, filePath, name, ext, argument }] }
 *   bridge event `app.launch` -> one item
 *   window.__ZYGOTE_UWP_LAUNCH__ -> Linking-like { getInitialURL(), addEventListener('url') }
 * Protocol activations carry `lxmusic://...` / `xyplayer://...` in `uri`; file
 * activations carry a `file:///...` URI and (when available) the absolute
 * `filePath`.
 */

export interface UwpLaunchItem {
  kind?: string
  uri?: string
  filePath?: string
  /** FutureAccessList handle (`pick:<hex>`) usable with every files.* bridge method. */
  handle?: string
  name?: string
  ext?: string
  argument?: string
}

export interface LaunchTarget {
  kind: 'url' | 'file'
  value: string
  /**
   * Optional de-duplication identity. File activations delivered through the
   * bridge carry a `pick:<hex>` handle (preferred for fs access) plus the
   * original path/URI; the Linking-like global only carries the path, so both
   * deliveries must map to the same key.
   */
  key?: string
}

const PROTOCOL_RXP = /^(?:lxmusic|xyplayer):\/\//i
const FILE_URI_RXP = /^file:\/\//i
const LAUNCH_FILE_EXT_RXP = /\.(?:json|lxmc|js|mp3|flac|ogg|wav|m4a|aac|ape|wma|opus)(?:[?#].*)?$/i

/**
 * Convert a `file://` URI into a filesystem path usable by the app's fs layer.
 * `file:///C:/Music/a%20b.mp3` -> `C:/Music/a b.mp3`. Non-file values are
 * returned unchanged (trimmed).
 */
export const fileUriToPath = (uri: string): string => {
  const value = String(uri ?? '').trim()
  if (!FILE_URI_RXP.test(value)) return value
  const match = /^file:\/\/([^/]*)(\/.*)?$/i.exec(value)
  if (!match) return value
  const host = match[1] || ''
  let path = match[2] || ''
  if (host && host.toLowerCase() !== 'localhost') path = '//' + host + path
  try {
    path = decodeURIComponent(path)
  } catch {}
  // `/C:/dir/file` -> `C:/dir/file` (Windows drive letter).
  if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1)
  return path
}

/** Normalise a protocol URI or file URI into a launch target. */
export const launchUrlToTarget = (raw: unknown): LaunchTarget | null => {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) return null
  if (PROTOCOL_RXP.test(value)) return { kind: 'url', value }
  if (FILE_URI_RXP.test(value)) return { kind: 'file', value: fileUriToPath(value) }
  return null
}

const normalizeFilePath = (raw: string): string => {
  const value = raw.trim()
  return FILE_URI_RXP.test(value) ? fileUriToPath(value) : value
}

// De-duplication keys use forward slashes so a bridge item (raw `filePath` with
// backslashes) and the Linking-like global (decoded `file:///` URI) match.
const normalizeKeyPath = (value: string): string => value.trim().replace(/\\/g, '/')

/**
 * Turn one native launch item into the action the JS layer should run.
 * `toast`/`launch`/unknown kinds are ignored unless they carry an explicit
 * supported uri/filePath.
 */
export const launchItemToTarget = (item: unknown): LaunchTarget | null => {
  if (typeof item === 'string') return launchUrlToTarget(item)
  if (!item || typeof item !== 'object') return null
  const record = item as UwpLaunchItem
  const kind = typeof record.kind === 'string' ? record.kind.toLowerCase() : ''
  const uri = typeof record.uri === 'string' ? record.uri.trim() : ''
  const filePath = typeof record.filePath === 'string' ? record.filePath.trim() : ''
  const handle = typeof record.handle === 'string' ? record.handle.trim() : ''

  if (kind === 'protocol') {
    const target = launchUrlToTarget(uri)
    if (target) return target
    return filePath ? { kind: 'file', value: normalizeFilePath(filePath) } : null
  }
  if (kind === 'file') {
    if (handle) {
      // Prefer the FutureAccessList handle: absolute paths supplied by file
      // activation may not be readable through the bridge's path resolution.
      const identity = uri && FILE_URI_RXP.test(uri) ? fileUriToPath(uri) : (filePath ? normalizeFilePath(filePath) : '')
      return { kind: 'file', value: handle, key: identity ? `file:${normalizeKeyPath(identity)}` : undefined }
    }
    if (filePath) return { kind: 'file', value: normalizeFilePath(filePath) }
    return launchUrlToTarget(uri)
  }
  if (filePath) return { kind: 'file', value: normalizeFilePath(filePath) }
  if (uri) return launchUrlToTarget(uri)
  return null
}

/**
 * Fallback for `app.info().launchArguments` (LaunchActivatedEventArgs.Arguments):
 * only protocol URIs, file URIs and absolute/virtual paths with a supported
 * extension are acted on, so arbitrary launch arguments are ignored.
 */
export const launchArgumentsToTarget = (arg: unknown): LaunchTarget | null => {
  if (typeof arg !== 'string') return null
  const value = arg.trim()
  if (!value) return null
  const direct = launchUrlToTarget(value)
  if (direct) return direct
  if (!LAUNCH_FILE_EXT_RXP.test(value)) return null
  if (/^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value) || /^(?:local|temp|pick|cache):/i.test(value)) {
    return { kind: 'file', value }
  }
  return null
}

export const getLaunchTargetKey = (target: LaunchTarget): string => {
  if (target.key) return target.key
  if (target.kind === 'file') return `file:${normalizeKeyPath(target.value)}`
  return `url:${target.value}`
}
