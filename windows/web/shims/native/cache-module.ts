// Web/UWP implementation of NativeModules.CacheModule.
// The Android module reports/clears the app cache directory. On UWP we measure
// and clear the app's temporary/cache folders through the files bridge (artwork
// caches, temp downloads, temp files) so the Resource Cache screen is real.
// `error.log` and an in-progress `download/` directory are left alone.
import { bridge } from '@web/bridge'

const SKIP_TEMP_NAMES = new Set(['error.log', 'download'])

async function folderSize(path: string, depth: number, skipTop: boolean): Promise<number> {
  try {
    const res = await bridge.files.list({ path })
    let total = 0
    for (const entry of res?.entries ?? []) {
      if (depth === 0 && skipTop && SKIP_TEMP_NAMES.has(entry.name)) continue
      if (entry.isFolder) total += await folderSize(entry.path, depth + 1, false)
      else total += Number(entry.size) || 0
    }
    return total
  } catch {
    return 0
  }
}

async function clearFolder(path: string, depth: number, skipTop: boolean): Promise<void> {
  try {
    const res = await bridge.files.list({ path })
    for (const entry of res?.entries ?? []) {
      if (depth === 0 && skipTop && SKIP_TEMP_NAMES.has(entry.name)) continue
      if (entry.isFolder) {
        await clearFolder(entry.path, depth + 1, false)
        try { await bridge.files.delete({ path: entry.path }) } catch {}
      } else {
        try { await bridge.files.delete({ path: entry.path }) } catch {}
      }
    }
  } catch {}
}

export function installCacheModule(NativeModules: Record<string, any>): void {
  NativeModules.CacheModule = {
    addListener() {},
    removeListeners() {},
    async getAppCacheSize(): Promise<number> {
      if (bridge.available) {
        return await folderSize('temp:/', 0, true) + await folderSize('cache:/', 0, false)
      }
      try {
        const storage = (navigator as any).storage
        if (storage?.estimate) {
          const estimate = await storage.estimate()
          if (typeof estimate?.usage === 'number') return Math.trunc(estimate.usage)
        }
      } catch {}
      return 0
    },
    async clearAppCache(): Promise<void> {
      if (bridge.available) {
        await clearFolder('temp:/', 0, true)
        await clearFolder('cache:/', 0, false)
        return
      }
      try {
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys()
          await Promise.all(keys.map(key => caches.delete(key)))
        }
      } catch {}
    },
  }
}
