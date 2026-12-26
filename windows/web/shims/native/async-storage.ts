// Web/UWP implementation of @react-native-async-storage/async-storage (v3).
//
// In the UWP app every key/value pair is persisted by the native host through
// ApplicationData (bridge `storage.*`), so playlists, settings and imported
// sources survive restarts. In a plain browser (development / smoke tests) we
// fall back to localStorage and finally to an in-memory map if storage is
// unavailable or full.
import { bridge } from '@web/bridge'

const memory = new Map<string, string>()

const storageAvailable = (() => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false
    const probe = '__zygote_storage_probe__'
    window.localStorage.setItem(probe, '1')
    window.localStorage.removeItem(probe)
    return true
  } catch {
    return false
  }
})()

const local = {
  get(key: string): string | null {
    if (storageAvailable) {
      try {
        const value = window.localStorage.getItem(key)
        if (value != null) return value
      } catch {}
    }
    return memory.has(key) ? memory.get(key)! : null
  },
  set(key: string, value: string) {
    const str = String(value)
    if (storageAvailable) {
      try {
        window.localStorage.setItem(key, str)
        memory.delete(key)
        return
      } catch {}
    }
    memory.set(key, str)
  },
  remove(key: string) {
    if (storageAvailable) {
      try { window.localStorage.removeItem(key) } catch {}
    }
    memory.delete(key)
  },
  keys(): string[] {
    const out = new Set<string>(memory.keys())
    if (storageAvailable) {
      try {
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i)
          if (key != null) out.add(key)
        }
      } catch {}
    }
    return Array.from(out)
  },
  clear() {
    memory.clear()
    if (storageAvailable) {
      try { window.localStorage.clear() } catch {}
    }
  },
}

const hasBridge = () => bridge.available

const AsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    if (hasBridge()) return bridge.storage.get(key)
    return local.get(key)
  },
  async setItem(key: string, value: string): Promise<void> {
    if (hasBridge()) {
      await bridge.storage.set(key, String(value))
      return
    }
    local.set(key, value)
  },
  async removeItem(key: string): Promise<void> {
    if (hasBridge()) {
      await bridge.storage.remove(key)
      return
    }
    local.remove(key)
  },
  /** v3 batch API: returns a map of key -> value (null when missing). */
  async getMany(keys: readonly string[]): Promise<Record<string, string | null>> {
    const list = Array.from(keys)
    if (hasBridge()) {
      const values = await Promise.all(list.map(key => bridge.storage.get(key).catch(() => null)))
      const out: Record<string, string | null> = {}
      list.forEach((key, index) => { out[key] = values[index] ?? null })
      return out
    }
    const out: Record<string, string | null> = {}
    for (const key of list) out[key] = local.get(key)
    return out
  },
  async setMany(entries: Record<string, string>): Promise<void> {
    const keys = Object.keys(entries)
    if (hasBridge()) {
      await Promise.all(keys.map(key => bridge.storage.set(key, String(entries[key]))))
      return
    }
    for (const key of keys) local.set(key, entries[key])
  },
  async removeMany(keys: readonly string[]): Promise<void> {
    const list = Array.from(keys)
    if (hasBridge()) {
      await Promise.all(list.map(key => bridge.storage.remove(key).catch(() => false)))
      return
    }
    for (const key of list) local.remove(key)
  },
  async getAllKeys(): Promise<string[]> {
    if (hasBridge()) return bridge.storage.keys()
    return local.keys()
  },
  async clear(): Promise<void> {
    if (hasBridge()) {
      await bridge.storage.clear()
      return
    }
    local.clear()
  },
  async multiGet(keys: readonly string[]): Promise<Array<[string, string | null]>> {
    const values = await this.getMany(keys)
    return keys.map(key => [key, values[key] ?? null])
  },
  async multiSet(pairs: ReadonlyArray<[string, string]>): Promise<void> {
    const entries: Record<string, string> = {}
    for (const [key, value] of pairs) entries[key] = value
    await this.setMany(entries)
  },
  async multiRemove(keys: readonly string[]): Promise<void> {
    await this.removeMany(keys)
  },
  async mergeItem(key: string, value: string): Promise<void> {
    const prev = await this.getItem(key)
    if (prev == null) {
      await this.setItem(key, value)
      return
    }
    try {
      const a = JSON.parse(prev)
      const b = JSON.parse(value)
      await this.setItem(key, JSON.stringify({ ...a, ...b }))
    } catch {
      await this.setItem(key, value)
    }
  },
  useAsyncStorage(key: string) {
    return {
      getItem: () => AsyncStorage.getItem(key),
      setItem: (value: string) => AsyncStorage.setItem(key, value),
      removeItem: () => AsyncStorage.removeItem(key),
      mergeItem: (value: string) => AsyncStorage.mergeItem(key, value),
    }
  },
}

export { AsyncStorage }
export default AsyncStorage
