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
import { writeLyric, writeMetadata, writePic } from '@/utils/localMediaMetadata'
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
}

const runningTasks = new Map<string, DownloadJob>()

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
      })
    } catch {}
  }
  return getMusicUrl({
    musicInfo,
    quality: task.metadata.quality,
    isRefresh,
    allowToggleSource: settingState.setting['download.isUseOtherSource'],
  })
}

/**
 * 根据链接更新文件扩展名与文件名
 */
const updateFileInfoByUrl = (task: LX.Download.ListItem, url: string) => {
  const ext = getFileExt(url, task.metadata.quality)
  if (ext == task.metadata.ext) return
  task.metadata.ext = ext
  task.metadata.fileName = buildFileName(task.metadata.musicInfo, ext)
}

/**
 * 检查目标文件是否已存在，按设置决定跳过或覆盖
 * @returns 是否应继续下载
 */
const checkExistFile = async(task: LX.Download.ListItem, savePath: string) => {
  const existFile = await getFileByName(savePath, task.metadata.fileName)
  if (!existFile) return true
  if (settingState.setting['download.skipExistFile']) {
    setStatus(task, DOWNLOAD_STATUS.ERROR, global.i18n.t('download_status_error_check_path_exist'))
    return false
  }
  await unlink(existFile.path)
  return true
}

const downloadPic = async(musicInfo: LX.Music.MusicInfoOnline) => {
  const picUrl = musicInfo.meta.picUrl ?? await getPicUrl({
    musicInfo,
    isRefresh: false,
    allowToggleSource: settingState.setting['download.isUseOtherSource'],
  })
  if (!picUrl) return null

  await mkdir(downloadTempDir).catch(() => {})
  const picPath = `${downloadTempDir}/pic_${Date.now()}_${Math.random().toString(36).substring(2)}.${getPicExt(picUrl)}`
  try {
    const result = await downloadFile(picUrl, picPath, {
      connectionTimeout: 20000,
      readTimeout: 30000,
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

/**
 * 写入歌曲元数据、封面、歌词
 */
const embedMeta = async(tempFilePath: string, task: LX.Download.ListItem, lyricInfo: LX.Player.LyricInfo | null) => {
  const setting = settingState.setting
  const musicInfo = task.metadata.musicInfo

  await writeMetadata(tempFilePath, {
    name: musicInfo.name,
    singer: musicInfo.singer.replace(/、/g, ';'),
    albumName: musicInfo.meta.albumName,
  }).catch((err: any) => {
    log.warn('write metadata failed: ' + (err?.message ?? ''))
  })

  if (setting['download.isEmbedPic']) {
    let picPath: string | null = null
    try {
      picPath = await downloadPic(musicInfo)
      if (picPath) {
        await writePic(tempFilePath, picPath).catch((err: any) => {
          log.warn('write pic failed: ' + (err?.message ?? ''))
        })
      }
    } catch (err: any) {
      log.warn('download pic failed: ' + (err?.message ?? ''))
    } finally {
      if (picPath) await unlink(picPath).catch(() => {})
    }
  }

  if (setting['download.isEmbedLyric'] && lyricInfo?.lyric) {
    const lyric = buildLyrics(
      lyricInfo,
      setting['download.isEmbedLyricT'],
      setting['download.isEmbedLyricR'],
    )
    if (lyric) {
      await writeLyric(tempFilePath, lyric).catch((err: any) => {
        log.warn('write lyric failed: ' + (err?.message ?? ''))
      })
    }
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
    let lastTime = Date.now()
    let lastBytes = 0
    const result = downloadFile(task.metadata.url!, tempFilePath, {
      connectionTimeout: 20000,
      readTimeout: 60000,
      progressInterval: 500,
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
  let retryNum = 0
  while (true) {
    try {
      await startDownload(task, job, tempFilePath)
      return
    } catch (err: any) {
      if (job.stopped || err?.code == 'DOWNLOAD_STOPPED') throw err

      await unlink(tempFilePath).catch(() => {})
      retryNum++
      if (retryNum > maxRetryNum) throw err

      setStatusText(task, global.i18n.t('download_status_error_refresh_url'))
      const url = await getTaskUrl(task, true).catch(() => '')
      if (!url) throw err
      task.metadata.url = url
      updateFileInfoByUrl(task, url)
    }
  }
}

const handleStartTask = async(task: LX.Download.ListItem) => {
  const job: DownloadJob = {
    task,
    jobId: null,
    stopped: false,
    tempFilePath: '',
  }
  runningTasks.set(task.id, job)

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
    emitUpdateThrottle()

    if (!await checkExistFile(task, savePath)) return
    if (job.stopped) return

    await mkdir(downloadTempDir).catch(() => {})
    const tempFilePath = `${downloadTempDir}/${Date.now()}_${Math.random().toString(36).substring(2)}.${task.metadata.ext}`
    job.tempFilePath = tempFilePath

    // 与桌面端保持一致：真正开始下载后将状态文案从“获取链接/开始下载”切换为“正在下载”
    setStatus(task, DOWNLOAD_STATUS.RUN)
    await downloadToTemp(task, job, tempFilePath)
    if (job.stopped) return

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
    // 与桌面端保持一致：APE 文件跳过元数据写入，避免写坏文件
    if (task.metadata.quality != 'ape') {
      await embedMeta(tempFilePath, task, lyricInfo)
    }
    if (job.stopped) return

    // 下载期间可能有其他同名任务已经完成，写文件前再检查一次
    if (!await checkExistFile(task, savePath)) return
    if (job.stopped) return

    try {
      await copyFile(tempFilePath, task.metadata.filePath)
    } catch (err) {
      await removeFileByName(savePath, task.metadata.fileName)
      throw err
    }

    if (settingState.setting['download.isDownloadLrc'] && lyricInfo?.lyric) {
      const lrcPath = task.metadata.filePath.replace(/\.[^./\\]+$/, '.lrc')
      await saveLrcFile(lyricInfo, lrcPath).catch((err: any) => {
        log.warn('save lrc file failed: ' + (err?.message ?? ''))
      })
    }
    const finishedExt = task.metadata.filePath.split('.').pop()?.toLowerCase() ?? ''
    if (Platform.OS === 'web' && finishedExt !== 'mp3' && finishedExt !== 'flac' && settingState.setting['download.isEmbedLyric'] && lyricInfo?.lyric) {
      // MP3/FLAC lyrics are embedded into the audio tags by writeLyric. Other
      // containers still get an .lrc sidecar beside the finished file instead
      // of leaving it next to the temporary audio (which is deleted below).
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

    setStatus(task, DOWNLOAD_STATUS.COMPLETED)
  } catch (err: any) {
    if (job.stopped || err?.code == 'DOWNLOAD_STOPPED' || isCanceledError(err)) return
    handleError(task, err)
  } finally {
    if (job.tempFilePath) {
      await unlink(job.tempFilePath).catch(() => {})
      // On web/UWP writeLyric writes a sidecar next to the temporary audio;
      // remove it so temp doesn't accumulate orphan .lrc files.
      await unlink(job.tempFilePath.replace(/\.[^./\\]+$/, '.lrc')).catch(() => {})
    }
    if (runningTasks.get(task.id) === job) runningTasks.delete(task.id)
    checkStartTask()
  }
}

const startTask = (task: LX.Download.ListItem) => {
  if (runningTasks.has(task.id)) return
  task.speed = ''
  setStatus(task, DOWNLOAD_STATUS.RUN)
  void handleStartTask(task)
}

/**
 * 检查并启动等待中的任务
 */
const checkStartTask = () => {
  if (!downloadState.isInitedList) return
  const maxDownloadNum = Math.max(1, Math.min(6, settingState.setting['download.maxDownloadNum'] ?? 3))
  while (runningTasks.size < maxDownloadNum) {
    const task = downloadState.downloadList.find(item => item.status == DOWNLOAD_STATUS.WAITING)
    if (!task) break
    startTask(task)
  }
}

/**
 * 初始化下载列表
 */
export const initDownloadList = async() => {
  if (downloadState.isInitedList) return
  const list = await getDownloadList()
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

  const tasks = filterTask(list.map(musicInfo => createDownloadInfo(musicInfo, quality, listId)))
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

  downloadActions.addTasks(tasks, settingState.setting['list.addMusicLocationType'])
  toast(global.i18n.t('download_task_added', { num: tasks.length }), 'long')
  checkStartTask()
  return tasks.length
}

/**
 * 开始/继续下载任务
 */
export const startDownloadTasks = (list: LX.Download.ListItem[]) => {
  for (const task of list) {
    switch (task.status) {
      case DOWNLOAD_STATUS.PAUSE:
      case DOWNLOAD_STATUS.ERROR:
        if (runningTasks.size < settingState.setting['download.maxDownloadNum']) startTask(task)
        else setStatus(task, DOWNLOAD_STATUS.WAITING)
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
      runningTasks.delete(task.id)
    }

    // 删除未下载完成的残留文件
    if (!task.isComplate && task.downloaded > 1024 && task.metadata.filePath) {
      const dir = getFileDir(task.metadata.filePath)
      void removeFileByName(dir, task.metadata.fileName)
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
