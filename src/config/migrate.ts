import { filterMusicList, toNewMusicInfo } from '@/utils'
import { LIST_IDS, storageDataPrefix, storageDataPrefixOld } from '@/config/constant'
import { getAllKeys, getData, getDataMultiple, removeData, saveData } from '@/plugins/storage'
import { allMusicList, listDataOverwrite, userLists } from '@/utils/listManage'
import { saveListMusics, saveUserList } from '@/utils/data'


interface OldUserListInfo {
  name: string
  id: string
  source?: LX.OnlineSource
  sourceListId?: string
  locationUpdateTime?: number
  list: any[]
  /** The list was already written in the current (v2) array format. */
  isNewFormat?: boolean
}

interface OldListInfo {
  list: any[]
  isNewFormat?: boolean
}


export const getAllListData = async(): Promise<{
  defaultList?: OldListInfo
  loveList?: OldListInfo
  tempList?: { list: any[] }
  userList?: OldUserListInfo[]
}> => {
  const defaultListKey = storageDataPrefixOld.list + 'default'
  const loveListKey = storageDataPrefixOld.list + 'love'
  let defaultList
  let loveList
  let userList = []
  let keys = await getAllKeys()
  const listKeys: string[] = []
  for (const key of keys) {
    if (key.startsWith(storageDataPrefixOld.list)) {
      listKeys.push(key)
    }
  }
  const listData = await getDataMultiple(listKeys) as Array<[string, any]>
  // On a retry after a partially completed migration, list keys already hold
  // v2 arrays. Their metadata lives in the new `@user_list` key (written by
  // saveUserList); use it when rebuilding the user list infos instead of
  // treating arrays as old-format objects or converting them twice.
  const savedUserLists = await getData<LX.List.UserListInfo[]>(storageDataPrefix.userList) ?? []
  for (const [key, value] of listData) {
    if (value == null) continue
    switch (key) {
      case defaultListKey:
        defaultList = Array.isArray(value) ? { list: value, isNewFormat: true } : value
        break
      case loveListKey:
        loveList = Array.isArray(value) ? { list: value, isNewFormat: true } : value
        break
      default:
        if (Array.isArray(value)) {
          const id = key.slice(storageDataPrefixOld.list.length)
          // The temp list is an internal list, not a user list. It is already
          // in the current format and must not become a user list on retry.
          if (id === LIST_IDS.TEMP) break
          const saved = savedUserLists.find(list => list.id == id)
          userList.push({
            id: String(saved?.id ?? id),
            name: saved?.name ?? id,
            source: saved?.source,
            sourceListId: saved?.sourceListId != null ? String(saved.sourceListId) : undefined,
            locationUpdateTime: saved?.locationUpdateTime ?? undefined,
            list: value,
            isNewFormat: true,
          })
        } else {
          if (value != null && typeof value === 'object') {
            if (typeof value.id === 'number') value.id = String(value.id)
            if (typeof value.sourceListId === 'number') value.sourceListId = String(value.sourceListId)
          }
          userList.push(value)
        }
        break
    }
  }

  const listSort: Record<string, number> = await getData(storageDataPrefixOld.listSort) ?? {}

  userList.sort((a, b) => {
    const aSort = listSort[a.id]
    const bSort = listSort[b.id]
    // Both missing: equal. Returning -1 for both directions made V8 reverse
    // the whole array during migration when @listsort__ was absent.
    if (aSort == null) return bSort == null ? 0 : -1
    if (bSort == null) return 1
    return aSort - bSort
  })
  userList.forEach((list, index) => {
    if (listSort[list.id] == null) {
      listSort[list.id] = index
      delete list.location
    }
  })

  return {
    defaultList,
    loveList,
    userList,
  }
}

/**
 * 迁移 v1.0.0 之前的 list data
 * @returns
 */
export const migrateListData = async() => {
  const playList = await getAllListData()
  const convertList = (list: any[], isNewFormat?: boolean) => {
    if (!Array.isArray(list)) throw new Error('Invalid music list')
    // Never run toNewMusicInfo() on a list that was already migrated: it has
    // no old `songmid`/`types` fields and would collapse every song id to
    // `${source}_undefined` and drop quality metadata.
    return filterMusicList(isNewFormat ? list : list.map(m => toNewMusicInfo(m)))
  }
  let listDataAll: LX.List.ListDataFull = {
    defaultList: [],
    loveList: [],
    userList: [],
    tempList: [],
  }
  if (playList.defaultList) listDataAll.defaultList = convertList(playList.defaultList.list, playList.defaultList.isNewFormat)
  if (playList.loveList) listDataAll.loveList = convertList(playList.loveList.list, playList.loveList.isNewFormat)
  if (playList.userList) {
    listDataAll.userList = playList.userList.map(l => {
      const { list, isNewFormat, ...listInfo } = l
      return {
        ...listInfo,
        id: String(listInfo.id),
        sourceListId: listInfo.sourceListId != null ? String(listInfo.sourceListId) : undefined,
        locationUpdateTime: listInfo.locationUpdateTime ?? null,
        list: convertList(list, isNewFormat),
      }
    })
  }
  listDataOverwrite(listDataAll)
  await saveUserList(userLists)
  const allListIds = [LIST_IDS.DEFAULT, LIST_IDS.LOVE, ...userLists.map(l => l.id)]
  await saveListMusics([...allListIds.map(id => ({ id, musics: allMusicList.get(id) as LX.List.ListMusics }))])
  await removeData(storageDataPrefixOld.listSort)

  const listPosition = await getData(storageDataPrefixOld.listPosition)
  if (listPosition != null) {
    await saveData(storageDataPrefix.listScrollPosition, listPosition)
    await removeData(storageDataPrefixOld.listPosition)
  }
}

const timeStr2Intv = (timeStr: string) => {
  const trimmed = timeStr.trim()
  // Old play info may contain the placeholder '--/--' from formatPlayTime();
  // parseInt() produced NaN, which JSON.stringify persisted as null.
  if (!/^\d+(?::\d+){1,2}$/.test(trimmed)) return 0
  let intvArr = trimmed.split(':')
  let intv = 0
  let unit = 1
  while (intvArr.length) {
    intv += parseInt(intvArr.pop()!) * unit
    unit *= 60
  }
  return intv
}
const migratePlayInfo = async() => {
  const playInfo = await getData<any>(storageDataPrefixOld.playInfo)
  if (playInfo == null) return
  if (playInfo.list !== undefined) delete playInfo.list
  // Old versions stored maxTime as "mm:ss"; tolerate already-numeric values
  // instead of throwing and aborting the whole migration.
  const maxTime: unknown = playInfo.maxTime
  if (typeof maxTime === 'string' && maxTime) {
    const intv = timeStr2Intv(maxTime)
    playInfo.maxTime = Number.isFinite(intv) ? intv : 0
  }
  await saveData(storageDataPrefix.playInfo, playInfo)
}
/**
 * 迁移 v1.0.0 之前的 meta 数据
 * @returns
 */
export const migrateMetaData = async() => {
  await migratePlayInfo()
}
