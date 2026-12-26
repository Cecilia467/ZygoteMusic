// Web/UWP implementation of NativeModules.CacheModule.
// The Android module reports/clears the app cache directory. On Windows the
// bridge does not expose a cache-size query, so we report a best-effort
// browser cache estimate (when available) and clear CacheStorage entries.
export function installCacheModule(NativeModules: Record<string, any>): void {
  NativeModules.CacheModule = {
    addListener() {},
    removeListeners() {},
    async getAppCacheSize(): Promise<number> {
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
      try {
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys()
          await Promise.all(keys.map(key => caches.delete(key)))
        }
      } catch {}
    },
  }
}
