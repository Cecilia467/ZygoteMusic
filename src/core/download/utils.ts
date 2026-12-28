import iconv from 'iconv-lite'
import { LIST_IDS } from '@/config/constant'
import listState from '@/store/list/state'
import settingState from '@/store/setting/state'
import { filterFileName } from '@/utils/common'
import { extname, mkdir, readDir, unlink, writeFile, type FileType } from '@/utils/fs'
import { buildLyrics } from '@/utils/lrcTools'
import { formatMusicName } from '@/utils/tools'

// 移植自桌面端 @common/constants 的 QUALITYS
export const qualityOrder: LX.Quality[] = ['flac24bit', 'flac', 'wav', 'ape', '320k', '192k', '128k']

const musicExtList = ['mp3', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'ape', 'wma', 'mka', 'm4b', 'm4r']
const picExtList = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']

export const maxFileNameLength = 100

/**
 * 获取歌曲可用的下载音质列表（移植自桌面端 DownloadModal）
 */
export const getAvailableQualitys = (musicInfo: LX.Music.MusicInfoOnline): LX.Music.MusicQualityType[] => {
  const allQualitys = (musicInfo.meta.qualitys ?? []).filter(quality => {
    return qualityOrder.includes(quality.type) && musicInfo.meta._qualitys[quality.type] != null
  })
  const sourceQualitys = global.lx.qualityList[musicInfo.source]
  let list = allQualitys
  if (sourceQualitys?.length) {
    const matched = allQualitys.filter(quality => sourceQualitys.includes(quality.type))
    if (matched.length) list = matched
  }
  return list.sort((a, b) => qualityOrder.indexOf(a.type) - qualityOrder.indexOf(b.type))
}

/**
 * 获取实际可下载的音质（移植自桌面端 getMusicType）
 */
export const getMusicType = (musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality): LX.Quality => {
  const sourceQualitys = global.lx.qualityList[musicInfo.source]
  if (!sourceQualitys?.length) return musicInfo.meta._qualitys[quality] ? quality : '128k'

  let targetQuality = quality
  if (!sourceQualitys.includes(targetQuality)) targetQuality = sourceQualitys[sourceQualitys.length - 1]
  const index = qualityOrder.indexOf(targetQuality)
  for (const type of index < 0 ? qualityOrder : qualityOrder.slice(index)) {
    if (musicInfo.meta._qualitys[type]) return type
  }
  return '128k'
}

/**
 * 根据音质获取默认文件扩展名（移植自桌面端 getExt）
 */
export const getExt = (quality: LX.Quality): string => {
  switch (quality) {
    case 'flac':
    case 'flac24bit':
      return 'flac'
    case 'wav':
      return 'wav'
    case 'ape':
      return 'ape'
    case '128k':
    case '192k':
    case '320k':
    default:
      return 'mp3'
  }
}

/**
 * 根据下载链接获取实际文件扩展名，获取失败时回退到音质对应的扩展名
 */
export const getFileExt = (url: string, quality: LX.Quality) => {
  const ext = extname(url.split(/[?#]/)[0]).toLowerCase()
  // Bilibili DASH audio tracks are fragmented MP4 audio-only streams. Saving
  // them as .m4a lets players and the metadata writer recognize the container.
  if (ext == 'm4s') return 'm4a'
  return musicExtList.includes(ext) ? ext : getExt(quality)
}

export const getPicExt = (url: string) => {
  let ext = extname(url.split(/[?#]/)[0]).toLowerCase()
  if (ext == 'jpeg') ext = 'jpg'
  return picExtList.includes(ext) ? ext : 'jpg'
}

export const buildFileName = (musicInfo: LX.Music.MusicInfoOnline, ext: string) => {
  const name = filterFileName(formatMusicName(
    settingState.setting['download.fileName'],
    musicInfo.name,
    musicInfo.singer,
  )).trim().substring(0, maxFileNameLength)
  return `${name || `music_${Date.now()}`}.${ext}`
}

export const createDownloadInfo = (musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality, listId?: string): LX.Download.ListItem => {
  const targetQuality = getMusicType(musicInfo, quality)
  const ext = getExt(targetQuality)
  const id = `${musicInfo.id}_${targetQuality}_${ext}`
  return {
    id,
    isComplate: false,
    status: 'waiting',
    statusText: global.i18n.t('download_task_status_waiting'),
    downloaded: 0,
    total: 0,
    progress: 0,
    speed: '',
    writeQueue: 0,
    metadata: {
      musicInfo,
      url: null,
      quality: targetQuality,
      ext,
      filePath: '',
      listId,
      fileName: buildFileName(musicInfo, ext),
    },
  }
}

/**
 * 获取任务来源列表名称
 */
export const getListName = (listId?: string) => {
  switch (listId) {
    case LIST_IDS.DEFAULT:
      return global.i18n.t('list_name_default')
    case LIST_IDS.LOVE:
      return global.i18n.t('list_name_love')
    default:
      return listState.userList.find(list => list.id == listId)?.name ?? ''
  }
}

// 缓存已创建的 SAF 子目录真实 document uri，避免重复创建目录
const savePathCache = new Map<string, string>()

/**
 * 构建歌曲保存目录，开启按列表名分组时会在下载目录下创建子目录
 */
export const buildSavePath = async(downloadInfo: LX.Download.ListItem, basePath: string) => {
  if (!settingState.setting['download.isSavePathGroupByListName']) return basePath

  let dirName = getListName(downloadInfo.metadata.listId)
  if (!dirName) dirName = global.i18n.t('list_name_default')
  dirName = filterFileName(dirName).trim().substring(0, maxFileNameLength)
  if (!dirName) return basePath

  const savePath = `${basePath.replace(/\/+$/, '')}/${dirName}`
  const cacheKey = `${basePath}\n${dirName}`
  const cachedPath = savePathCache.get(cacheKey)
  if (cachedPath) return cachedPath

  // 注意：SAF 下不能直接用 `${treeUri}/子目录` 作为后续读写路径，
  // 原生模块解析 tree uri 时只会取根目录，这里必须使用 mkdir 返回的真实 document uri
  const dirInfo = await mkdir(savePath).catch(() => null)
  if (dirInfo?.path) {
    savePathCache.set(cacheKey, dirInfo.path)
    return dirInfo.path
  }
  // mkdir 失败（瞬时错误/权限）时不能把不可用的回退路径写进缓存，否则后续下载
  // 永远不再尝试创建目录，直到应用重启。本次先返回回退路径，下次重新 mkdir。
  return savePath
}

export const getFileByName = async(folder: string, fileName: string) => {
  try {
    const files: FileType[] = await readDir(folder)
    return files.find((file: FileType) => file.name == fileName && file.isFile) ?? null
  } catch {
    return null
  }
}

export const removeFileByName = async(folder: string, fileName: string) => {
  const file = await getFileByName(folder, fileName)
  if (!file?.path) return
  await unlink(file.path).catch(() => {})
}

/**
 * 获取文件所在目录
 */
export const getFileDir = (filePath: string) => {
  const index = filePath.lastIndexOf('/')
  return index < 0 ? '' : filePath.substring(0, index)
}

/**
 * 保存歌词文件
 * @param lrcData 歌词数据
 * @param filePath 歌词文件保存路径
 */
export const saveLrcFile = async(lrcData: LX.Music.LyricInfo, filePath: string, flags?: { t: boolean, r: boolean }) => {
  const setting = settingState.setting
  const lrc = buildLyrics(
    lrcData,
    flags ? flags.t : setting['download.isDownloadTLrc'],
    flags ? flags.r : setting['download.isDownloadRLrc'],
  )
  if (!lrc) return
  switch (setting['download.lrcFormat']) {
    case 'gbk': {
      await writeFile(filePath, iconv.encode(lrc, 'gbk', { addBOM: true }).toString('base64'), 'base64')
      break
    }
    case 'utf8':
    default:
      await writeFile(filePath, `\ufeff${lrc}`, 'utf8')
      break
  }
}
