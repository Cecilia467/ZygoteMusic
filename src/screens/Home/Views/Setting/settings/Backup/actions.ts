import { LIST_IDS } from '@/config/constant'
import migrateSetting from '@/config/migrateSetting'
import { setApiSource } from '@/core/apiSource'
import { setLanguage, updateSetting } from '@/core/common'
import { createList, getListMusics, overwriteList, overwriteListFull, overwriteListMusics } from '@/core/list'
import { setUserApiList } from '@/core/userApi'
import { filterMusicList, fixNewMusicInfoQuality, toNewMusicInfo } from '@/utils'
import { getUserApiList, getUserApiScript, importUserApiList } from '@/utils/data'
import { log } from '@/utils/log'
import { confirmDialog, handleReadFile, handleSaveFile, showImportTip, toast } from '@/utils/tools'
import listState from '@/store/list/state'
import settingState from '@/store/setting/state'
import {
  ALL_DATA_FILE_NAME,
  ALL_DATA_TYPE,
  LEGACY_ALL_DATA_TYPE,
  getAllDataImportCounts,
  parseAllDataBackup,
  resolveImportedApiSource,
  sanitizeAllDataSetting,
  validatePlayList,
  type AllDataBackup,
  type AllDataUserApi,
  type ParsedAllDataBackup,
} from './allData'


const getErrorMessage = (err: any): string => String(err?.message ?? err ?? 'Unknown error')
const joinExportPath = (dir: string, name: string): string => `${String(dir).replace(/[\\/]+$/, '')}/${name}`

const getAllLists = async() => {
  const lists = []
  lists.push(await getListMusics(listState.defaultList.id).then(musics => ({ ...listState.defaultList, list: musics })))
  lists.push(await getListMusics(listState.loveList.id).then(musics => ({ ...listState.loveList, list: musics })))

  for (const list of listState.userList) {
    lists.push(await getListMusics(list.id).then(musics => ({ ...list, list: musics })))
  }

  return lists
}
const importOldListData = async(lists: any[]) => {
  if (!Array.isArray(lists)) throw new Error('Invalid playList')
  const allLists = await getAllLists()
  const errors: string[] = []
  for (const list of lists) {
    try {
      if (list == null || typeof list !== 'object') throw new Error('Invalid list entry')
      const id = String(list.id ?? '')
      const name = typeof list.name === 'string' ? list.name : ''
      const mapped = filterMusicList((list.list as any[]).map(m => toNewMusicInfo(m)))
      validatePlayList([{ id, name, list: mapped }], 'v2')
      const targetList = allLists.find(l => String(l.id) === id)
      if (targetList) {
        targetList.list = mapped
      } else {
        const listInfo = {
          name,
          id,
          list: mapped,
          source: list.source,
          sourceListId: list.sourceListId != null ? String(list.sourceListId) : undefined,
          locationUpdateTime: list.locationUpdateTime ?? null,
        }
        allLists.push(listInfo as LX.List.UserListInfoFull)
      }
    } catch (err: any) {
      log.error(err)
      errors.push(getErrorMessage(err))
    }
  }
  // Report failure instead of silently skipping a malformed list and claiming
  // success. Nothing has been written yet at this point, so aborting leaves
  // the existing lists untouched.
  if (errors.length) throw new Error(`Failed to import ${errors.length} list(s): ${errors[0]}`)
  const defaultList = allLists.shift()!.list
  const loveList = allLists.shift()!.list
  await overwriteListFull({ defaultList, loveList, userList: allLists as LX.List.UserListInfoFull[] })
}
const importNewListData = async(lists: Array<LX.List.MyDefaultListInfoFull | LX.List.MyLoveListInfoFull | LX.List.UserListInfoFull>) => {
  if (!Array.isArray(lists)) throw new Error('Invalid playList')
  const allLists = await getAllLists()
  const errors: string[] = []
  for (const list of lists) {
    try {
      if (list == null || typeof list !== 'object') throw new Error('Invalid list entry')
      const id = String(list.id ?? '')
      const name = typeof list.name === 'string' ? list.name : ''
      // Single-list imports used to bypass the All-data validation entirely:
      // a missing id/name or a local song without meta was written and only
      // crashed later while rendering/playing the list.
      validatePlayList([{ ...list, id, name }], 'v2')
      const mapped = filterMusicList(list.list).map(m => fixNewMusicInfoQuality(m))
      const targetList = allLists.find(l => String(l.id) === id)
      if (targetList) {
        targetList.list = mapped
      } else {
        const data = {
          name,
          id,
          list: mapped,
          source: (list as LX.List.UserListInfoFull).source,
          sourceListId: (list as LX.List.UserListInfoFull).sourceListId != null ? String((list as LX.List.UserListInfoFull).sourceListId) : undefined,
          locationUpdateTime: (list as LX.List.UserListInfoFull).locationUpdateTime ?? null,
        }
        allLists.push(data as LX.List.UserListInfoFull)
      }
    } catch (err: any) {
      log.error(err)
      errors.push(getErrorMessage(err))
    }
  }
  // See importOldListData: a malformed backup list must not be dropped while
  // reporting success, for both list-only and All-data imports.
  if (errors.length) throw new Error(`Failed to import ${errors.length} list(s): ${errors[0]}`)
  const defaultList = allLists.shift()!.list
  const loveList = allLists.shift()!.list
  await overwriteListFull({ defaultList, loveList, userList: allLists as LX.List.UserListInfoFull[] })
}

/**
 * 导入单个列表
 * @param listData
 * @param position
 * @returns
 */
export const handleImportListPart = async(listData: LX.ConfigFile.MyListInfoPart['data'], position: number = listState.userList.length) => {
  try {
    if (listData == null || typeof listData !== 'object') throw new Error('Invalid list data')
    // Legacy part backups may carry numeric ids; normalize before validation
    // and lookup so they match existing string ids (and get the overwrite
    // confirmation instead of silently creating/merging a list).
    const listDataId = listData as { id: string | number }
    if (typeof listDataId.id === 'number') listDataId.id = String(listDataId.id)
    const listDataInfo = listData as LX.List.UserListInfoFull
    if (typeof listDataInfo.sourceListId === 'number') listDataInfo.sourceListId = String(listDataInfo.sourceListId)
    validatePlayList([listData], 'v2')
  } catch (err) {
    log.error(err)
    toast(global.i18n.t('setting_backup_part_import_list_tip_error'))
    return
  }
  const targetList = listState.allList.find(l => String(l.id) === String(listData.id))
  if (targetList) {
    let busy = false
    const confirm = await confirmDialog({
      title: global.i18n.t('dialog_title_import_list'),
      message: global.i18n.t('list_import_part_confirm', { importName: listData.name, localName: targetList.name }),
      cancelButtonText: global.i18n.t('list_import_part_button_cancel'),
      confirmButtonText: global.i18n.t('list_import_part_button_confirm'),
      bgClose: false,
      onBusy: () => { busy = true },
    })
    // Another alert was already open; the user never saw this confirmation.
    // Abort instead of treating the auto-cancel as "import as a new list".
    if (busy) return
    if (confirm) {
      listData.name = targetList.name
      // Old playListPart backups have no source/sourceListId/locationUpdateTime.
      // Keep the target list's existing metadata instead of wiping its sync
      // binding in overwriteList().
      const targetInfo = targetList as LX.List.UserListInfo
      const listDataAny = listData as LX.List.UserListInfoFull
      if (!listDataAny.source && targetInfo.source) listDataAny.source = targetInfo.source
      if (!listDataAny.sourceListId && targetInfo.sourceListId) listDataAny.sourceListId = targetInfo.sourceListId
      if (listDataAny.locationUpdateTime == null && targetInfo.locationUpdateTime != null) listDataAny.locationUpdateTime = targetInfo.locationUpdateTime
      try {
        await overwriteList(listData)
        toast(global.i18n.t('setting_backup_part_import_list_tip_success'))
      } catch (err) {
        log.error(err)
        toast(global.i18n.t('setting_backup_part_import_list_tip_error'))
      }
      return
    }
    listData.id += `__${Date.now()}`
  }
  const userList = listData as LX.List.UserListInfoFull
  try {
    await createList({
      name: userList.name,
      id: userList.id,
      list: userList.list,
      source: userList.source,
      sourceListId: userList.sourceListId,
      position: Math.max(position, -1),
    })
    toast(global.i18n.t('setting_backup_part_import_list_tip_success'))
  } catch (err) {
    log.error(err)
    toast(global.i18n.t('setting_backup_part_import_list_tip_error'))
  }
}

const showConfirm = async() => {
  return confirmDialog({
    title: global.i18n.t('dialog_title_import_list'),
    message: global.i18n.t('list_import_part_confirm_tip'),
    cancelButtonText: global.i18n.t('dialog_cancel'),
    confirmButtonText: global.i18n.t('confirm_button_text'),
    bgClose: false,
  })
}
const importParsedPlayList = async(configData: any): Promise<boolean> => {
  switch (configData?.type) {
    case 'defautlList': // 兼容0.6.2及以前版本的列表数据
      if (!await showConfirm()) return true
      {
        const mapped = filterMusicList((configData.data as LX.List.MyDefaultListInfoFull).list.map(m => toNewMusicInfo(m)))
        validatePlayList([{ id: LIST_IDS.DEFAULT, name: 'default', list: mapped }], 'v2')
        await overwriteListMusics(LIST_IDS.DEFAULT, mapped)
      }
      break
    case 'playList':
      if (!await showConfirm()) return true
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      await importOldListData(configData.data)
      break
    case 'playList_v2':
      if (!await showConfirm()) return true
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      await importNewListData(configData.data)
      break
    case 'allData':
    case 'allData_v2':
      // 「所有数据」备份包含设置与自定义源，必须走「所有数据 → 导入」完整恢复，
      // 不能在这里只导入歌单（桌面版也是提示去「所有数据」入口）。
      showImportTip(typeof configData.type === 'string' ? String(configData.type) : 'unknown')
      return true
    case 'playListPart':
      configData.data.list = filterMusicList((configData.data as LX.ConfigFile.MyListInfoPart['data']).list.map(m => toNewMusicInfo(m)))
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      await handleImportListPart(configData.data)
      return true
    case 'playListPart_v2':
      configData.data.list = filterMusicList((configData.data as LX.ConfigFile.MyListInfoPart['data']).list).map(m => fixNewMusicInfoQuality(m))
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      await handleImportListPart(configData.data)
      return true
    default:
      // Unknown/unsupported file: show the tip only; never report a successful
      // list import for a file that was not imported.
      showImportTip(typeof configData?.type === 'string' ? String(configData.type) : 'unknown')
      return true
  }
  return false
}
const importPlayList = async(path: string, isJSON?: boolean) => {
  let configData: any
  try {
    configData = await handleReadFile(path, isJSON)
  } catch (error: any) {
    log.error(error.stack)
    throw error
  }
  return importParsedPlayList(configData)
}

export const handleImportList = async(path: string, options: { isJSON?: boolean, throwOnError?: boolean } = {}): Promise<void> => {
  toast(global.i18n.t('setting_backup_part_import_list_tip_unzip'))
  try {
    const skipTip = await importPlayList(path, options.isJSON)
    if (skipTip) return
    toast(global.i18n.t('setting_backup_part_import_list_tip_success'))
  } catch (err) {
    log.error(err)
    toast(global.i18n.t('setting_backup_part_import_list_tip_error'))
    // Deep-link callers need the failure so they can show the error dialog
    // instead of relying on a transient toast.
    if (options.throwOnError) throw err
  }
}


const exportAllList = async(path: string) => {
  const data = JSON.parse(JSON.stringify({
    type: 'playList_v2',
    data: await getAllLists(),
  }))

  // Let write/zip failures propagate so handleExportList shows the error toast
  // instead of reporting a successful backup when no file was written.
  await handleSaveFile(joinExportPath(path, 'lx_list.lxmc'), data)
}
export const handleExportList = (path: string) => {
  toast(global.i18n.t('setting_backup_part_export_list_tip_zip'))
  void exportAllList(path).then(() => {
    toast(global.i18n.t('setting_backup_part_export_list_tip_success'))
  }).catch((err: any) => {
    log.error(err.message)
    toast(global.i18n.t('setting_backup_part_export_list_tip_failed') + ': ' + (err.message as string))
  })
}

// ---------------------------------------------------------------------------
// 「所有数据」备份/恢复：歌单 + 设置 + 自定义源
// ---------------------------------------------------------------------------

/**
 * Collect everything that can be restored: settings, all lists (default, love
 * and user lists) and every custom source including its script.
 * Throws when a custom source script is missing so the backup is never
 * silently incomplete.
 */
const getAllDataBackup = async(): Promise<AllDataBackup> => {
  const setting = JSON.parse(JSON.stringify({ ...settingState.setting })) as Partial<LX.AppSetting>
  const playList = JSON.parse(JSON.stringify(await getAllLists())) as any[]
  const userApiList = await getUserApiList()
  const userApi: AllDataUserApi[] = []
  for (const api of userApiList) {
    const script = await getUserApiScript(api.id)
    if (!script) {
      throw new Error(global.i18n.t('setting_backup_all_export_source_missing', { name: api.name || api.id }))
    }
    userApi.push({ ...api, script })
  }
  return { type: ALL_DATA_TYPE, setting, playList, userApi }
}

/**
 * Build and write the full backup file (`<folder>/lx_all_data.lxmc`, gzipped
 * JSON with `type: 'allData_v2'`). Throws on any failure; the caller reports
 * success only after this resolves.
 */
export const exportAllData = async(path: string): Promise<void> => {
  const data = await getAllDataBackup()
  // Serialise again so nothing non-JSON (or undefined) can leak into the file.
  await handleSaveFile(joinExportPath(path, ALL_DATA_FILE_NAME), JSON.parse(JSON.stringify(data)))
}

export const handleExportAllData = (path: string) => {
  toast(global.i18n.t('setting_backup_all_export_tip'))
  void exportAllData(path).then(() => {
    toast(global.i18n.t('setting_backup_all_export_success', { name: ALL_DATA_FILE_NAME }), 'long')
  }).catch((err: any) => {
    log.error(err?.stack ?? err)
    toast(global.i18n.t('setting_backup_all_export_failed') + ': ' + getErrorMessage(err), 'long')
  })
}

export interface ImportAllDataResult {
  type: ParsedAllDataBackup['type']
  listCount: number
  sourceCount: number
  addedSources: number
  updatedSources: number
  settingCount: number
  apiSource: string
}

/**
 * Apply an already-parsed "All data" backup. No confirmation dialogs or toasts
 * here: failures are thrown so callers can report them honestly.
 *
 * Order: custom sources → lists → settings/active source. Custom sources go
 * first because the imported `common.apiSource` may reference one of them.
 */
const applyAllDataBackupOnce = async(raw: unknown): Promise<ImportAllDataResult> => {
  const parsed = parseAllDataBackup(raw)
  const counts = getAllDataImportCounts(parsed)

  // 1. Custom sources (upsert by id; validated before anything is written).
  let sourceList = await getUserApiList()
  let addedSources = 0
  let updatedSources = 0
  if (parsed.userApi.length) {
    const result = await importUserApiList(parsed.userApi)
    sourceList = result.list
    addedSources = result.added
    updatedSources = result.updated
    setUserApiList(result.list)
  }
  const userApiIds = sourceList.map(api => api.id)

  // 2. Lists. Strict mode: a malformed list throws before overwriting anything.
  if (parsed.type === LEGACY_ALL_DATA_TYPE) {
    if (parsed.defaultList) {
      const mapped = filterMusicList(parsed.defaultList.list.map(m => toNewMusicInfo(m)))
      validatePlayList([{ id: LIST_IDS.DEFAULT, name: 'default', list: mapped }], 'v2')
      await overwriteListMusics(LIST_IDS.DEFAULT, mapped)
    }
    if (parsed.playList.length) await importOldListData(parsed.playList)
  } else {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    await importNewListData(parsed.playList)
  }

  // 3. Settings: known primitive keys only, pact flag preserved. Language and
  //    active API source need explicit side effects beyond updateSetting().
  const legacySetting = parsed.type === LEGACY_ALL_DATA_TYPE ? migrateSetting(parsed.rawSetting) : parsed.rawSetting
  const sanitized = sanitizeAllDataSetting(legacySetting, { allowedLocales: global.i18n?.availableLocales })
  const importedApiSource = sanitized['common.apiSource']
  delete sanitized['common.apiSource']
  const currentApiSource = settingState.setting['common.apiSource']
  const targetApiSource = resolveImportedApiSource(importedApiSource, currentApiSource, userApiIds)

  updateSetting(sanitized)
  const appliedLang = settingState.setting['common.langId']
  if (appliedLang && global.i18n && global.i18n.locale !== appliedLang && (global.i18n.availableLocales as string[]).includes(appliedLang)) {
    setLanguage(appliedLang)
  }
  // Always (re)evaluate the active source: activates the imported one, keeps
  // the local one when the backup has none, and reloads an overwritten script.
  setApiSource(targetApiSource)

  return {
    type: parsed.type,
    listCount: counts.listCount,
    sourceCount: counts.sourceCount,
    addedSources,
    updatedSources,
    settingCount: Object.keys(sanitized).length,
    apiSource: targetApiSource,
  }
}

// UI and deep-link imports can enter applyAllDataBackup concurrently. Serialize
// them so the second backup is applied on top of the first instead of both
// racing from the same old snapshot.
let allDataApplyQueue: Promise<unknown> = Promise.resolve()
export const applyAllDataBackup = async(raw: unknown): Promise<ImportAllDataResult> => {
  const run = async() => applyAllDataBackupOnce(raw)
  const result = allDataApplyQueue.then(run, run)
  allDataApplyQueue = result.then(async() => {}, async() => {})
  return result
}

const confirmAllDataImport = async(parsed: ParsedAllDataBackup): Promise<boolean> => {
  const { listCount, sourceCount } = getAllDataImportCounts(parsed)
  return confirmDialog({
    title: global.i18n.t('setting_backup_all_import_confirm_title'),
    message: global.i18n.t('setting_backup_all_import_confirm', { listCount, sourceCount }),
    cancelButtonText: global.i18n.t('dialog_cancel'),
    confirmButtonText: global.i18n.t('confirm_button_text'),
    bgClose: false,
  })
}

const allDataImportState = { running: false }

/**
 * UI entry for 「所有数据 → 导入」: read the chosen file, confirm, apply and
 * report the real outcome. All errors are surfaced as failure toasts.
 */
export const handleImportAllData = async(path: string): Promise<void> => {
  if (allDataImportState.running) return
  allDataImportState.running = true
  try {
    toast(global.i18n.t('setting_backup_all_import_tip'))
    let raw: unknown
    try {
      raw = await handleReadFile(path)
    } catch (err: any) {
      log.error(err?.stack ?? err)
      toast(global.i18n.t('setting_backup_all_import_failed') + ': ' + getErrorMessage(err), 'long')
      return
    }

    const type: unknown = raw != null && typeof raw === 'object' ? (raw as any).type : undefined
    if (type !== ALL_DATA_TYPE && type !== LEGACY_ALL_DATA_TYPE) {
      showImportTip(typeof type === 'string' ? type : 'unknown')
      return
    }

    let parsed: ParsedAllDataBackup
    try {
      parsed = parseAllDataBackup(raw)
    } catch (err: any) {
      log.error(err?.stack ?? err)
      toast(global.i18n.t('setting_backup_all_import_failed') + ': ' + getErrorMessage(err), 'long')
      return
    }
    if (!await confirmAllDataImport(parsed)) return

    try {
      const result = await applyAllDataBackup(raw)
      toast(global.i18n.t('setting_backup_all_import_success', { listCount: result.listCount, sourceCount: result.sourceCount }), 'long')
    } catch (err: any) {
      log.error(err?.stack ?? err)
      toast(global.i18n.t('setting_backup_all_import_failed_partial', { message: getErrorMessage(err) }), 'long')
    }
  } finally {
    allDataImportState.running = false
  }
}

const PART_LIST_TYPES = ['playListPart', 'playListPart_v2']

/**
 * File-open/deep-link entry for `.lxmc` / `.json` files. The file type decides
 * the flow:
 * - `allData_v2` / `allData` → full restore (lists + settings + custom sources)
 * - list files → the regular list import flow (with its own confirmation)
 * - single-list part files → keep the file-open confirmation first
 * - unknown types → import tip
 * Throws on read/parse/apply failure so the deep-link handler can show an
 * error dialog instead of silently doing nothing.
 */
export const handleImportLxmcFile = async(path: string, name?: string): Promise<void> => {
  // The display name keeps the real extension even when `path` is a content://
  // URI without one; pass it through so plain JSON backups are not sent to
  // unGzipFile (and vice versa).
  const isJSON = typeof name === 'string' && name ? name.toLowerCase().endsWith('.json') : undefined
  const raw: any = await handleReadFile(path, isJSON)
  const type: unknown = raw != null && typeof raw === 'object' ? raw.type : undefined

  if (type === ALL_DATA_TYPE || type === LEGACY_ALL_DATA_TYPE) {
    let parsed: ParsedAllDataBackup
    try {
      parsed = parseAllDataBackup(raw)
    } catch (err: any) {
      log.error(err?.stack ?? err)
      throw new Error(global.i18n.t('setting_backup_all_import_failed') + ': ' + getErrorMessage(err))
    }
    if (!await confirmAllDataImport(parsed)) return
    try {
      const result = await applyAllDataBackup(raw)
      toast(global.i18n.t('setting_backup_all_import_success', { listCount: result.listCount, sourceCount: result.sourceCount }), 'long')
    } catch (err: any) {
      log.error(err?.stack ?? err)
      throw new Error(global.i18n.t('setting_backup_all_import_failed_partial', { message: getErrorMessage(err) }))
    }
    return
  }

  if (PART_LIST_TYPES.includes(String(type))) {
    const confirmed = await confirmDialog({
      title: global.i18n.t('dialog_title_import_list'),
      message: global.i18n.t('deep_link_file_lxmc_confirm_tip', { name: name ?? '' }),
    })
    if (!confirmed) return
  }
  // Await the list flow so callers (the deep-link queue) can serialise
  // overlapping file imports until the confirmation/import has finished.
  await handleImportList(path, { isJSON, throwOnError: true })
}
