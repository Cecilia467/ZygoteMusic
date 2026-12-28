import AsyncStorage from '@react-native-async-storage/async-storage'
import { log } from '@/utils/log'

const partKeyPrefix = '@___PART___'
const partKeyArrPrefix = '@___PART_A___'
const partKeyPrefixRxp = /^@___PART___/
const partKeyArrPrefixRxp = /^@___PART_A___/
const keySplit = ','
const limit = 500000

// Serialize writes that touch the same storage key. Without this, two
// overlapping split-value writes could let the slower writer's stale-part
// cleanup delete the parts that the newer writer just wrote.
const keyWriteChains = new Map<string, Promise<void>>()
const withKeyLocks = async<T>(keys: readonly string[], task: () => Promise<T>): Promise<T> => {
  const uniqueKeys = [...new Set(keys)]
  if (!uniqueKeys.length) return await task()
  const previous = Promise.all(uniqueKeys.map(async key => (keyWriteChains.get(key) ?? Promise.resolve())))
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const next = previous.then(async() => { await gate })
  for (const key of uniqueKeys) keyWriteChains.set(key, next)
  await previous
  try {
    return await task()
  } finally {
    release()
    for (const key of uniqueKeys) {
      if (keyWriteChains.get(key) === next) keyWriteChains.delete(key)
    }
  }
}

const getStorageEntries = async(keys: readonly string[]): Promise<Array<[string, string | null]>> => {
  const values = await AsyncStorage.getMany([...keys])
  return keys.map(key => [key, values[key] ?? null])
}

const buildData = (key: string, value: any, datas: Array<[string, string]>) => {
  const valueStr = JSON.stringify(value)
  if (valueStr.length <= limit) {
    datas.push([key, valueStr])
    return
  }

  const partKeys: string[] = []
  for (let i = 0; i * limit < valueStr.length; i++) {
    let partKey = `${partKeyArrPrefix}${key}${i}`
    partKeys.push(partKey)
    datas.push([partKey, valueStr.substring(i * limit, (i + 1) * limit)])
  }
  datas.push([key, partKeyArrPrefix + JSON.stringify(partKeys)])
}

// 1.4.0 之前的数据分片存储方式，存在key的内容与分隔符冲突的问题
// 1.4.0 开始改用数组存储，不再使用分隔符的方式
const handleGetDataOld = async<T>(partKeys: string): Promise<T> => {
  const keys = partKeys.replace(partKeyPrefixRxp, '').split(keySplit)

  return getStorageEntries(keys).then(datas => {
    return JSON.parse(datas.map(data => data[1]).join(''))
  })
}

const handleGetData = async<T>(partKeys: string): Promise<T> => {
  if (partKeys.startsWith(partKeyPrefix)) return handleGetDataOld<T>(partKeys)

  const keys = JSON.parse(partKeys.replace(partKeyArrPrefixRxp, '')) as string[]
  return getStorageEntries(keys).then(datas => {
    return JSON.parse(datas.map(data => data[1]).join(''))
  })
}

const getPartKeysFromValue = (value: string | null): string[] => {
  if (!value) return []
  if (partKeyPrefixRxp.test(value)) return value.replace(partKeyPrefixRxp, '').split(keySplit)
  if (partKeyArrPrefixRxp.test(value)) {
    try {
      const keys = JSON.parse(value.replace(partKeyArrPrefixRxp, '')) as unknown
      return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : []
    } catch {
      return []
    }
  }
  return []
}

// Read the part keys referenced by the current values without touching them.
// New values are written first; old parts are removed only after setMany
// succeeds, so a failed write can no longer lose the previous value.
const getOldPartKeys = async(keys: readonly string[]): Promise<string[]> => {
  try {
    const entries = await getStorageEntries(keys)
    const partKeys: string[] = []
    for (const [, value] of entries) partKeys.push(...getPartKeysFromValue(value))
    return partKeys
  } catch (e: any) {
    log.error('storage error[getOldPartKeys]:', e.message)
    return []
  }
}

const removeStaleParts = async(oldPartKeys: string[], datas: Array<[string, string]>) => {
  if (!oldPartKeys.length) return
  const newKeys = new Set(datas.map(([key]) => key))
  const staleKeys = oldPartKeys.filter(key => !newKeys.has(key))
  if (!staleKeys.length) return
  try {
    await AsyncStorage.removeMany(staleKeys)
  } catch (e: any) {
    log.error('storage error[removeStaleParts]:', e.message)
  }
}

export const saveData = async(key: string, value: any) => {
  const datas: Array<[string, string]> = []
  buildData(key, value, datas)

  return withKeyLocks([key], async() => {
    try {
      const oldPartKeys = await getOldPartKeys([key])
      await AsyncStorage.setMany(Object.fromEntries(datas))
      await removeStaleParts(oldPartKeys, datas)
    } catch (e: any) {
      log.error('storage error[saveData]:', key, e.message)
      throw e
    }
  })
}

export const getData = async<T = unknown>(key: string): Promise<T | null> => {
  let value: string | null
  try {
    value = await AsyncStorage.getItem(key)
  } catch (e: any) {
    log.error('storage error[getData]:', key, e.message)
    throw e
  }
  if (value && (partKeyPrefixRxp.test(value) || partKeyArrPrefixRxp.test(value))) {
    return handleGetData<T>(value)
  } else if (value == null) return value
  return JSON.parse(value)
}

export const removeData = async(key: string) => {
  return withKeyLocks([key], async() => {
    let value: string | null
    try {
      value = await AsyncStorage.getItem(key)
    } catch (e: any) {
      log.error('storage error[removeData]:', key, e.message)
      throw e
    }
    if (value) {
      if (partKeyPrefixRxp.test(value)) {
        let partKeys = value.replace(partKeyPrefixRxp, '').split(keySplit)
        partKeys.push(key)
        try {
          await AsyncStorage.removeMany(partKeys)
        } catch (e: any) {
          log.error('storage error[removeData]:', key, e.message)
          throw e
        }
        return
      } else if (partKeyArrPrefixRxp.test(value)) {
        let partKeys = JSON.parse(value.replace(partKeyArrPrefixRxp, '')) as string[]
        partKeys.push(key)
        try {
          await AsyncStorage.removeMany(partKeys)
        } catch (e: any) {
          log.error('storage error[removeData]:', key, e.message)
          throw e
        }
        return
      }
    }

    try {
      await AsyncStorage.removeItem(key)
    } catch (e: any) {
      log.error('storage error[removeData]:', key, e.message)
      throw e
    }
  })
}

export const getAllKeys = async() => {
  let keys
  try {
    keys = await AsyncStorage.getAllKeys()
  } catch (e: any) {
    log.error('storage error[getAllKeys]:', e.message)
    throw e
  }

  return keys
}


export const getDataMultiple = async<T extends readonly string[]>(keys: T) => {
  type RawData = { [K in keyof T]: [T[K], string | null] }
  let datas: RawData
  try {
    datas = await getStorageEntries(keys) as RawData
  } catch (e: any) {
    log.error('storage error[getDataMultiple]:', e.message)
    throw e
  }
  const promises: Array<Promise<unknown>> = []
  for (const [, value] of datas) {
    if (value && (partKeyPrefixRxp.test(value) || partKeyArrPrefixRxp.test(value))) {
      promises.push(handleGetData(value))
    } else {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      promises.push(Promise.resolve(value ? JSON.parse(value) : value))
    }
  }
  return Promise.all(promises).then(values => {
    return datas.map(([key], index) => ([key, values[index]])) as { [K in keyof T]: [T[K], unknown] }
  })
}

export const saveDataMultiple = async(datas: Array<[string, any]>) => {
  const allData: Array<[string, string]> = []
  for (const [key, value] of datas) {
    buildData(key, value, allData)
  }
  return withKeyLocks(datas.map(k => k[0]), async() => {
    try {
      const oldPartKeys = await getOldPartKeys(datas.map(k => k[0]))
      await AsyncStorage.setMany(Object.fromEntries(allData))
      await removeStaleParts(oldPartKeys, allData)
    } catch (e: any) {
      log.error('storage error[saveDataMultiple]:', e.message)
      throw e
    }
  })
}


export const removeDataMultiple = async(keys: string[]) => {
  if (!keys.length) return
  return withKeyLocks(keys, async() => {
    const datas = await getStorageEntries(keys)
    let allKeys: string[] = []
    for (const [key, value] of datas) {
      allKeys.push(key)
      if (value) {
        if (partKeyPrefixRxp.test(value)) {
          allKeys.push(...value.replace(partKeyPrefixRxp, '').split(keySplit))
        } else if (partKeyArrPrefixRxp.test(value)) {
          allKeys.push(...JSON.parse(value.replace(partKeyArrPrefixRxp, '')) as string[])
        }
      }
    }
    try {
      await AsyncStorage.removeMany(allKeys)
    } catch (e: any) {
      log.error('storage error[removeDataMultiple]:', e.message)
      throw e
    }
  })
}

export const clearAll = async() => {
  try {
    await AsyncStorage.clear()
  } catch (e: any) {
    log.error('storage error[clearAll]:', e.message)
    throw e
  }
}
