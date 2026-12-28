import { NativeModules } from 'react-native'

const CacheModule = NativeModules.CacheModule as {
  getAppCacheSize?: () => Promise<number | string | null>
  clearAppCache?: () => Promise<void>
} | undefined

export const getAppCacheSize = async(): Promise<number> => {
  if (typeof CacheModule?.getAppCacheSize !== 'function') return 0
  const size = await CacheModule.getAppCacheSize()
  const value = Number(size)
  return Number.isFinite(value) ? Math.trunc(value) : 0
}
export const clearAppCache = async(): Promise<void> => {
  if (typeof CacheModule?.clearAppCache !== 'function') return
  return CacheModule.clearAppCache()
}
