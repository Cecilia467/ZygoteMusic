import { getData, saveData, getAllKeys, removeDataMultiple, saveDataMultiple, removeData, getDataMultiple } from '@/plugins/storage'
import { DEFAULT_SETTING, LIST_IDS, storageDataPrefix } from '@/config/constant'
import { throttle } from './common'
// import { gzip, ungzip } from '@/utils/nativeModules/gzip'
// import { readFile, writeFile, temporaryDirectoryPath, unlink } from '@/utils/fs'
// import { isNotificationsEnabled, openNotificationPermissionActivity, shareText } from '@/utils/nativeModules/utils'
// import { i18n } from '@/plugins/i18n'
// import musicSdk from '@/utils/musicSdk'

const fontSizeKey = storageDataPrefix.fontSize
const playInfoStorageKey = storageDataPrefix.playInfo
const userListKey = storageDataPrefix.userList
const listScrollPositionKey = storageDataPrefix.listScrollPosition
const listUpdateInfoKey = storageDataPrefix.listUpdateInfo
const ignoreVersionKey = storageDataPrefix.ignoreVersion
const ignoreVersionFailTipTimeKey = storageDataPrefix.ignoreVersionFailTipTimeKey
const searchSettingKey = storageDataPrefix.searchSetting
const searchHistoryListKey = storageDataPrefix.searchHistoryList
const songListSettingKey = storageDataPrefix.songListSetting
const leaderboardSettingKey = storageDataPrefix.leaderboardSetting
const listPrevSelectIdKey = storageDataPrefix.listPrevSelectId
const listPrefix = storageDataPrefix.list
const dislikeListPrefix = storageDataPrefix.dislikeList
const userApiPrefix = storageDataPrefix.userApi
const selectedManagedFolderPrefix = storageDataPrefix.selectedManagedFolder
const downloadListKey = storageDataPrefix.downloadList

// const defaultListKey = listPrefix + 'default'
// const loveListKey = listPrefix + 'love'

// Async cache loaders below share one in-flight promise and only assign the
// cache when it has not been written in the meantime. A plain
// `cache ??= await getData(...)` would overwrite a newer value (e.g. a list
// switch or search history change) with the stale disk result.
let listPosition: LX.List.ListPositionInfo | undefined
let listPositionPromise: Promise<void> | null = null
let listPrevSelectId: string | undefined
let listPrevSelectIdPromise: Promise<void> | null = null
let listUpdateInfo: LX.List.ListUpdateInfo | undefined
let listUpdateInfoPromise: Promise<void> | null = null

let searchSetting: typeof DEFAULT_SETTING['search'] | undefined
let searchSettingPromise: Promise<void> | null = null
let songListSetting: typeof DEFAULT_SETTING['songList'] | undefined
let songListSettingPromise: Promise<void> | null = null
let leaderboardSetting: typeof DEFAULT_SETTING['leaderboard'] | undefined
let leaderboardSettingPromise: Promise<void> | null = null
let searchHistoryList: string[] | undefined
let searchHistoryListPromise: Promise<void> | null = null

const saveListPositionThrottle = throttle(async() => {
  await saveData(listScrollPositionKey, listPosition ?? {})
}, 1000)
const saveSearchSettingThrottle = throttle(async() => {
  await saveData(searchSettingKey, searchSetting ?? DEFAULT_SETTING.search)
}, 1000)
const saveSearchHistoryThrottle = throttle(async() => {
  await saveData(searchHistoryListKey, searchHistoryList ?? [])
}, 1000)
const saveSongListSettingThrottle = throttle(async() => {
  await saveData(songListSettingKey, songListSetting ?? DEFAULT_SETTING.songList)
}, 1000)
const saveLeaderboardSettingThrottle = throttle(async() => {
  await saveData(leaderboardSettingKey, leaderboardSetting ?? DEFAULT_SETTING.leaderboard)
}, 1000)

export const getFontSize = async() => {
  try {
    const size = await getData<number>(fontSizeKey)
    return typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 1
  } catch (err) {
    // A storage read failure must not block app boot; fall back to 1.
    console.warn('getFontSize failed, using default:', err)
    return 1
  }
}
export const saveFontSize = async(size: number) => {
  await saveData(fontSizeKey, size)
}

const initPosition = async(): Promise<LX.List.ListPositionInfo> => {
  if (listPosition) return listPosition
  listPositionPromise ??= (async() => {
    const data = await getData<LX.List.ListPositionInfo>(listScrollPositionKey)
    if (!listPosition) listPosition = data ?? {}
  })().finally(() => { listPositionPromise = null })
  await listPositionPromise
  return listPosition ??= {}
}
export const getListPosition = async(id: string): Promise<number> => {
  const position = await initPosition()
  return position[id] ?? 0
}
export const saveListPosition = async(id: string, position?: number) => {
  const data = await initPosition()
  data[id] = position ?? 0
  saveListPositionThrottle()
}
export const removeListPosition = async(id: string) => {
  const data = await initPosition()
  delete data[id]
  saveListPositionThrottle()
}
export const overwriteListPosition = async(ids: string[]) => {
  const data = await initPosition()
  const removedIds = []
  for (const id of Object.keys(data)) {
    if (ids.includes(id)) continue
    removedIds.push(id)
  }
  for (const id of removedIds) delete data[id]
  saveListPositionThrottle()
}

const saveListPrevSelectIdThrottle = throttle(async() => {
  await saveData(listPrevSelectIdKey, listPrevSelectId)
}, 200)
export const getListPrevSelectId = async() => {
  if (listPrevSelectId === undefined) {
    listPrevSelectIdPromise ??= (async() => {
      const id = await getData<string>(listPrevSelectIdKey)
      // A list switch may have happened while the disk read was in flight.
      if (listPrevSelectId === undefined) listPrevSelectId = id ?? LIST_IDS.DEFAULT
    })().finally(() => { listPrevSelectIdPromise = null })
    await listPrevSelectIdPromise
  }
  if (!listPrevSelectId) return LIST_IDS.DEFAULT
  return listPrevSelectId
}
export const saveListPrevSelectId = (id: string) => {
  listPrevSelectId = id
  saveListPrevSelectIdThrottle()
}

const saveListUpdateInfoThrottle = throttle(async() => {
  await saveData(listUpdateInfoKey, listUpdateInfo)
}, 1000)

const initListUpdateInfo = async(): Promise<LX.List.ListUpdateInfo> => {
  if (listUpdateInfo) return listUpdateInfo
  listUpdateInfoPromise ??= (async() => {
    const data = await getData<LX.List.ListUpdateInfo>(listUpdateInfoKey)
    if (!listUpdateInfo) listUpdateInfo = data ?? {}
  })().finally(() => { listUpdateInfoPromise = null })
  await listUpdateInfoPromise
  return listUpdateInfo ??= {}
}
export const getListUpdateInfo = async() => {
  return initListUpdateInfo()
}
export const saveListUpdateInfo = async(info: LX.List.ListUpdateInfo) => {
  await initListUpdateInfo()
  listUpdateInfo = info
  saveListUpdateInfoThrottle()
}
export const setListAutoUpdate = async(id: string, enable: boolean) => {
  const info = await initListUpdateInfo()
  const targetInfo = info[id] ?? { updateTime: 0, isAutoUpdate: false }
  targetInfo.isAutoUpdate = enable
  info[id] = targetInfo
  saveListUpdateInfoThrottle()
}
export const setListUpdateTime = async(id: string, time: number) => {
  const info = await initListUpdateInfo()
  const targetInfo = info[id] ?? { updateTime: 0, isAutoUpdate: false }
  targetInfo.updateTime = time
  info[id] = targetInfo
  saveListUpdateInfoThrottle()
}
// export const setListUpdateInfo = (id, { updateTime, isAutoUpdate }) => {
//   listUpdateInfo[id] = { updateTime, isAutoUpdate }
//   saveListUpdateInfo()
// }
export const removeListUpdateInfo = async(id: string) => {
  const info = await initListUpdateInfo()
  delete info[id]
  saveListUpdateInfoThrottle()
}
export const overwriteListUpdateInfo = async(ids: string[]) => {
  const info = await initListUpdateInfo()
  const removedIds = []
  for (const id of Object.keys(info)) {
    if (ids.includes(id)) continue
    removedIds.push(id)
  }
  for (const id of removedIds) delete info[id]
  saveListUpdateInfoThrottle()
}

let ignoreVersion: string | null | undefined
let ignoreVersionPromise: Promise<void> | null = null
export const saveIgnoreVersion = (version: string | null) => {
  ignoreVersion = version
  if (version == null) {
    void removeData(ignoreVersionKey)
  } else {
    void saveData(ignoreVersionKey, version)
  }
}
// 获取忽略更新的版本号
export const getIgnoreVersion = async() => {
  if (ignoreVersion === undefined) {
    ignoreVersionPromise ??= (async() => {
      const version = await getData<string | null>(ignoreVersionKey)
      if (ignoreVersion === undefined) ignoreVersion = version ?? null
    })().finally(() => { ignoreVersionPromise = null })
    await ignoreVersionPromise
  }
  return ignoreVersion ?? null
}

let ignoreVersionFailTipTime: number | null | undefined
let ignoreVersionFailTipTimePromise: Promise<void> | null = null
export const saveIgnoreVersionFailTipTime = (time: number | null) => {
  ignoreVersionFailTipTime = time
  if (time == null) {
    void removeData(ignoreVersionFailTipTimeKey)
  } else {
    void saveData(ignoreVersionFailTipTimeKey, time)
  }
}
// 获取忽略更新的版本号
export const getIgnoreVersionFailTipTime = async() => {
  if (ignoreVersionFailTipTime === undefined) {
    ignoreVersionFailTipTimePromise ??= (async() => {
      const time = await getData<number | null>(ignoreVersionFailTipTimeKey)
      if (ignoreVersionFailTipTime === undefined) ignoreVersionFailTipTime = time
    })().finally(() => { ignoreVersionFailTipTimePromise = null })
    await ignoreVersionFailTipTimePromise
  }
  return ignoreVersionFailTipTime ?? 0
}

export const getSearchSetting = async() => {
  if (!searchSetting) {
    searchSettingPromise ??= (async() => {
      const data = await getData<Partial<typeof DEFAULT_SETTING['search']>>(searchSettingKey)
      if (!searchSetting) {
        const merged = {
          ...DEFAULT_SETTING.search,
          ...(data && typeof data === 'object' && !Array.isArray(data) ? data : {}),
        }
        // A stale/corrupted stored type would make the Search screen index
        // `sourcesByType[type]` as undefined and crash on mount.
        if (merged.type !== 'music' && merged.type !== 'songlist' && merged.type !== 'up') merged.type = DEFAULT_SETTING.search.type
        if (typeof merged.source !== 'string' || !merged.source) merged.source = DEFAULT_SETTING.search.source
        if (typeof merged.temp_source !== 'string' || !merged.temp_source) merged.temp_source = merged.source
        searchSetting = merged
      }
    })().finally(() => { searchSettingPromise = null })
    await searchSettingPromise
  }
  return { ...(searchSetting ?? DEFAULT_SETTING.search) }
}
export const saveSearchSetting = async(setting: Partial<typeof DEFAULT_SETTING['search']>) => {
  const current = await getSearchSetting()
  let requiredSave = false
  if (setting.source && current.source != setting.source) requiredSave = true
  if (setting.type && current.type != setting.type) requiredSave = true
  if (setting.temp_source && current.temp_source != setting.temp_source) requiredSave = true

  if (!requiredSave) return
  searchSetting = Object.assign(current, setting)
  saveSearchSettingThrottle()
}

export const getSearchHistory = async() => {
  if (!searchHistoryList) {
    searchHistoryListPromise ??= (async() => {
      const list = await getData<string[]>(searchHistoryListKey)
      // Clearing/adding history while the initial read is in flight must win.
      if (!searchHistoryList) searchHistoryList = Array.isArray(list) ? list : []
    })().finally(() => { searchHistoryListPromise = null })
    await searchHistoryListPromise
  }
  return [...(searchHistoryList ?? [])]
}
export const saveSearchHistory = async(historyList: string[]) => {
  searchHistoryList = historyList
  saveSearchHistoryThrottle()
}

export const getSongListSetting = async() => {
  if (!songListSetting) {
    songListSettingPromise ??= (async() => {
      const data = await getData<Partial<typeof DEFAULT_SETTING['songList']>>(songListSettingKey)
      if (!songListSetting) songListSetting = { ...DEFAULT_SETTING.songList, ...(data ?? {}) }
    })().finally(() => { songListSettingPromise = null })
    await songListSettingPromise
  }
  return { ...(songListSetting ?? DEFAULT_SETTING.songList) }
}
export const saveSongListSetting = async(setting: Partial<typeof DEFAULT_SETTING['songList']>) => {
  const current = await getSongListSetting()
  songListSetting = Object.assign(current, setting)
  saveSongListSettingThrottle()
}

export const getLeaderboardSetting = async() => {
  if (!leaderboardSetting) {
    leaderboardSettingPromise ??= (async() => {
      const data = await getData<Partial<typeof DEFAULT_SETTING['leaderboard']>>(leaderboardSettingKey)
      if (!leaderboardSetting) leaderboardSetting = { ...DEFAULT_SETTING.leaderboard, ...(data ?? {}) }
    })().finally(() => { leaderboardSettingPromise = null })
    await leaderboardSettingPromise
  }
  return { ...(leaderboardSetting ?? DEFAULT_SETTING.leaderboard) }
}
export const saveLeaderboardSetting = async(setting: Partial<typeof DEFAULT_SETTING['leaderboard']>) => {
  const current = await getLeaderboardSetting()
  leaderboardSetting = Object.assign(current, setting)
  saveLeaderboardSettingThrottle()
}

const idFixRxp = /\.0$/
/**
 * 获取用户列表
 */
export const getUserLists = async(): Promise<LX.List.UserListInfo[]> => {
  const list = await getData<LX.List.UserListInfo[]>(userListKey) ?? []
  for (const info of list) {
    if (info == null) continue
    // Legacy PC data inserted numeric ids; strict comparisons (active list
    // lookup, part-import target lookup, scroll-position keys) expect strings.
    if (typeof info.id === 'number') info.id = String(info.id)
    if (typeof info.sourceListId === 'number') info.sourceListId = String(info.sourceListId)
    // 兼容v2.3.0之前版本PC端插入数字类型的ID导致其意外在末尾追加 .0 的问题
    if (info.sourceListId?.endsWith?.('.0')) {
      info.sourceListId = info.sourceListId.replace(idFixRxp, '')
    }
  }
  return list
}

/**
 * 保存用户列表
 * @param listInfo
 */
export const saveUserList = async(listInfo: LX.List.UserListInfo[]) => {
  await saveData(userListKey, listInfo)
}

/**
 * 获取列表内歌曲
 * @param listId 列表id
 * @returns
 */
export const getListMusics = async(listId: string): Promise<LX.Music.MusicInfo[]> => {
  const list = await getData<LX.Music.MusicInfo[]>(listPrefix + listId)
  return list ?? []
}

/**
 * 保存列表内歌曲
 * @param listData 列表数据
 */
export const saveListMusics = async(listData: Array<{ id: string, musics: LX.Music.MusicInfo[] }>) => {
  if (!listData.length) return
  if (listData.length > 1) {
    await saveDataMultiple(listData.map(list => ([listPrefix + list.id, list.musics])))
  } else {
    const list = listData[0]
    await saveData(listPrefix + list.id, list.musics)
  }
}

/**
 * 移除歌曲列表
 * @param ids
 */
export const removeListMusics = async(ids: string[]): Promise<void> => {
  if (!ids.length) return
  if (ids.length > 1) {
    await removeDataMultiple(ids.map(id => {
      // delete global.lx.listScrollPosition[id]
      // delete global.lx.listSort[id]
      return listPrefix + id
    }))
  } else {
    await removeData(listPrefix + ids[0])
  }
  // await saveData(listSortPrefix, global.lx.listSort)
  // delaySaveListScrollPosition(global.lx.listScrollPosition)
}

// Must cover every quality that can be persisted by saveMusicUrl, otherwise
// cached URLs for 192k/ape/wav are invisible to has/clearMusicUrlByMusic.
export const qualitys = ['128k', '192k', '320k', 'flac', 'flac24bit', 'ape', 'wav']
export const hasMusicUrlByMusic = async(musicInfo: LX.Music.MusicInfo) => {
  return getDataMultiple(qualitys.map(q => `${storageDataPrefix.musicUrl}${musicInfo.id}_${q}`)).then((urls) => {
    return urls.some(([, url]) => !!url)
  })
}
export const clearMusicUrlByMusic = async(musicInfo: LX.Music.MusicInfo) => {
  await removeDataMultiple(qualitys.map(q => `${storageDataPrefix.musicUrl}${musicInfo.id}_${q}`))
}
export const getMusicUrl = async(musicInfo: LX.Music.MusicInfo, type: LX.Quality) => getData<string>(`${storageDataPrefix.musicUrl}${musicInfo.id}_${type}`).then((url) => url ?? '')
export const saveMusicUrl = async(musicInfo: LX.Music.MusicInfo, type: LX.Quality, url: string) => saveData(`${storageDataPrefix.musicUrl}${musicInfo.id}_${type}`, url)
export const clearMusicUrl = async(keys?: string[]) => {
  if (!keys) keys = (await getAllKeys()).filter(key => key.startsWith(storageDataPrefix.musicUrl))
  await removeDataMultiple(keys)
}

export const getLyric = async(musicInfo: LX.Music.MusicInfo) => getData<LX.Music.LyricInfo>(`${storageDataPrefix.lyric}${musicInfo.id}`).then(lrcInfo => lrcInfo ?? { lyric: '' })
export const saveLyric = async(musicInfo: LX.Music.MusicInfo, lyricInfo: LX.Music.LyricInfo) => saveData(`${storageDataPrefix.lyric}${musicInfo.id}`, lyricInfo)
// Edited lyrics keep their historical `@lyric__<id>_edited` key for backward
// compatibility, but are additionally marked. Without the marker a local song
// whose id/path ends with `_edited` looked like an edited lyric: its raw lyric
// was hidden from cache stats and deleted by clearEditedLyric().
const lyricEditedMarkerPrefix = '@lyric_edited_marker__'
const getEditedLyricKey = (id: string) => `${storageDataPrefix.lyric}${id}_edited`
const getEditedLyricMarkerKey = (id: string) => `${lyricEditedMarkerPrefix}${id}`
const isEditedLyricKey = (key: string, allKeys: Set<string>) => {
  if (!key.startsWith(storageDataPrefix.lyric) || !key.endsWith('_edited')) return false
  const baseKey = key.slice(0, -'_edited'.length)
  const id = baseKey.slice(storageDataPrefix.lyric.length)
  return allKeys.has(getEditedLyricMarkerKey(id)) || allKeys.has(baseKey)
}
export const clearLyric = async(keys?: string[]) => {
  if (!keys) {
    // `_edited` holds user-edited lyrics, not a cache; clearing cached raw
    // lyrics must never delete them.
    const allKeys = await getAllKeys()
    const keySet = new Set(allKeys)
    keys = allKeys.filter(key => key.startsWith(storageDataPrefix.lyric) && !isEditedLyricKey(key, keySet))
  }
  await removeDataMultiple(keys)
}
export const saveEditedLyric = async(musicInfo: LX.Music.MusicInfo, lyricInfo: LX.Music.LyricInfo) => saveDataMultiple([
  [getEditedLyricKey(musicInfo.id), lyricInfo],
  [getEditedLyricMarkerKey(musicInfo.id), true],
])
export const clearEditedLyric = async() => {
  const allKeys = await getAllKeys()
  const keySet = new Set(allKeys)
  let keys = allKeys.filter(key => key.startsWith(lyricEditedMarkerPrefix) || isEditedLyricKey(key, keySet))
  await removeDataMultiple(keys)
}
export const getPlayerLyric = async(musicInfo: LX.Music.MusicInfo): Promise<LX.Player.LyricInfo> => {
  return getDataMultiple([
    `${storageDataPrefix.lyric}${musicInfo.id}`,
    `${storageDataPrefix.lyric}${musicInfo.id}_edited`,
  ]).then(([lrcInfo, lrcInfo_edited]) => {
    const lyricInfo: LX.Music.LyricInfo = lrcInfo_edited[1] as LX.Music.LyricInfo | null ?? {
      lyric: '',
    }
    let rawLyricInfo: LX.Music.LyricInfo = lrcInfo[1] as LX.Music.LyricInfo | null ?? {
      lyric: '',
    }
    return lyricInfo.lyric ? {
      ...lyricInfo,
      rawlrcInfo: rawLyricInfo,
    } : {
      ...rawLyricInfo,
      rawlrcInfo: rawLyricInfo,
    }
  })
}

export const getOtherSource = async(id: string) => getData<LX.Music.MusicInfoOnline[]>(`${storageDataPrefix.musicOtherSource}${id}`).then((url) => url ?? [])
export const saveOtherSource = async(id: string, sourceInfo: LX.Music.MusicInfoOnline[]) => saveData(`${storageDataPrefix.musicOtherSource}${id}`, sourceInfo)
export const clearOtherSource = async(keys?: string[]) => {
  if (!keys) keys = (await getAllKeys()).filter(key => key.startsWith(storageDataPrefix.musicOtherSource))
  await removeDataMultiple(keys)
}

/**
 * 获取不喜欢列表信息
 * @returns 不喜欢列表信息
 */
export const getDislikeListRules = async() => {
  return await getData<string>(dislikeListPrefix) ?? ''
}
/**
 * 保存列表信息
 * @param rules 规则信息
 */
export const saveDislikeListRules = async(rules: string) => {
  await saveData(dislikeListPrefix, rules)
}

// export const clearMusicUrlAndLyric = async() => {
//   let keys = (await getAllKeys()).filter(key => key.startsWith(storageDataPrefix.musicUrl) || key.startsWith(storageDataPrefix.lyric))
//   await removeDataMultiple(keys)
// }

export const getMetaCache = async() => {
  const keys = await getAllKeys()
  const keySet = new Set(keys)
  const info = {
    otherSourceKeys: [] as string[],
    // musicUrlKeys: [] as string[],
    lyricKeys: [] as string[],
  }

  for (const key of keys) {
    if (key.startsWith(storageDataPrefix.musicOtherSource)) info.otherSourceKeys.push(key)
    else if (key.startsWith(storageDataPrefix.lyric) && !isEditedLyricKey(key, keySet)) info.lyricKeys.push(key)
  }

  return info
}

export const savePlayInfo = async(playInfo: LX.Player.SavedPlayInfo) => {
  return saveData(playInfoStorageKey, playInfo)
}
// 获取上次关闭时的当前歌曲播放信息
export const getPlayInfo = async() => {
  return getData<LX.Player.SavedPlayInfo | null>(playInfoStorageKey)
}

let selectedManagedFolder: string | null | undefined
let selectedManagedFolderPromise: Promise<void> | null = null
export const setSelectedManagedFolder = async(uri: string) => {
  selectedManagedFolder = uri
  return saveData(selectedManagedFolderPrefix, uri)
}
export const getSelectedManagedFolder = async(): Promise<string | null> => {
  if (selectedManagedFolder !== undefined) return selectedManagedFolder
  selectedManagedFolderPromise ??= (async() => {
    const uri = await getData<string>(selectedManagedFolderPrefix)
    // Selecting a download folder while the initial read is in flight wins.
    if (selectedManagedFolder === undefined) selectedManagedFolder = uri ?? null
  })().finally(() => { selectedManagedFolderPromise = null })
  await selectedManagedFolderPromise
  return selectedManagedFolder ?? null
}

let downloadList: LX.Download.ListItem[] | undefined
let downloadListPromise: Promise<void> | null = null
const saveDownloadListThrottle = throttle(async() => {
  await saveData(downloadListKey, downloadList ?? [])
}, 1000)
export const getDownloadList = async(): Promise<LX.Download.ListItem[]> => {
  if (!downloadList) {
    downloadListPromise ??= (async() => {
      const list = await getData<LX.Download.ListItem[]>(downloadListKey)
      if (!downloadList) downloadList = Array.isArray(list) ? list : []
    })().finally(() => { downloadListPromise = null })
    await downloadListPromise
  }
  return downloadList ?? []
}
export const saveDownloadList = (list: LX.Download.ListItem[]) => {
  downloadList = list
  saveDownloadListThrottle()
}
export const saveDownloadListImmediate = async(list: LX.Download.ListItem[]) => {
  downloadList = list
  await saveData(downloadListKey, list)
}

let userApis: LX.UserApi.UserApiInfo[] = []
let userApisLoaded = false
// 音源列表的读写串行化，避免批量导入时与读取操作的异步交错导致条目丢失
let userApiTask: Promise<unknown> = Promise.resolve()
const queueUserApiTask = async <T>(task: () => Promise<T>): Promise<T> => {
  const result = userApiTask.then(task)
  userApiTask = result.then(() => {}, () => {})
  return result
}
// 从存储读取音源列表并清理旧版本遗留的数据（不进入队列，供队列任务内部调用）
const loadUserApiList = async(): Promise<LX.UserApi.UserApiInfo[]> => {
  let list = await getData<LX.UserApi.UserApiInfo[]>(userApiPrefix) ?? []

  // 移除 1.7.1 及之前版本的脚本数据被意外存储到列表中的问题
  let updated = false
  for (const info of list) {
    if ((info as LX.UserApi.UserApiInfo & { script?: string }).script != null) {
      delete (info as LX.UserApi.UserApiInfo & { script?: string }).script
      updated = true
    }
  }

  // 清理旧版本从远端预置源（pdone/lx-music-source）自动导入的音源，
  // 本版本不再内置或自动拉取任何音源，仅保留用户手动导入的自定义源。
  const legacyPresetIds = list
    .filter(api => (api as { isPreset?: boolean }).isPreset === true)
    .map(api => api.id)
  if (legacyPresetIds.length) {
    const removeIds = new Set(legacyPresetIds)
    list = list.filter(api => !removeIds.has(api.id))
    await removeDataMultiple(legacyPresetIds.map(id => `${userApiPrefix}${id}`))
    updated = true
  }

  if (updated) await saveData(userApiPrefix, list)
  return list
}
export const getUserApiList = async() => queueUserApiTask(async() => {
  userApis = await loadUserApiList()
  userApisLoaded = true
  return [...userApis]
})
const ensureUserApiListLoaded = async() => {
  if (userApisLoaded) return
  userApis = await loadUserApiList()
  // eslint-disable-next-line require-atomic-updates
  userApisLoaded = true
}
export const getUserApiScript = async(id: string): Promise<string> => {
  const script = await getData<string>(`${userApiPrefix}${id}`) ?? ''
  return script
}

const INFO_NAMES = {
  name: 24,
  description: 36,
  author: 56,
  homepage: 1024,
  version: 36,
} as const
type INFO_NAMES_Type = typeof INFO_NAMES
const matchInfo = (scriptInfo: string) => {
  const infoArr = scriptInfo.split(/\r?\n/)
  const rxp = /^\s?\*\s?@(\w+)\s(.+)$/
  const infos: Partial<Record<keyof typeof INFO_NAMES, string>> = {}
  for (const info of infoArr) {
    const result = rxp.exec(info)
    if (!result) continue
    const key = result[1] as keyof typeof INFO_NAMES
    if (INFO_NAMES[key] == null) continue
    infos[key] = result[2].trim()
  }

  for (const [key, len] of Object.entries(INFO_NAMES) as Array<{ [K in keyof INFO_NAMES_Type]: [K, INFO_NAMES_Type[K]] }[keyof INFO_NAMES_Type]>) {
    infos[key] ||= ''
    if (infos[key] == null) infos[key] = ''
    else if (infos[key].length > len) infos[key] = infos[key].substring(0, len) + '...'
  }

  return infos as Record<keyof typeof INFO_NAMES, string>
}
export interface AddUserApiOptions {
  /** 覆盖脚本自带名称 */
  name?: string
}

export const addUserApi = async(script: string, options: AddUserApiOptions = {}): Promise<LX.UserApi.UserApiInfo> => queueUserApiTask(async() => {
  await ensureUserApiListLoaded()
  // Scripts saved by Windows editors or fetched from a CDN may start with a UTF-8 BOM
  // and/or blank lines. Normalise those before looking for the /* ... */ metadata block,
  // otherwise valid local/online imports were rejected as "无效的自定义源文件".
  const normalized = String(script ?? '').replace(/^\uFEFF/, '').trimStart()
  const result = /^\/\*[\S|\s]+?\*\//.exec(normalized)
  if (!result) throw new Error(global.i18n.t('user_api_add_failed_tip'))

  let scriptInfo = matchInfo(result[0])

  scriptInfo.name ||= `user_api_${new Date().toLocaleString()}`
  if (options.name) scriptInfo.name = options.name
  const apiInfo: LX.UserApi.UserApiInfo = {
    id: `user_api_${Math.random().toString().substring(2, 5)}_${Date.now()}`,
    ...scriptInfo,
    allowShowUpdateAlert: true,
  }
  const previousApis = userApis.slice()
  userApis.push(apiInfo)
  try {
    await saveDataMultiple([
      [userApiPrefix, userApis],
      [`${userApiPrefix}${apiInfo.id}`, normalized],
    ])
  } catch (err) {
    // Keep the in-memory index consistent with storage: otherwise the next
    // successful add would persist this source's index entry even though its
    // script was never written (export later fails with "source missing").
    userApis.splice(0, userApis.length, ...previousApis)
    throw err
  }
  return apiInfo
})

/** One custom source restored from an "All data" backup. */
export interface ImportUserApiItem {
  id?: string
  name?: string
  description?: string
  author?: string
  homepage?: string
  version?: string
  allowShowUpdateAlert?: boolean
  script: string
}

export interface ImportUserApiResult {
  list: LX.UserApi.UserApiInfo[]
  /** Newly added sources. */
  added: number
  /** Existing sources (same id) whose script/metadata were overwritten. */
  updated: number
}

const USER_API_ID_RXP = /^[A-Za-z0-9_.:-]{1,160}$/
const USER_API_SCRIPT_HEADER_RXP = /^\/\*[\S|\s]+?\*\//

/**
 * Restore a batch of custom sources (from an "All data" backup).
 *
 * - Scripts are validated up front; one invalid script aborts the whole batch
 *   before anything is written, so a broken backup cannot leave a half-imported
 *   source list behind.
 * - Sources are matched by their original id: an existing source with the same
 *   id is overwritten in place (idempotent re-import, no duplicates), a new id
 *   is appended. Missing/invalid ids fall back to a freshly generated id.
 * - Scripts are written before the index; in-memory state is updated only after
 *   both writes succeeded.
 */
export const importUserApiList = async(items: ImportUserApiItem[]): Promise<ImportUserApiResult> => queueUserApiTask(async() => {
  if (!Array.isArray(items)) throw new Error('Invalid custom source list')
  const current = await loadUserApiList()
  const usedIds = new Set(current.map(api => api.id))
  const preparedMap = new Map<string, { info: LX.UserApi.UserApiInfo, script: string }>()

  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    if (item == null || typeof item !== 'object') throw new Error(`Invalid custom source entry at index ${index}`)
    const script = String(item.script ?? '').replace(/^\uFEFF/, '').trimStart()
    const result = USER_API_SCRIPT_HEADER_RXP.exec(script)
    if (!result) {
      const label = typeof item.name === 'string' && item.name ? ` "${item.name}"` : ` #${index + 1}`
      throw new Error(`${global.i18n.t('user_api_add_failed_tip')}:${label}`)
    }
    const scriptInfo = matchInfo(result[0])
    let id = typeof item.id === 'string' && USER_API_ID_RXP.test(item.id) ? item.id : ''
    if (!id) {
      do {
        id = `user_api_${Math.random().toString().substring(2, 5)}_${Date.now()}_${index}`
      } while (usedIds.has(id) || preparedMap.has(id))
    }
    if (preparedMap.has(id)) throw new Error(`Duplicate custom source id: ${id}`)
    usedIds.add(id)
    const info: LX.UserApi.UserApiInfo = {
      id,
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : (scriptInfo.name || `user_api_${new Date().toLocaleString()}`),
      // Empty strings produced by older/partial backups must fall back to the
      // script header instead of wiping an existing source's metadata.
      description: typeof item.description === 'string' && item.description.trim() ? item.description : scriptInfo.description,
      author: typeof item.author === 'string' && item.author.trim() ? item.author : scriptInfo.author,
      homepage: typeof item.homepage === 'string' && item.homepage.trim() ? item.homepage : scriptInfo.homepage,
      version: typeof item.version === 'string' && item.version.trim() ? item.version : scriptInfo.version,
      allowShowUpdateAlert: typeof item.allowShowUpdateAlert === 'boolean' ? item.allowShowUpdateAlert : true,
    }
    preparedMap.set(id, { info, script })
  }

  const prepared = [...preparedMap.values()]
  if (!prepared.length) {
    userApis = current
    userApisLoaded = true
    return { list: [...userApis], added: 0, updated: 0 }
  }

  const nextList = current.map(info => ({ ...info }))
  let added = 0
  let updated = 0
  const scripts: Array<[string, string]> = []
  for (const { info, script } of prepared) {
    const targetIndex = nextList.findIndex(api => api.id === info.id)
    if (targetIndex > -1) {
      nextList[targetIndex] = info
      updated++
    } else {
      nextList.push(info)
      added++
    }
    scripts.push([`${userApiPrefix}${info.id}`, script])
  }

  // Scripts first, then the index; only update the cache after both succeeded.
  await saveDataMultiple([...scripts, [userApiPrefix, nextList]])
  userApis = nextList
  userApisLoaded = true
  return { list: [...userApis], added, updated }
})

export const removeUserApi = async(ids: string[]): Promise<LX.UserApi.UserApiInfo[]> => queueUserApiTask(async() => {
  await ensureUserApiListLoaded()
  const removeIds = new Set(ids)
  const _ids: string[] = []
  for (let index = userApis.length - 1; index > -1; index--) {
    if (removeIds.has(userApis[index].id)) {
      _ids.push(`${userApiPrefix}${userApis[index].id}`)
      userApis.splice(index, 1)
    }
  }
  await saveData(userApiPrefix, userApis)
  if (_ids.length) await removeDataMultiple(_ids)
  return [...userApis]
})
export const setUserApiAllowShowUpdateAlert = async(id: string, enable: boolean) => queueUserApiTask(async() => {
  await ensureUserApiListLoaded()
  const targetApi = userApis?.find(api => api.id == id)
  if (!targetApi) return
  targetApi.allowShowUpdateAlert = enable
  await saveData(userApiPrefix, userApis)
})
