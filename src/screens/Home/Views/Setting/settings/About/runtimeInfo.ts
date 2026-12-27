/**
 * Runtime version/platform information for the About page.
 *
 * Android keeps using the generated `about.generated.json` metadata. The
 * web/UWP build must NOT show those Android values: the real package version
 * and OS come from the native shell via `app.info` on the bridge.
 */

export interface AppInfoLike {
  name?: string
  version?: string
  deviceFamily?: string
  isMobile?: boolean
  isDesktop?: boolean
  arch?: string
  osVersion?: string
  hostVersion?: string
  packageFamilyName?: string
  launchArguments?: string
}

const getGlobalObject = (): any => {
  if (typeof globalThis !== 'undefined') return globalThis as any
  return global as any
}

/** Low-level bridge handle installed by the native/web shim layer (legacy UWP notes are historical). */
export const getUwpBridge = (): any => {
  try {
    return getGlobalObject().__ZYGOTE_BRIDGE__ ?? null
  } catch {
    return null
  }
}

const trimString = (value: unknown): string => typeof value === 'string' ? value.trim() : ''

/**
 * Format the UWP runtime platform from `app.info`, e.g.
 * `Windows Desktop · 10.0.19045.0 · X64` / `Windows Mobile · 10.0.15063.0 · ARM`.
 */
export const formatUwpPlatform = (info: AppInfoLike | null | undefined): string => {
  if (!info || typeof info !== 'object') return 'Windows (UWP)'
  const family = trimString(info.deviceFamily)
  let osName = 'Windows'
  if (/mobile/i.test(family) || (info.isMobile === true && !/desktop/i.test(family))) osName = 'Windows Mobile'
  else if (/desktop/i.test(family) || info.isDesktop === true) osName = 'Windows Desktop'
  else if (/xbox/i.test(family)) osName = 'Xbox'
  else if (/team/i.test(family)) osName = 'Windows Team'
  else if (/iot/i.test(family)) osName = 'Windows IoT'
  else if (family) osName = family.replace(/^Windows\./, 'Windows ')

  const parts = [osName]
  const osVersion = trimString(info.osVersion)
  if (osVersion) parts.push(osVersion)
  const arch = trimString(info.arch)
  if (arch) parts.push(arch)
  return parts.join(' · ')
}

/** Package version from `app.info`, e.g. `1.0.0.7`. */
export const formatUwpVersion = (info: AppInfoLike | null | undefined): string => {
  if (!info || typeof info !== 'object') return ''
  return trimString(info.version) || trimString(info.hostVersion)
}

/**
 * Ask the native shell for `app.info`.
 * Resolves `null` when no bridge is present (plain browser dev preview);
 * rejects when a bridge exists but the call fails, so the caller can show an
 * explicit "unavailable" state instead of Android/Web fallback values.
 */
export const loadAppInfo = async(bridge: any = getUwpBridge()): Promise<AppInfoLike | null> => {
  if (!bridge) return null
  // In a plain browser `__ZYGOTE_BRIDGE__` exists (the shims install the
  // facade) but no native transport is attached (`available === false`).
  // Treat that as "no native host" so the About page shows the Web preview
  // fallback instead of an error. Real UWP hosts report `available === true`.
  if (bridge.available === false) return null
  if (typeof bridge.request === 'function') {
    const info = await bridge.request('app.info', undefined, { timeoutMs: 8000 })
    if (info && typeof info === 'object') return info as AppInfoLike
    throw new Error('app.info returned no data')
  }
  if (bridge.app && typeof bridge.app.info === 'function') {
    const info = await bridge.app.info()
    if (info && typeof info === 'object') return info as AppInfoLike
    throw new Error('app.info returned no data')
  }
  throw new Error('app.info is not available on this bridge')
}
