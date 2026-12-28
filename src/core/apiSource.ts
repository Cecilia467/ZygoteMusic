// import { setUserApi as setUserApiAction } from '@renderer/utils/ipc'
import musicSdk from '@/utils/musicSdk'
// import apiSourceInfo from '@renderer/utils/musicSdk/api-source-info'
import { updateSetting } from './common'
import settingState from '@/store/setting/state'
import { destroyUserApi, setUserApi } from './userApi'
import apiSourceInfo from '@/utils/musicSdk/api-source-info'

// 自定义音源初始化超时：既不 resolve 也不 reject 的脚本不能把播放/搜索永久卡住。
// 取 12 秒：QuickJS 运行时启动（~2s）+ 脚本 HTTP-first 探测 + 每次受控 TLS 回退（~2s）
// 的合法初始化可能超过 6 秒，6 秒会误杀正在正常初始化的用户源（真实 UWP「野花」源实测）。
const USER_API_INIT_TIMEOUT = 15000

type SupportQualityMap = Record<string, LX.QualityList | undefined>

const getSupportQuality = (): SupportQualityMap => (musicSdk as unknown as { supportQuality?: SupportQualityMap }).supportQuality ?? {}

const isBuiltinApiId = (apiId: string): boolean => {
  if (!apiId || /^user_api/.test(apiId)) return false
  return Object.prototype.hasOwnProperty.call(getSupportQuality(), apiId)
}

/**
 * 回退用的内置音源：优先取 apiSourceInfo 里第一个可用的内置条目，其次 supportQuality 的第一个内置 key。
 * 不依赖 apiSourceInfo 一定非空（旧版预置源被清理后 common.apiSource 可能指向已删除的 id）。
 */
const getFallbackApiId = (): string => {
  const fromInfo = apiSourceInfo.find(api => !api.disabled && isBuiltinApiId(api.id))?.id
  if (fromInfo) return fromInfo
  return Object.keys(getSupportQuality()).find(id => isBuiltinApiId(id)) ?? 'kw'
}

// 最近一次 setApiSource 的序号：旧音源遗留的超时/失败回调只有在仍是最新请求时才允许生效，
// 避免“快速切换自定义源时，旧源遗留的超时定时器把新选中的源误判为初始化失败并切回内置源”（F-09）。
let sourceRequestSeq = 0
let initTimeout: ReturnType<typeof setTimeout> | null = null

const clearInitTimeout = () => {
  if (initTimeout != null) {
    clearTimeout(initTimeout)
    initTimeout = null
  }
}

export const setApiSource = (requestedApiId: string) => {
  // init/userApi 通过该回调在初始化失败时回退，避免在 init 模块里静态 import
  // apiSource 造成循环依赖/旧测试 mock 缺项。
  const lxWithFallback = global.lx as unknown as { fallbackToBuiltinApiSource?: () => void }
  lxWithFallback.fallbackToBuiltinApiSource = fallbackToBuiltinApiSource
  const seq = ++sourceRequestSeq
  clearInitTimeout()
  let apiId = requestedApiId

  if (global.lx.apiInitPromise[1]) {
    global.lx.apiInitPromise[0] = new Promise(resolve => {
      global.lx.apiInitPromise[1] = false
      global.lx.apiInitPromise[2] = (result: boolean) => {
        if (global.lx.apiInitPromise[1]) return
        global.lx.apiInitPromise[1] = true
        clearInitTimeout()
        resolve(result)
      }
    })
  }
  if (/^user_api/.test(apiId)) {
    // A custom source that neither initializes nor errors (e.g. a script stuck in
    // its own startup promise on EdgeHTML) must not freeze music playback forever.
    // Give it 15 s (QuickJS boot + npm registry HTTP probe + bounded TLS fallback),
    // then fall back to the first available built-in source.
    initTimeout = setTimeout(() => {
      // 切到别的音源后，旧音源遗留的定时器不得再影响新音源（F-09）
      if (seq !== sourceRequestSeq) return
      if (global.lx.apiInitPromise[1]) return
      console.warn('user api source init timeout: ' + apiId)
      global.lx.apiInitPromise[2](false)
      // 始终切到可用内置源：即使设置已指向它，也要重建并成功结算初始化 Promise，避免停留在 false
      setApiSource(getFallbackApiId())
    }, USER_API_INIT_TIMEOUT)
    setUserApi(apiId).then(() => {
      if (seq !== sourceRequestSeq) return
      if (global.lx.apiInitPromise[1]) clearInitTimeout()
    }).catch(err => {
      // 旧请求（已切到别的音源）的失败不得影响当前音源
      if (seq !== sourceRequestSeq) return
      clearInitTimeout()
      console.log(err)
      if (!global.lx.apiInitPromise[1]) global.lx.apiInitPromise[2](false)
      // 旧版预置源被清理后 common.apiSource 可能仍指向已删除的 id（setUserApi 抛
      // 'api not found'）：回退到可用的内置音源，不能依赖 apiSourceInfo 非空（F-11）。
      setApiSource(getFallbackApiId())
    })
  } else {
    // 空值（默认设置/恢复默认）或指向已删除的旧版预置源时，回退到可用的内置音源。
    if (!isBuiltinApiId(apiId)) apiId = getFallbackApiId()
    global.lx.qualityList = { ...(getSupportQuality()[apiId] ?? {}) }
    destroyUserApi()
    if (!global.lx.apiInitPromise[1]) global.lx.apiInitPromise[2](true)
    // apiSource.value = apiId
    // void setUserApiAction(apiId)
  }

  if (apiId != settingState.setting['common.apiSource']) {
    updateSetting({ 'common.apiSource': apiId })
    requestAnimationFrame(() => {
      global.state_event.apiSourceUpdated(apiId)
    })
  }
}

/**
 * 当前用户源初始化失败（或没有声明可播放的 source）时回退到可用内置源。
 * 与超时/`setUserApi` reject 路径保持一致，避免停留在 `apiInitPromise=false`
 * 的坏源上，导致所有播放请求直接以 `source init failed` 失败。
 */
export const fallbackToBuiltinApiSource = () => {
  setApiSource(getFallbackApiId())
}
