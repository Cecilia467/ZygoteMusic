import defaultSetting from '@/config/defaultSetting'

/**
 * Pure helpers for the "All data" backup file.
 *
 * File format (a superset of the desktop `allData_v2` file):
 *
 *   {
 *     type: 'allData_v2',
 *     setting: LX.AppSetting,
 *     playList: [ { id, name, list: MusicInfo[], ... }, ... ],
 *     userApi: [ { id, name, ..., script }, ... ],
 *   }
 *
 * Desktop LX Music reads `setting` + `playList` and ignores `userApi`, so a
 * file exported here can be imported by the desktop app. A desktop export
 * (which has no `userApi`) is accepted as well: local custom sources are kept.
 *
 * Legacy `allData` files (desktop <= 0.6.2) are accepted for lists + settings;
 * they never contain custom sources.
 */

export const ALL_DATA_TYPE = 'allData_v2' as const
export const LEGACY_ALL_DATA_TYPE = 'allData' as const
export const ALL_DATA_FILE_NAME = 'lx_all_data.lxmc'
export const ALL_DATA_KNOWN_LANGS = ['zh_cn', 'zh_tw', 'en_us'] as const
/** Built-in source ids accepted in `common.apiSource` (see src/utils/musicSdk). */
export const ALL_DATA_BUILTIN_API_SOURCES = ['kw', 'kg', 'tx', 'wy', 'mg', 'bili'] as const
/** Setting keys that must never be overwritten by an imported backup. */
export const ALL_DATA_PRESERVED_SETTING_KEYS = ['common.isAgreePact'] as const

const USER_API_HEADER_RXP = /^\/\*[\S|\s]+?\*\//

export type AllDataUserApi = LX.UserApi.UserApiInfo & { script: string }

export interface AllDataBackup {
  type: typeof ALL_DATA_TYPE
  setting: Partial<LX.AppSetting>
  playList: any[]
  userApi: AllDataUserApi[]
}

export interface ParsedAllDataBackup {
  type: typeof ALL_DATA_TYPE | typeof LEGACY_ALL_DATA_TYPE
  rawSetting: Record<string, any>
  playList: any[]
  /** Only present on legacy `allData` files. */
  defaultList: { list: any[] } | null
  userApi: AllDataUserApi[]
}

export const isPlainObject = (value: unknown): value is Record<string, any> => value != null && typeof value === 'object' && !Array.isArray(value)

const describeValue = (value: unknown): string => {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

const validateV2Music = (listId: string, music: unknown, index: number) => {
  const where = `playList "${listId}" item #${index}`
  if (!isPlainObject(music)) throw new Error(`${where} is not an object`)
  if (typeof music.id !== 'string' || !music.id) throw new Error(`${where} is missing a valid "id"`)
  if (typeof music.name !== 'string' || !music.name) throw new Error(`${where} is missing a valid "name"`)
  if (typeof music.source !== 'string' || !music.source) throw new Error(`${where} is missing a valid "source"`)
  if (music.source === 'local') {
    // Local songs have no quality map, but they still need a meta object and a
    // playable filePath. Accepting them without meta makes the imported list
    // crash while rendering (meta.albumName) or playing (meta.filePath).
    if (!isPlainObject(music.meta)) throw new Error(`${where} is missing a valid "meta"`)
    if (typeof music.meta.filePath !== 'string' || !music.meta.filePath.trim()) throw new Error(`${where} is missing a valid "meta.filePath"`)
    return
  }
  // fixNewMusicInfoQuality() dereferences meta._qualitys for online tracks; a
  // missing block would otherwise make the whole list get skipped silently.
  if (!isPlainObject(music.meta)) throw new Error(`${where} is missing a valid "meta"`)
  if (!isPlainObject(music.meta._qualitys)) throw new Error(`${where} is missing a valid "meta._qualitys"`)
  // Playback URL resolution uses meta.songId as the provider song id; a song
  // without it would import fine but never resolve a playable URL. Older
  // backups/fixtures may omit it, so fixNewMusicInfoQuality() derives it from
  // the id instead of rejecting the whole backup here.
  if (music.meta.qualitys != null && !Array.isArray(music.meta.qualitys)) throw new Error(`${where} has an invalid "meta.qualitys"`)
}

export const validatePlayList = (playList: unknown, format: 'v2' | 'old'): any[] => {
  if (!Array.isArray(playList)) throw new Error(`"playList" must be an array, got ${describeValue(playList)}`)
  for (let i = 0; i < playList.length; i++) {
    const list = playList[i]
    if (!isPlainObject(list)) throw new Error(`playList #${i} is not an object`)
    // A list id must be a non-empty string (legacy numeric ids are accepted
    // and normalized by the import code). Objects/booleans/arrays used to
    // pass this check and then produce `@list__[object Object]` storage keys.
    if ((typeof list.id !== 'string' && typeof list.id !== 'number') || String(list.id).trim() === '') throw new Error(`playList #${i} is missing a valid "id"`)
    if (typeof list.name !== 'string' || !list.name.trim()) throw new Error(`playList #${i} ("${String(list.id)}") is missing a valid "name"`)
    if (!Array.isArray(list.list)) throw new Error(`playList #${i} ("${String(list.id)}") is missing a valid "list" array`)
    if (format === 'v2') {
      for (let j = 0; j < list.list.length; j++) validateV2Music(String(list.id), list.list[j], j)
    } else {
      for (let j = 0; j < list.list.length; j++) {
        if (!isPlainObject(list.list[j])) throw new Error(`playList "${String(list.id)}" item #${j} is not an object`)
      }
    }
  }
  return playList
}

const validateUserApi = (item: unknown, index: number): AllDataUserApi => {
  if (!isPlainObject(item)) throw new Error(`userApi[${index}] is not an object`)
  if (typeof item.script !== 'string') throw new Error(`userApi[${index}].script is missing`)
  const script = item.script.replace(/^\uFEFF/, '').trimStart()
  if (!USER_API_HEADER_RXP.test(script)) throw new Error(`userApi[${index}] ("${String(item.name ?? item.id ?? index)}") is not a valid custom source script`)
  if (item.id != null && typeof item.id !== 'string') throw new Error(`userApi[${index}].id must be a string`)
  if (item.name != null && typeof item.name !== 'string') throw new Error(`userApi[${index}].name must be a string`)
  // Only copy the known fields; runtime-only properties (e.g. `sources`) must
  // never be restored from a backup.
  const info: AllDataUserApi = {
    id: typeof item.id === 'string' ? item.id : '',
    name: typeof item.name === 'string' ? item.name : '',
    description: typeof item.description === 'string' ? item.description : '',
    author: typeof item.author === 'string' ? item.author : '',
    homepage: typeof item.homepage === 'string' ? item.homepage : '',
    version: typeof item.version === 'string' ? item.version : '',
    allowShowUpdateAlert: typeof item.allowShowUpdateAlert === 'boolean' ? item.allowShowUpdateAlert : true,
    script,
  }
  return info
}

/**
 * Validate an "All data" backup file before anything is changed.
 * Throws an Error with a technical (English) message when the data is not a
 * complete, importable backup.
 */
export const parseAllDataBackup = (raw: unknown): ParsedAllDataBackup => {
  if (!isPlainObject(raw)) throw new Error(`backup data is not an object (got ${describeValue(raw)})`)
  const type = raw.type

  if (type === ALL_DATA_TYPE) {
    if (!isPlainObject(raw.setting)) throw new Error('"setting" is missing or invalid')
    const playList = validatePlayList(raw.playList, 'v2')
    let userApi: AllDataUserApi[] = []
    if (raw.userApi != null) {
      if (!Array.isArray(raw.userApi)) throw new Error(`"userApi" must be an array, got ${describeValue(raw.userApi)}`)
      userApi = raw.userApi.map((item: unknown, index: number) => validateUserApi(item, index))
      const ids = new Set<string>()
      for (const item of userApi) {
        if (!item.id) continue
        if (ids.has(item.id)) throw new Error(`duplicate userApi id: ${item.id}`)
        ids.add(item.id)
      }
    }
    return { type, rawSetting: raw.setting, playList, defaultList: null, userApi }
  }

  if (type === LEGACY_ALL_DATA_TYPE) {
    if (!isPlainObject(raw.setting)) throw new Error('"setting" is missing or invalid')
    let defaultList: { list: any[] } | null = null
    if (raw.defaultList != null) {
      if (!isPlainObject(raw.defaultList)) throw new Error('"defaultList" is invalid')
      if (!Array.isArray(raw.defaultList.list)) throw new Error('"defaultList.list" is missing or invalid')
      for (let i = 0; i < raw.defaultList.list.length; i++) {
        if (!isPlainObject(raw.defaultList.list[i])) throw new Error(`defaultList item #${i} is not an object`)
      }
      defaultList = raw.defaultList as { list: any[] }
    }
    const playList = raw.playList == null ? [] : validatePlayList(raw.playList, 'old')
    if (!defaultList && !playList.length) throw new Error('"playList" is missing or empty')
    return { type, rawSetting: raw.setting, playList, defaultList, userApi: [] }
  }

  throw new Error(`unsupported backup type: ${String(type)}`)
}

/**
 * Keep only known setting keys whose value has the expected primitive type.
 * Unknown keys (e.g. from a newer desktop version), wrong types and the
 * preserved keys (`common.isAgreePact`) are dropped. `version` is not restored
 * either; updateSetting() forces the current schema version.
 */
export const sanitizeAllDataSetting = (raw: unknown, options: {
  defaults?: Record<string, any>
  allowedLocales?: readonly string[]
} = {}): Partial<LX.AppSetting> => {
  const defaults: Record<string, any> = options.defaults ?? (defaultSetting as unknown as Record<string, any>)
  const allowedLocales = options.allowedLocales ?? ALL_DATA_KNOWN_LANGS
  const result: Record<string, any> = {}
  if (!isPlainObject(raw)) return result as Partial<LX.AppSetting>

  for (const key of Object.keys(defaults)) {
    if (key === 'version') continue
    if ((ALL_DATA_PRESERVED_SETTING_KEYS as readonly string[]).includes(key)) continue
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = raw[key]
    if (value === undefined) continue

    if (key === 'common.langId') {
      // A null/unknown locale would leave the UI on a language the app cannot
      // render, so keep the local language unless the backup names a known one.
      if (typeof value === 'string' && allowedLocales.includes(value)) result[key] = value
      continue
    }

    const defaultValue = defaults[key]
    if (defaultValue === null) {
      if (value !== null && typeof value !== 'string') continue
    } else if (typeof value !== typeof defaultValue) {
      continue
    }
    if (typeof value === 'number' && !Number.isFinite(value)) continue
    result[key] = value
  }

  return result as Partial<LX.AppSetting>
}

/**
 * Pick the API source to activate after an import.
 * - A valid imported source (built-in or a restored custom source) wins.
 * - Empty/unknown values (e.g. a desktop backup without custom sources) keep
 *   the local active source instead of silently disabling music sources.
 */
export const resolveImportedApiSource = (imported: unknown, current: string, userApiIds: readonly string[]): string => {
  if (typeof imported !== 'string') return current
  const value = imported.trim()
  if (!value) return current
  if ((ALL_DATA_BUILTIN_API_SOURCES as readonly string[]).includes(value)) return value
  if (userApiIds.includes(value)) return value
  return current
}

/** Number of lists an import will touch, used for the confirmation/success message. */
export const countAllDataLists = (parsed: ParsedAllDataBackup): number => {
  if (parsed.type === LEGACY_ALL_DATA_TYPE && parsed.defaultList) return parsed.playList.length + 1
  return parsed.playList.length
}

export const getAllDataImportCounts = (parsed: ParsedAllDataBackup): { listCount: number, sourceCount: number } => ({
  listCount: countAllDataLists(parsed),
  sourceCount: parsed.userApi.length,
})
