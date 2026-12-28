import { getLyricInfo, getMusicUrl, getPicUrl } from '@/core/music/online'
import { Platform } from 'react-native'
import { getPlayQuality } from '@/core/music/utils'
import { updateSetting } from '@/core/common'
import * as downloadActions from '@/store/download/action'
import downloadState from '@/store/download/state'
import settingState from '@/store/setting/state'
import { getDownloadList, getSelectedManagedFolder, setSelectedManagedFolder } from '@/utils/data'
import {
  copyFile,
  downloadFile,
  mkdir,
  privateStorageDirectoryPath,
  selectManagedFolder,
  stat,
  stopDownload,
  temporaryDirectoryPath,
  unlink,
  writeFile,
} from '@/utils/fs'
import { sizeFormate, throttle } from '@/utils/common'
import { writeLyric, writeMediaTags, writeMetadata, writePic } from '@/utils/localMediaMetadata'
import { BILI_REQUEST_HEADERS } from '@/utils/musicSdk/bili/headers'
import { buildLyrics } from '@/utils/lrcTools'
import type { I18n } from '@/lang'
import { toast } from '@/utils/tools'
import { log } from '@/utils/log'
import {
  buildFileName,
  buildSavePath,
  createDownloadInfo,
  getFileDir,
  getFileByName,
  getFileExt,
  getPicExt,
  removeFileByName,
  saveLrcFile,
} from './utils'

export {
  createDownloadInfo,
  getAvailableQualitys,
  getMusicType,
  buildSavePath,
  getListName,
} from './utils'

const DOWNLOAD_STATUS = {
  RUN: 'run',
  WAITING: 'waiting',
  PAUSE: 'pause',
  ERROR: 'error',
  COMPLETED: 'completed',
} as const

const downloadTempDir = `${temporaryDirectoryPath}/download`
const maxRetryNum = 2

interface DownloadJob {
  task: LX.Download.ListItem
  jobId: number | null
  stopped: boolean
  tempFilePath: string
  /** 是否已经进入“复制成品到目标路径”及之后的阶段；此时旧 job 可能正在写目标文件。 */
  copyStarted: boolean
}

const runningTasks = new Map<string, DownloadJob>()
// 只统计未停止的 job：暂停后旧 job 仍可能在收尾（拉歌词/复制），但不应继续占用并发槽位，
// 否则排队中的任务会被阻塞到旧 job 的异步步骤结束。
const getActiveJobCount = () => {
  let count = 0
  for (const job of runningTasks.values()) {
    if (!job.stopped) count++
  }
  return count
}
// 记录“当前任务确实把成品写到了目标路径”。只有这些任务在移除/取消时才能删除目标文件，
// 避免下载失败任务（例如同名文件已存在）在移除时误删其他任务或用户已有的成品。
const ownedTargetFiles = new WeakSet<LX.Download.ListItem>()

const createDownloadError = (code: string, message: string) => {
  const err = new Error(message) as Error & { code: string }
  err.code = code
  return err
}

const isCanceledError = (err: any): err is Error & { code: 'DOWNLOAD_CANCELED' } => err?.code == 'DOWNLOAD_CANCELED'

const emitUpdateThrottle = throttle(() => {
  downloadActions.emitUpdate()
}, 500)

const getStatusText = (status: LX.Download.DownloadTaskStatus) => {
  switch (status) {
    case DOWNLOAD_STATUS.RUN:
      return global.i18n.t('download_task_status_running')
    case DOWNLOAD_STATUS.WAITING:
      return global.i18n.t('download_task_status_waiting')
    case DOWNLOAD_STATUS.PAUSE:
      return global.i18n.t('download_task_status_paused')
    case DOWNLOAD_STATUS.ERROR:
      return global.i18n.t('download_task_status_error')
    case DOWNLOAD_STATUS.COMPLETED:
      return global.i18n.t('download_task_status_completed')
    default:
      return ''
  }
}

const setStatus = (task: LX.Download.ListItem, status: LX.Download.DownloadTaskStatus, statusText?: string) => {
  const text = statusText ?? getStatusText(status)
  if (task.status == status && task.statusText == text) return
  if (status == DOWNLOAD_STATUS.COMPLETED) {
    task.isComplate = true
    task.progress = 100
    // 完成时同步已下载大小，避免完成后仍显示下载过程中的快照进度
    if (task.total > 0) task.downloaded = task.total
    task.speed = ''
  }
  task.status = status
  task.statusText = text
  downloadActions.emitUpdate()
}

const setStatusText = (task: LX.Download.ListItem, text: string) => {
  task.statusText = text
  emitUpdateThrottle()
}

const setProgress = (task: LX.Download.ListItem, downloaded: number, total: number, speed: string) => {
  task.downloaded = downloaded
  task.total = total
  task.speed = speed
  task.progress = total > 0 ? Math.min(99.99, Math.round(downloaded / total * 10000) / 100) : 0
  emitUpdateThrottle()
}

/**
 * 获取下载目录，没有授权目录时弹出系统目录选择
 */
const getDownloadFolder = async() => {
  let folder = settingState.setting['download.savePath'] || await getSelectedManagedFolder()
  if (!folder && Platform.OS === 'web') {
    // Web/UWP has no Android SAF tree picker: default to a visible folder in the
    // user's Music library (musicLibrary capability). If the library is not
    // available fall back to the app-local Music folder; the user can still
    // pick another folder from Download settings.
    try {
      const dir = await mkdir('music:/ZygoteMusic')
      folder = dir?.path || 'music:/ZygoteMusic'
    } catch {
      try {
        const dir = await mkdir(`${privateStorageDirectoryPath}/Music`)
        folder = dir?.path || ''
      } catch {
        folder = ''
      }
    }
  }
  if (folder) {
    try {
      const info = await stat(folder)
      if (info.isDirectory && info.canRead) {
        if (settingState.setting['download.savePath'] != folder) updateSetting({ 'download.savePath': folder })
        return folder
      }
    } catch {}
  }

  const dir = await selectManagedFolder(true)
  if (!dir?.isDirectory || !dir.path) {
    throw createDownloadError('DOWNLOAD_CANCELED', global.i18n.t('download_select_folder_canceled'))
  }
  await setSelectedManagedFolder(dir.path)
  updateSetting({ 'download.savePath': dir.path })
  return dir.path
}

/**
 * 选择下载目录
 */
export const selectDownloadFolder = async() => {
  const dir = await selectManagedFolder(true)
  if (!dir?.isDirectory || !dir.path) return null
  await setSelectedManagedFolder(dir.path)
  updateSetting({ 'download.savePath': dir.path })
  return dir.path
}

/**
 * 获取已下载任务的本地文件路径（SAF content uri 或普通文件路径）
 */
export const getDownloadFilePath = async(downloadInfo: LX.Download.ListItem): Promise<string | null> => {
  if (!downloadInfo.metadata.filePath) return null
  const dir = getFileDir(downloadInfo.metadata.filePath)
  const file = await getFileByName(dir, downloadInfo.metadata.fileName)
  return file?.path ?? null
}

/**
 * 刷新任务链接
 */
const getTaskUrl = async(task: LX.Download.ListItem, isRefresh: boolean) => {
  const musicInfo = task.metadata.musicInfo
  const toggleMusicInfo = musicInfo.meta.toggleMusicInfo
  if (toggleMusicInfo) {
    try {
      return await getMusicUrl({
        musicInfo: toggleMusicInfo,
        quality: task.metadata.quality,
        isRefresh,
        allowToggleSource: false,
        forDownload: true,
      })
    } catch {}
  }
  return getMusicUrl({
    musicInfo,
    quality: task.metadata.quality,
    isRefresh,
    allowToggleSource: settingState.setting['download.isUseOtherSource'],
    forDownload: true,
  })
}

/**
 * 根据链接更新文件扩展名与文件名；若任务已生成保存路径（filePath），同步更新路径。
 * @returns 扩展名/文件名是否发生变化
 */
const updateFileInfoByUrl = (task: LX.Download.ListItem, url: string) => {
  const ext = getFileExt(url, task.metadata.quality)
  if (ext == task.metadata.ext) return false
  task.metadata.ext = ext
  task.metadata.fileName = buildFileName(task.metadata.musicInfo, ext)
  // 失败重试时刷新链接可能改变扩展名/文件名（如首次无扩展名按音质回退 mp3，刷新后为 flac）。
  // filePath 必须同步重算，否则 copyFile 仍写到旧文件名，而任务记录、列表显示与
  // getDownloadFilePath() 都使用新文件名，落盘文件与任务记录错位（F-07）。
  if (task.metadata.filePath) {
    const dir = getFileDir(task.metadata.filePath)
    task.metadata.filePath = dir ? `${dir}/${task.metadata.fileName}` : task.metadata.fileName
  }
  return true
}

/**
 * 同一保存目录内多个任务默认文件名相同（同名同歌手、不同 id/音质）时，给后启动的任务加序号，
 * 避免后完成任务在 copyFile 阶段覆盖/删除先完成任务的成品。按当前任务记录同步比较，不需要额外锁。
 */
const ensureUniqueTargetName = (task: LX.Download.ListItem, savePath: string) => {
  const dir = savePath.replace(/\/+$/, '')
  const extSuffix = `.${task.metadata.ext}`
  const original = task.metadata.fileName
  const base = original.endsWith(extSuffix)
    ? original.slice(0, -extSuffix.length)
    : original.replace(/\.[^./\\]+$/, '')
  const isTaken = (candidate: string) => downloadState.downloadList.some(item => {
    return item !== task && item.metadata.filePath === `${dir}/${candidate}`
  })
  let name = original
  let index = 2
  while (isTaken(name)) name = `${base} (${index++})${extSuffix}`
  if (name === original) return
  task.metadata.fileName = name
  task.metadata.filePath = `${dir}/${name}`
  emitUpdateThrottle()
}

/**
 * 检查目标文件是否已存在，按设置决定跳过或覆盖
 * @returns 是否应继续下载
 */
const checkExistFile = async(task: LX.Download.ListItem, savePath: string, removeExisting: boolean = false) => {
  const existFile = await getFileByName(savePath, task.metadata.fileName)
  if (!existFile) return true
  if (settingState.setting['download.skipExistFile']) {
    setStatus(task, DOWNLOAD_STATUS.ERROR, global.i18n.t('download_status_error_check_path_exist'))
    return false
  }
  // 覆盖模式也先保留旧文件：下载到临时文件成功后再删除旧成品，
  // 这样下载失败时不会把用户原本可用的文件提前删掉。
  if (removeExisting) await unlink(existFile.path)
  return true
}

const downloadPic = async(musicInfo: LX.Music.MusicInfoOnline) => {
  let picUrl = musicInfo.meta.picUrl
  if (!picUrl) {
    picUrl = await getPicUrl({
      musicInfo,
      isRefresh: false,
      allowToggleSource: settingState.setting['download.isUseOtherSource'],
    })
  }
  if (!picUrl) return null

  await mkdir(downloadTempDir).catch(() => {})
  const picPath = `${downloadTempDir}/pic_${Date.now()}_${Math.random().toString(36).substring(2)}.${getPicExt(picUrl)}`
  try {
    const result = await downloadFile(picUrl, picPath, {
      connectionTimeout: 20000,
      readTimeout: 30000,
      headers: musicInfo.source === 'bili' ? { ...BILI_REQUEST_HEADERS } : undefined,
    }).promise
    if ((result.statusCode && result.statusCode >= 400) || result.bytesWritten <= 0) {
      await unlink(picPath).catch(() => {})
      return null
    }
    return picPath
  } catch (err: any) {
    await unlink(picPath).catch(() => {})
    throw err
  }
}

// 支持把歌词直接嵌入音频标签的容器（Web/UWP 批量写入器与原生写入器共同覆盖的格式）。
// 其他容器（如 raw ADTS AAC、wma）无法嵌入歌词，需要在成品文件旁写 .lrc 侧车。
const EMBEDDED_LYRIC_EXTS = ['mp3', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'm4b', 'm4r', 'ape']

/**
 * 写入歌曲元数据、封面、歌词。
 * Web/UWP 使用单次整文件读写的批量写入器 writeMediaTags（一次读 + 一次原子重写），
 * Android 由包装函数退回原生 writeMetadata/writePic/writeLyric 三次写入。
 * @returns 歌词是否已交付（已嵌入音频标签，或本次没有需要写入的歌词）；
 *          false 表示容器不支持嵌入或嵌入失败，调用方需要在成品文件旁补写 .lrc 侧车。
 */
const embedMeta = async(tempFilePath: string, task: LX.Download.ListItem, lyricInfo: LX.Player.LyricInfo | null): Promise<boolean> => {
  const setting = settingState.setting
  const musicInfo = task.metadata.musicInfo
  const metadata = {
    name: musicInfo.name,
    singer: musicInfo.singer.replace(/、/g, ';'),
    albumName: musicInfo.meta.albumName,
  }
  let lyric: string | undefined
  if (setting['download.isEmbedLyric'] && lyricInfo?.lyric) {
    const builtLyric = buildLyrics(
      lyricInfo,
      setting['download.isEmbedLyricT'],
      setting['download.isEmbedLyricR'],
    )
    if (builtLyric) lyric = builtLyric
  }

  // 先下载封面（临时文件），再一次性把元数据 + 封面 + 歌词交给写入器；最后清理封面临时文件
  let picPath: string | null = null
  try {
    if (setting['download.isEmbedPic']) {
      try {
        picPath = await downloadPic(musicInfo)
      } catch (err: any) {
        log.warn('download pic failed: ' + (err?.message ?? ''))
      }
    }
    try {
      const result = (await writeMediaTags(tempFilePath, {
        metadata,
        picturePath: picPath ?? undefined,
        lyric,
      })) as unknown
      // 批量写入器（Web/UWP）返回 true=标签/歌词已嵌入；false=容器不支持或写入失败，
      // 已在临时文件旁写了 .lrc 侧车（由 finally 清理，成品侧车在 copyFile 后补写）。
      if (typeof result == 'boolean') return result || !lyric
      // 包装函数未返回结果（旧版包装或 Android 原生三步写入）：按容器是否支持嵌入判断
      const ext = tempFilePath.split('.').pop()?.toLowerCase() ?? ''
      return !lyric || EMBEDDED_LYRIC_EXTS.includes(ext)
    } catch (err: any) {
      log.warn('write media tags failed: ' + (err?.message ?? ''))
      if (Platform.OS != 'web') {
        // Android 原生包装在任一步失败时会中断；退回逐个 best-effort 写入，保留原有容错
        await writeMetadata(tempFilePath, metadata).catch((e: any) => {
          log.warn('write metadata failed: ' + (e?.message ?? ''))
        })
        if (picPath) {
          await writePic(tempFilePath, picPath).catch((e: any) => {
            log.warn('write pic failed: ' + (e?.message ?? ''))
          })
        }
        if (lyric) {
          await writeLyric(tempFilePath, lyric).catch((e: any) => {
            log.warn('write lyric failed: ' + (e?.message ?? ''))
          })
        }
      }
      return !lyric
    }
  } finally {
    if (picPath) await unlink(picPath).catch(() => {})
  }
}

const handleError = (task: LX.Download.ListItem, err: any) => {
  const rawI18nKey: unknown = err?.i18nKey
  const rawMessage: unknown = err?.message
  const i18nKey = typeof rawI18nKey == 'string' ? rawI18nKey as Parameters<I18n['t']>[0] : undefined
  const errMessage = typeof rawMessage == 'string' ? rawMessage : ''
  let message = i18nKey ? global.i18n.t(i18nKey) + errMessage : errMessage
  if (!message) message = global.i18n.t('download_task_status_error')
  log.warn(`download task failed (${task.metadata.fileName}): ${message}`)
  setStatus(task, DOWNLOAD_STATUS.ERROR, message)
}

/**
 * 开始下载任务
 */
const startDownload = async(task: LX.Download.ListItem, job: DownloadJob, tempFilePath: string): Promise<void> => {
  return new Promise<void>((resolve, reject) => {
    // 暂停/移除可能发生在刷新链接或两次重试的间隙，已停止的任务不再发起新的下载（F-08）
    if (job.stopped) {
      reject(createDownloadError('DOWNLOAD_STOPPED', 'download stopped'))
      return
    }
    let lastTime = Date.now()
    let lastBytes = 0
    const result = downloadFile(task.metadata.url!, tempFilePath, {
      connectionTimeout: 20000,
      readTimeout: 60000,
      progressInterval: 500,
      headers: task.metadata.musicInfo.source === 'bili' ? { ...BILI_REQUEST_HEADERS } : undefined,
      progress: (res) => {
        if (job.stopped) return
        const now = Date.now()
        let speed = task.speed
        if (now - lastTime >= 500) {
          speed = `${sizeFormate((res.bytesWritten - lastBytes) * 1000 / (now - lastTime))}/s`
          lastTime = now
          lastBytes = res.bytesWritten
        }
        setProgress(task, res.bytesWritten, res.contentLength, speed)
      },
    })
    job.jobId = result.jobId
    result.promise.then((res) => {
      if (job.stopped) {
        reject(createDownloadError('DOWNLOAD_STOPPED', 'download stopped'))
        return
      }
      if ((res.statusCode && res.statusCode >= 400) || res.bytesWritten <= 0) {
        reject(createDownloadError('DOWNLOAD_HTTP_ERROR', `HTTP ${res.statusCode ?? ''}: ${res.statusCode >= 401 && res.statusCode <= 410 ? 'expired' : 'failed'}`))
        return
      }
      resolve()
    }).catch((err: any) => {
      if (job.stopped) reject(createDownloadError('DOWNLOAD_STOPPED', 'download stopped'))
      else reject(err)
    })
  })
}

/**
 * 下载歌曲到临时文件，失败时重试并刷新链接
 */
const downloadToTemp = async(task: LX.Download.ListItem, job: DownloadJob, tempFilePath: string) => {
  let currentTempFilePath = tempFilePath
  let retryNum = 0
  while (true) {
    // 暂停/移除可能发生在上一轮失败与重试之间，此时不能再发起新一轮下载（F-08）
    if (job.stopped) throw createDownloadError('DOWNLOAD_STOPPED', 'download stopped')
    try {
      await startDownload(task, job, currentTempFilePath)
      return
    } catch (err: any) {
      if (job.stopped || err?.code == 'DOWNLOAD_STOPPED') throw err

      await unlink(currentTempFilePath).catch(() => {})
      retryNum++
      if (retryNum > maxRetryNum) throw err

      setStatusText(task, global.i18n.t('download_status_error_refresh_url'))
      const url = await getTaskUrl(task, true).catch(() => '')
      // 等待刷新链接期间任务可能已被暂停/移除：此时旧 job.jobId 指向的是已结束的上一轮下载，
      // 暂停时 stopDownload 无法中止新一轮 downloadFile，必须在这里主动放弃，
      // 否则仍会把整首歌曲下载到临时文件再静默删除（F-08）。
      if (job.stopped) throw createDownloadError('DOWNLOAD_STOPPED', 'download stopped')
      if (!url) throw err
      task.metadata.url = url
      if (updateFileInfoByUrl(task, url)) {
        // 扩展名/文件名已变化（例如刷新链接后从 mp3 变成 flac）。重新执行同名去重，
        // 否则新文件名会丢掉启动时分配的“ (2)”后缀，与同目录其他任务的目标文件撞名。
        if (task.metadata.filePath) ensureUniqueTargetName(task, getFileDir(task.metadata.filePath))
        // 扩展名变化时临时文件也换用新扩展名，避免后续按错误容器格式写入标签
        const nextTempFilePath = currentTempFilePath.replace(/\.[^./\\]+$/, `.${task.metadata.ext}`)
        if (nextTempFilePath != currentTempFilePath) {
          currentTempFilePath = nextTempFilePath
          job.tempFilePath = nextTempFilePath
        }
      }
    }
  }
}

const handleStartTask = async(task: LX.Download.ListItem) => {
  const job: DownloadJob = {
    task,
    jobId: null,
    stopped: false,
    tempFilePath: '',
    copyStarted: false,
  }
  runningTasks.set(task.id, job)
  // 覆盖模式下旧成品的临时备份；复制成功完成前一直保留，失败/暂停时恢复。
  let overwriteBackupPath: string | null = null
  // 只有当本 job 仍是该任务当前 job（或任务已被移除、无新 job 接管）时才允许清理目标文件。
  // 暂停后立即恢复/移除后重新添加同一任务时，旧 job 不能删掉新 job 写出的成品。
  const canCleanupTarget = () => {
    const current = runningTasks.get(task.id)
    return current === job || current == null
  }
  const discardOverwriteBackup = async() => {
    if (!overwriteBackupPath) return
    const backupPath = overwriteBackupPath
    overwriteBackupPath = null
    await unlink(backupPath).catch(() => {})
  }
  const restoreOverwriteBackup = async(savePath: string) => {
    if (!overwriteBackupPath) return
    const backupPath = overwriteBackupPath
    overwriteBackupPath = null
    try {
      await copyFile(backupPath, `${savePath.replace(/\/+$/, '')}/${task.metadata.fileName}`)
    } catch (err: any) {
      log.warn('restore overwritten file failed: ' + (err?.message ?? ''))
    }
    await unlink(backupPath).catch(() => {})
  }

  try {
    if (!task.metadata.url) {
      setStatusText(task, global.i18n.t('download_status_url_getting'))
      const url = await getTaskUrl(task, false)
      if (!url) throw createDownloadError('DOWNLOAD_URL_ERROR', global.i18n.t('download_status_error_url_failed'))
      task.metadata.url = url
      emitUpdateThrottle()
    }
    if (job.stopped) return
    updateFileInfoByUrl(task, task.metadata.url)

    const folder = await getDownloadFolder()
    if (job.stopped) return
    const savePath = await buildSavePath(task, folder)
    task.metadata.filePath = `${savePath.replace(/\/+$/, '')}/${task.metadata.fileName}`
    ensureUniqueTargetName(task, savePath)
    emitUpdateThrottle()

    if (!await checkExistFile(task, savePath)) return
    if (job.stopped) return

    await mkdir(downloadTempDir).catch(() => {})
    let tempFilePath = `${downloadTempDir}/${Date.now()}_${Math.random().toString(36).substring(2)}.${task.metadata.ext}`
    job.tempFilePath = tempFilePath

    // 与桌面端保持一致：真正开始下载后将状态文案从“获取链接/开始下载”切换为“正在下载”
    setStatus(task, DOWNLOAD_STATUS.RUN)
    await downloadToTemp(task, job, tempFilePath)
    if (job.stopped) return
    // 刷新链接后扩展名可能变化，downloadToTemp 会同步更新 job.tempFilePath，后续写入/拷贝需使用最新临时文件
    tempFilePath = job.tempFilePath

    let lyricInfo: LX.Player.LyricInfo | null = null
    if (settingState.setting['download.isEmbedLyric'] || settingState.setting['download.isDownloadLrc']) {
      lyricInfo = await getLyricInfo({
        musicInfo: task.metadata.musicInfo,
        isRefresh: false,
        allowToggleSource: settingState.setting['download.isUseOtherSource'],
      }).catch((err: any) => {
        log.warn('download lyric failed: ' + (err?.message ?? ''))
        return null
      })
    }
    if (job.stopped) return

    setStatusText(task, global.i18n.t('download_status_write_queue', { num: 1 }))
    // 元数据/封面/歌词一次写入（APE 也支持 APEv2 写入；容器不支持嵌入歌词时 embedMeta 返回 false，
    // 由下方在成品文件旁补写 .lrc 侧车）
    const lyricEmbedded = await embedMeta(tempFilePath, task, lyricInfo)
    if (job.stopped) return

    // 下载期间可能有其他同名任务已经完成，写文件前再检查一次。
    // 覆盖模式：先把已有成品备份到临时目录；复制失败或任务暂停时恢复，避免丢旧文件。
    if (!settingState.setting['download.skipExistFile']) {
      const existingFile = await getFileByName(savePath, task.metadata.fileName)
      if (existingFile?.path) {
        await mkdir(downloadTempDir).catch(() => {})
        const backupPath = `${downloadTempDir}/overwrite_${Date.now()}_${Math.random().toString(36).substring(2)}_${task.metadata.fileName}`
        try {
          await copyFile(existingFile.path, backupPath)
          overwriteBackupPath = backupPath
        } catch (err: any) {
          log.warn('backup existing file failed: ' + (err?.message ?? ''))
        }
      }
    }
    if (!await checkExistFile(task, savePath, true)) {
      await discardOverwriteBackup()
      return
    }
    if (job.stopped) {
      // 覆盖模式旧文件可能已被 checkExistFile 删除；恢复备份后再退出。
      await restoreOverwriteBackup(savePath)
      return
    }

    // 从这里开始旧 job 可能正在写目标文件；恢复/移除期间旧 job 的收尾必须等它结束，
    // 因此 startTask 看到 copyStarted 的 stopped job 时会延后新 job 启动。
    job.copyStarted = true
    try {
      await copyFile(tempFilePath, task.metadata.filePath)
    } catch (err) {
      if (canCleanupTarget()) {
        await removeFileByName(savePath, task.metadata.fileName)
        await restoreOverwriteBackup(savePath)
      } else {
        await discardOverwriteBackup()
      }
      throw err
    }
    // 复制期间用户可能已暂停/移除任务：copyFile 已经落盘，必须清理刚写出的文件，
    // 否则暂停会继续变成 completed，移除则会留下无任务记录的孤儿成品。
    if (job.stopped) {
      if (canCleanupTarget()) {
        await removeFileByName(savePath, task.metadata.fileName)
        await restoreOverwriteBackup(savePath)
      } else {
        await discardOverwriteBackup()
      }
      return
    }
    ownedTargetFiles.add(task)

    const lyricFallback = !lyricEmbedded && settingState.setting['download.isEmbedLyric'] && !!lyricInfo?.lyric
    if (settingState.setting['download.isDownloadLrc'] && lyricInfo?.lyric) {
      const lrcPath = task.metadata.filePath.replace(/\.[^./\\]+$/, '.lrc')
      // 容器不支持嵌入歌词且同时开启“嵌入歌词”时，这次侧车写入就是最终侧车：
      // 合并两边的翻译/罗马音开关，并按 lrcFormat 写一次，避免随后被无格式写入覆盖。
      if (lyricFallback) {
        await saveLrcFile(lyricInfo, lrcPath, {
          t: settingState.setting['download.isDownloadTLrc'] || settingState.setting['download.isEmbedLyricT'],
          r: settingState.setting['download.isDownloadRLrc'] || settingState.setting['download.isEmbedLyricR'],
        }).catch((err: any) => {
          log.warn('save lrc file failed: ' + (err?.message ?? ''))
        })
      } else {
        await saveLrcFile(lyricInfo, lrcPath).catch((err: any) => {
          log.warn('save lrc file failed: ' + (err?.message ?? ''))
        })
      }
    }
    if (job.stopped) {
      if (canCleanupTarget()) {
        await removeFileByName(savePath, task.metadata.fileName)
        await unlink(task.metadata.filePath.replace(/\.[^./\\]+$/, '.lrc')).catch(() => {})
        await restoreOverwriteBackup(savePath)
      } else {
        await discardOverwriteBackup()
      }
      ownedTargetFiles.delete(task)
      return
    }
    if (lyricFallback && !settingState.setting['download.isDownloadLrc'] && lyricInfo?.lyric) {
      // 容器不支持嵌入歌词（如 raw ADTS AAC、wma）或嵌入失败时，writeMediaTags 只在临时文件旁
      // 写了 .lrc（会被 finally 清理）；这里把歌词写到成品文件旁，避免成品缺少歌词。
      // 支持嵌入的容器（mp3/flac/ogg/oga/opus/wav/m4a/m4b/m4r/ape）已嵌入标签，不再重复写侧车。
      const lyric = buildLyrics(
        lyricInfo,
        settingState.setting['download.isEmbedLyricT'],
        settingState.setting['download.isEmbedLyricR'],
      )
      if (lyric) {
        const lrcPath = task.metadata.filePath.replace(/\.[^./\\]+$/, '.lrc')
        await writeFile(lrcPath, lyric).catch((err: any) => {
          log.warn('save embedded lyric sidecar failed: ' + (err?.message ?? ''))
        })
      }
    }
    if (job.stopped) {
      if (canCleanupTarget()) {
        await removeFileByName(savePath, task.metadata.fileName)
        await unlink(task.metadata.filePath.replace(/\.[^./\\]+$/, '.lrc')).catch(() => {})
        await restoreOverwriteBackup(savePath)
      } else {
        await discardOverwriteBackup()
      }
      ownedTargetFiles.delete(task)
      return
    }

    await discardOverwriteBackup()
    setStatus(task, DOWNLOAD_STATUS.COMPLETED)
  } catch (err: any) {
    if (job.stopped || err?.code == 'DOWNLOAD_STOPPED') return
    if (isCanceledError(err)) {
      // 用户取消选择保存目录：任务并未真正开始（没有运行中的 job），必须恢复为暂停状态，
      // 否则任务永久停在“正在下载”且无法通过继续/重试恢复（F-06）。
      setStatus(task, DOWNLOAD_STATUS.PAUSE)
      toast(err.message, 'long')
      return
    }
    handleError(task, err)
  } finally {
    // 任何未走到 restore/discard 的异常路径都不要把覆盖备份留在临时目录。
    if (overwriteBackupPath) await unlink(overwriteBackupPath).catch(() => {})
    if (job.tempFilePath) {
      await unlink(job.tempFilePath).catch(() => {})
      // On web/UWP writeMediaTags may write a sidecar next to the temporary audio when the
      // container cannot embed lyrics; remove it so temp doesn't accumulate orphan .lrc files.
      // The final sidecar is written beside the finished file after copyFile above.
      await unlink(job.tempFilePath.replace(/\.[^./\\]+$/, '.lrc')).catch(() => {})
    }
    if (runningTasks.get(task.id) === job) runningTasks.delete(task.id)
    checkStartTask()
  }
}

const startTask = (task: LX.Download.ListItem): boolean => {
  const existingJob = runningTasks.get(task.id)
  if (existingJob) {
    if (!existingJob.stopped) return false
    // 旧 job 已进入复制/写成品阶段：它可能正在写目标文件或即将恢复覆盖备份。
    // 此时不能立刻启动新 job（会与旧 job 的复制/清理互相覆盖），等旧 job 的
    // finally 删除 Map 条目并再次 checkStartTask 时再启动。
    if (existingJob.copyStarted) return false
    // A paused job can still be unwinding its async cleanup. Replace its map
    // entry so resuming the task is not blocked forever; the old job's finally
    // checks identity before deleting the new entry.
    runningTasks.delete(task.id)
  }
  task.speed = ''
  setStatus(task, DOWNLOAD_STATUS.RUN)
  void handleStartTask(task)
  return true
}

/**
 * 检查并启动等待中的任务
 */
const checkStartTask = () => {
  if (!downloadState.isInitedList) return
  const maxDownloadNum = Math.max(1, Math.min(6, settingState.setting['download.maxDownloadNum'] ?? 3))
  // 已经尝试启动但被同 id 运行中任务挡住的条目，本轮不再反复命中，避免 while 死循环。
  const attemptedIds = new Set<string>()
  while (getActiveJobCount() < maxDownloadNum) {
    const task = downloadState.downloadList.find(item => item.status == DOWNLOAD_STATUS.WAITING && !attemptedIds.has(item.id))
    if (!task) break
    attemptedIds.add(task.id)
    if (!startTask(task)) continue
  }
}

/**
 * 初始化下载列表
 */
export const initDownloadList = async() => {
  if (downloadState.isInitedList) return
  const rawList = await getDownloadList()
  // 历史数据/并发创建可能留下同 id 重复任务，初始化时保留第一条，避免后续按 id 的 Map/列表错乱。
  const seenIds = new Set<string>()
  const list = rawList.filter(task => {
    if (seenIds.has(task.id)) return false
    seenIds.add(task.id)
    return true
  })
  for (const task of list) {
    if (task.status == DOWNLOAD_STATUS.RUN || task.status == DOWNLOAD_STATUS.WAITING) {
      task.status = DOWNLOAD_STATUS.PAUSE
      task.statusText = global.i18n.t('download_task_status_paused')
      task.progress = Math.min(task.progress, 99.99)
      task.speed = ''
    }
    if (task.status == DOWNLOAD_STATUS.COMPLETED) task.isComplate = true
    if (task.writeQueue == null) task.writeQueue = 0
  }
  downloadState.downloadList = list
  downloadState.isInitedList = true

  const savePath = settingState.setting['download.savePath']
  if (savePath) await setSelectedManagedFolder(savePath).catch(() => {})
  downloadActions.emitUpdate()
}

/**
 * 过滤重复任务
 */
const filterTask = (list: LX.Download.ListItem[]) => {
  const idSet = new Set(downloadState.downloadList.map(task => task.id))
  return list.filter(task => {
    if (idSet.has(task.id)) return false
    idSet.add(task.id)
    return true
  })
}

/**
 * 创建下载任务
 * @param list 要下载的歌曲
 * @param quality 下载音质
 * @param listId 歌曲所在列表id，用于按列表名分组
 */
export const createDownloadTasks = async(list: LX.Music.MusicInfoOnline[], quality: LX.Quality, listId?: string): Promise<number> => {
  if (!list.length) return 0
  if (!settingState.setting['download.enable']) {
    toast(global.i18n.t('download_disabled_tip'), 'long')
    return 0
  }

  let tasks = filterTask(list.map(musicInfo => createDownloadInfo(musicInfo, quality, listId)))
  if (!tasks.length) {
    toast(global.i18n.t('download_task_all_exists'), 'long')
    return 0
  }

  try {
    await getDownloadFolder()
  } catch (err: any) {
    if (isCanceledError(err)) toast(err.message, 'long')
    else {
      log.error('check download folder failed: ' + String(err?.stack ?? err?.message ?? ''))
      toast(global.i18n.t('download_failed_tip', { msg: err?.message ?? '' }), 'long')
    }
    return 0
  }

  // 选择目录是异步的；等待期间可能已有另一次下载写入相同任务，添加前重新过滤一次。
  tasks = filterTask(tasks)
  if (!tasks.length) {
    toast(global.i18n.t('download_task_all_exists'), 'long')
    return 0
  }
  downloadActions.addTasks(tasks, settingState.setting['list.addMusicLocationType'])
  toast(global.i18n.t('download_task_added', { num: tasks.length }), 'long')
  checkStartTask()
  return tasks.length
}

/**
 * 开始/继续下载任务
 */
export const startDownloadTasks = (list: LX.Download.ListItem[]) => {
  const maxDownloadNum = Math.max(1, Math.min(6, settingState.setting['download.maxDownloadNum'] ?? 3))
  for (const task of list) {
    switch (task.status) {
      case DOWNLOAD_STATUS.PAUSE:
      case DOWNLOAD_STATUS.ERROR:
        if (getActiveJobCount() < maxDownloadNum) {
          if (!startTask(task)) setStatus(task, DOWNLOAD_STATUS.WAITING)
        } else setStatus(task, DOWNLOAD_STATUS.WAITING)
        break
      default:
        break
    }
  }
  checkStartTask()
}

/**
 * 暂停下载任务
 */
export const pauseDownloadTasks = (list: LX.Download.ListItem[]) => {
  for (const task of list) {
    switch (task.status) {
      case DOWNLOAD_STATUS.RUN: {
        const job = runningTasks.get(task.id)
        if (job) {
          job.stopped = true
          if (job.jobId != null) stopDownload(job.jobId)
          void unlink(job.tempFilePath).catch(() => {})
        }
        setStatus(task, DOWNLOAD_STATUS.PAUSE)
        break
      }
      case DOWNLOAD_STATUS.WAITING:
      case DOWNLOAD_STATUS.ERROR:
        setStatus(task, DOWNLOAD_STATUS.PAUSE)
        break
      default:
        break
    }
  }
  checkStartTask()
}

/**
 * 移除下载任务
 * @param ids 要移除的任务Id
 */
export const removeDownloadTasks = (ids: string[]) => {
  const idSet = new Set(ids)
  for (const task of downloadState.downloadList) {
    if (!idSet.has(task.id)) continue

    const job = runningTasks.get(task.id)
    if (job) {
      job.stopped = true
      if (job.jobId != null) stopDownload(job.jobId)
      void unlink(job.tempFilePath).catch(() => {})
      // 已进入复制阶段的 job 可能仍在写目标文件：保留 Map 条目直到它的 finally 收尾，
      // 这样立即重新添加同一任务时 startTask 能看到 copyStarted 并延后启动，避免互相覆盖。
      // 并发槽位由 getActiveJobCount 按 stopped 过滤，不需要靠删除条目来释放。
      if (!job.copyStarted) runningTasks.delete(task.id)
    }

    // 只删除本任务确实写出的未完成文件；失败任务/同名冲突任务不得删除其他任务的成品。
    if (!task.isComplate && ownedTargetFiles.has(task) && task.metadata.filePath) {
      const dir = getFileDir(task.metadata.filePath)
      void removeFileByName(dir, task.metadata.fileName)
      ownedTargetFiles.delete(task)
    }
  }
  downloadActions.removeTasks(ids)
  checkStartTask()
}

/**
 * 清空已完成的下载任务
 */
export const removeCompletedTasks = () => {
  const ids = downloadState.downloadList
    .filter(task => task.isComplate || task.status == DOWNLOAD_STATUS.COMPLETED)
    .map(task => task.id)
  if (ids.length) removeDownloadTasks(ids)
}

/**
 * 重试下载任务
 */
export const retryDownloadTasks = (list: LX.Download.ListItem[]) => {
  for (const task of list) {
    if (task.status != DOWNLOAD_STATUS.ERROR) continue
    task.downloaded = 0
    task.total = 0
    task.progress = 0
    task.speed = ''
    task.metadata.url = null
    setStatus(task, DOWNLOAD_STATUS.WAITING)
  }
  checkStartTask()
}

/**
 * 单曲下载入口
 */
export const handleDownloadMusic = async(musicInfo: LX.Music.MusicInfo, quality?: LX.Quality, listId?: string) => {
  if (musicInfo.source == 'local') {
    toast(global.i18n.t('download_local_music_tip'))
    return
  }
  if (!settingState.setting['download.enable']) {
    toast(global.i18n.t('download_disabled_tip'), 'long')
    return
  }
  const onlineMusicInfo = musicInfo
  const targetQuality = quality ?? getPlayQuality(settingState.setting['player.playQuality'], onlineMusicInfo)
  await createDownloadTasks([onlineMusicInfo], targetQuality, listId)
}
