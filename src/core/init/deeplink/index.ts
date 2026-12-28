import { Linking, Platform } from 'react-native'
import { errorDialog } from './utils'
import { handleMusicAction } from './musicAction'
import { handlePlayerAction, type PlayerAction } from './playerAction'
import { handleSonglistAction } from './songlistAction'
import { extname, stat } from '@/utils/fs'
import { handleFileMusicAction, handleFileJSAction, handleFileLXMCAction } from './fileAction'
import { getLaunchTargetKey, launchArgumentsToTarget, launchItemToTarget, launchUrlToTarget, type LaunchTarget } from './launch'


const getErrorMessage = (err: any): string => String(err?.message ?? err ?? 'Unknown error')
const getGlobalObject = (): any => {
  if (typeof globalThis !== 'undefined') return globalThis as any
  return global as any
}

/** Parse a `k=v&k2=v2` query string, keeping `=` inside values. */
export const parseLinkQuery = (search: string): Record<string, string> => {
  const params: Record<string, string> = {}
  for (const param of search.split('&')) {
    if (!param) continue
    // Split only on the first `=`: values may legitimately contain `=`
    // (e.g. a `url=https://...?id=123` query parameter).
    const index = param.indexOf('=')
    if (index < 0) {
      params[param] = ''
      continue
    }
    params[param.slice(0, index)] = param.slice(index + 1)
  }
  return params
}

export const handleLinkAction = async(link: string) => {
  // console.log(link)
  // 只按第一个 `?` 切分：query 的值本身可能包含 `?`（例如 url=https://...?id=1），
  // 用 split('?') 会把第二个 `?` 之后的内容全部丢掉。
  const queryIndex = link.indexOf('?')
  const url = queryIndex < 0 ? link : link.slice(0, queryIndex)
  const search = queryIndex < 0 ? '' : link.slice(queryIndex + 1)
  const [type, action, ...paths] = url.replace(/^(?:lxmusic|xyplayer):\/\//i, '').split('/')
  const params: {
    paths: string[]
    data?: string
    [key: string]: any
  } = {
    paths: [],
  }
  if (search) {
    Object.assign(params, parseLinkQuery(search))
    if (params.data) params.data = JSON.parse(decodeURIComponent(params.data))
  }
  params.paths = paths.map(p => decodeURIComponent(p))
  console.log(params)
  switch (type) {
    case 'music':
      await handleMusicAction(action, params)
      break
    case 'songlist':
      await handleSonglistAction(action, params)
      break
    case 'player':
      await handlePlayerAction(action as PlayerAction)
      break
    // default: throw new Error('Unknown type: ' + type)
  }
}

export const handleFileAction = async(link: string) => {
  const file = await stat(link)
  // console.log(file)
  // Some content providers (or a deleted document) can report a null display name.
  const fileName = file.name ?? ''
  const normalizedFile = { ...file, name: fileName }
  // Extensions from the OS may be upper-case (e.g. `.MP3`); normalise before matching.
  switch (extname(fileName).toLowerCase()) {
    case 'json':
    case 'lxmc':
      await handleFileLXMCAction(normalizedFile)
      break
    case 'js':
      await handleFileJSAction(normalizedFile)
      break
    case 'ogg':
    case 'flac':
    case 'wav':
    case 'mp3':
    case 'm4a':
    case 'aac':
    case 'ape':
    case 'wma':
    case 'opus':
      await handleFileMusicAction(normalizedFile)
      break
    default:
      if (!file.mimeType?.startsWith('audio/')) throw new Error('Unknown file type')
      await handleFileMusicAction(normalizedFile)
      break
  }
}

// const handleHttpAction = async(link: string) => {
// }


const runLinkAction = async(link: string) => {
  const lowerLink = link.toLowerCase()
  if (lowerLink.startsWith('lxmusic://') || lowerLink.startsWith('xyplayer://')) {
    try {
      await handleLinkAction(link)
    } catch (err: any) {
      errorDialog(err.message)
      // focusWindow()
    }
  } else if (lowerLink.startsWith('file://') || lowerLink.startsWith('content://')) {
    try {
      await handleFileAction(link)
    } catch (err: any) {
      errorDialog(err.message)
      // focusWindow()
    }
  }
  //  else if (/^https?:\/\//.test(link)) {
  //   try {
  //     await handleHttpAction(link)
  //   } catch (err: any) {
  //     errorDialog(err.message)
  //     // focusWindow()
  //   }
  // }
}

// ---------------------------------------------------------------------------
// UWP launch activations (lxmusic:// / xyplayer:// protocol + file associations)
//
// Native launch contract (legacy UWP shell notes are historical):
//   - `app.getLaunchInfo` RPC -> { launches: [{ kind:'protocol'|'file'|'toast'|'launch', uri, filePath, name, ext, argument }] }
//     Returns every launch received since app start; this is the primary cold-start source
//     because native events emitted before the page was ready are dropped.
//   - bridge event `app.launch` with one item for warm activations.
//   - `window.__ZYGOTE_UWP_LAUNCH__` Linking-like global: getInitialURL() + addEventListener('url').
//   - `app.info().launchArguments` as a last-resort fallback.
// ---------------------------------------------------------------------------

// The same launch can arrive through more than one channel (RPC snapshot + global
// getInitialURL, or event + global 'url'); collapse those within a short window.
const LAUNCH_DEDUPE_MS = 1500
const recentLaunchTargets = new Map<string, number>()
const isDuplicateLaunch = (target: LaunchTarget): boolean => {
  const key = getLaunchTargetKey(target)
  const now = Date.now()
  const last = recentLaunchTargets.get(key)
  if (last != null && now - last < LAUNCH_DEDUPE_MS) return true
  recentLaunchTargets.set(key, now)
  if (recentLaunchTargets.size > 32) {
    for (const [entryKey, time] of recentLaunchTargets) {
      if (now - time > 60_000) recentLaunchTargets.delete(entryKey)
    }
  }
  return false
}

const runLaunchTarget = async(target: LaunchTarget) => {
  try {
    if (target.kind === 'url') await handleLinkAction(target.value)
    else await handleFileAction(target.value)
  } catch (err: any) {
    errorDialog(getErrorMessage(err))
  }
}

// File activations are processed one at a time: an import may be waiting on a
// confirmation dialog (or writing its backup), and a second activation must
// wait for that flow to finish instead of racing it or being auto-cancelled by
// the single alert host. Protocol actions stay immediate.
let fileTargetQueue: Promise<void> = Promise.resolve()

const handleLaunchTarget = (target: LaunchTarget | null) => {
  if (!target) return
  if (isDuplicateLaunch(target)) return
  console.log('deeplink', target.kind, target.value)
  if (target.kind === 'file') {
    fileTargetQueue = fileTargetQueue.then(async() => {
      await runLaunchTarget(target)
    })
    return
  }
  void runLaunchTarget(target)
}

const handleLaunchItem = (item: unknown) => {
  handleLaunchTarget(launchItemToTarget(item))
}

const handleLaunchUrl = (raw: unknown) => {
  const url = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? (raw as any).url : ''
  handleLaunchTarget(launchUrlToTarget(url))
}

const getBridge = (): any => {
  try {
    return getGlobalObject().__ZYGOTE_BRIDGE__ ?? null
  } catch {
    return null
  }
}

const getBridgeLaunchInfo = async(): Promise<unknown[] | null> => {
  const bridge = getBridge()
  // Plain browser: the shim installs the facade but has no native transport.
  if (!bridge || bridge.available === false) return null
  try {
    if (typeof bridge.request === 'function') {
      const result = await bridge.request('app.getLaunchInfo', undefined, { timeoutMs: 8000 })
      const launches: unknown = result?.launches
      if (Array.isArray(launches)) return launches
      return []
    }
    if (bridge.app && typeof bridge.app.getLaunchInfo === 'function') {
      const result = await bridge.app.getLaunchInfo()
      const launches: unknown = result?.launches
      if (Array.isArray(launches)) return launches
      return []
    }
  } catch (err: any) {
    // Older shell without the RPC: fall through to __ZYGOTE_UWP_LAUNCH__ / launchArguments.
    console.warn('[deeplink] app.getLaunchInfo unavailable:', getErrorMessage(err))
  }
  return null
}

const getBridgeAppInfo = async(): Promise<any | null> => {
  const bridge = getBridge()
  if (!bridge || bridge.available === false) return null
  try {
    if (typeof bridge.request === 'function') return await bridge.request('app.info', undefined, { timeoutMs: 5000 })
    if (bridge.app && typeof bridge.app.info === 'function') return await bridge.app.info()
  } catch (err: any) {
    console.warn('[deeplink] app.info unavailable:', getErrorMessage(err))
  }
  return null
}

const initUwpLaunch = async() => {
  const g = getGlobalObject()
  const launchGlobal = g.__ZYGOTE_UWP_LAUNCH__
  const bridge = getBridge()
  const hasBridgeEvents = !!(bridge && bridge.available !== false && typeof bridge.on === 'function')
  // Live launches: prefer the native `app.launch` event because it carries the
  // full item (including the `pick:<hex>` FutureAccessList handle). The
  // Linking-like global is only a fallback when bridge events are unavailable;
  // otherwise its `{url}` events would race the bridge event and lose the handle.
  if (!hasBridgeEvents && launchGlobal && typeof launchGlobal.addEventListener === 'function') {
    try {
      launchGlobal.addEventListener('url', (event: any) => {
        handleLaunchUrl(event && typeof event === 'object' && 'url' in event ? event.url : event)
      })
    } catch (err: any) {
      console.warn('[deeplink] __ZYGOTE_UWP_LAUNCH__.addEventListener failed:', getErrorMessage(err))
    }
  }

  if (hasBridgeEvents) {
    try {
      bridge.on('app.launch', (payload: any) => {
        if (payload && typeof payload === 'object' && Array.isArray(payload.launches)) {
          for (const item of payload.launches) handleLaunchItem(item)
          return
        }
        handleLaunchItem(payload)
      })
    } catch (err: any) {
      console.warn('[deeplink] bridge.on("app.launch") failed:', getErrorMessage(err))
    }
  }

  // Cold start: ask native for all launches since app start (primary source).
  let launchInfo: unknown[] | null = null
  try {
    launchInfo = await getBridgeLaunchInfo()
  } catch {
    launchInfo = null
  }
  if (launchInfo?.length) {
    for (const item of launchInfo) handleLaunchItem(item)
  }

  // Extra/fallback: Linking-like global installed by the native shim.
  if (launchGlobal && typeof launchGlobal.getInitialURL === 'function') {
    try {
      const initial = await launchGlobal.getInitialURL()
      if (initial != null) handleLaunchUrl(initial)
    } catch (err: any) {
      console.warn('[deeplink] __ZYGOTE_UWP_LAUNCH__.getInitialURL failed:', getErrorMessage(err))
    }
  }

  // Last resort for cold start on shells without the RPC/global.
  if (launchInfo == null) {
    const info = await getBridgeAppInfo()
    const target = launchArgumentsToTarget(info?.launchArguments)
    if (target) handleLaunchTarget(target)
  }
}

let linkingListenerAdded = false
const initDeeplinkOnce = async() => {
  if (!linkingListenerAdded) {
    Linking.addEventListener('url', ({ url }) => {
      if (Platform.OS === 'web') {
        // Web/UWP: a Linking-style url may be emitted by the native launch shim;
        // normalise file URIs and de-duplicate against bridge/global delivery.
        handleLaunchUrl(url)
        return
      }
      console.log('deeplink', url)
      void runLinkAction(url)
    })
    linkingListenerAdded = true
  }

  if (Platform.OS !== 'web') {
    // On web `Linking.getInitialURL()` is just window.location.href, never a launch target.
    try {
      const initialUrl = await Linking.getInitialURL()
      if (initialUrl != null) {
        console.log('deeplink', initialUrl)
        void runLinkAction(initialUrl)
      }
    } catch (err: any) {
      console.warn('[deeplink] getInitialURL failed:', getErrorMessage(err))
    }
  }

  if (Platform.OS === 'web' || getBridge() || getGlobalObject().__ZYGOTE_UWP_LAUNCH__) {
    try {
      await initUwpLaunch()
    } catch (err: any) {
      console.warn('[deeplink] initUwpLaunch failed:', getErrorMessage(err))
    }
  }
}

let initPromise: Promise<void> | null = null

export const initDeeplink = async(): Promise<void> => {
  // Idempotent: initDeeplink may be reached from both the home-push hook and
  // PactModal after accepting the agreement; listeners must only be wired once.
  // 失败（如 Linking.addEventListener 抛错）时清空缓存，允许下一次调用重试；
  // 已注册的 listener 由 linkingListenerAdded 保证不会重复添加。
  if (!initPromise) {
    initPromise = initDeeplinkOnce().catch((err: any) => {
      console.warn('[deeplink] init failed:', getErrorMessage(err))
      initPromise = null
    })
  }
  await initPromise
}
