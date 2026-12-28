import { dateFormat } from './common'
import he from 'he'

export { tranditionalize as langS2T } from '@/utils/simplify-chinese-main'

export * from './common'

// https://stackoverflow.com/a/53387532
export function compareVer(currentVer: string, targetVer: string): -1 | 0 | 1 {
  // treat non-numerical characters as lower version
  // replacing them with a negative number based on charcode of each character
  const fix = (s: string) => `.${s.toLowerCase().charCodeAt(0) - 2147483647}.`

  // Build metadata (`+...`) and a leading `v` do not affect precedence.
  const normalize = (ver: string) => ('' + ver).trim().replace(/^v/i, '').split('+')[0]
  const currentVerArr: Array<string | number> = normalize(currentVer).replace(/[^0-9.]/g, fix).split('.')
  const targetVerArr: Array<string | number> = normalize(targetVer).replace(/[^0-9.]/g, fix).split('.')
  let c = Math.max(currentVerArr.length, targetVerArr.length)
  for (let i = 0; i < c; i++) {
    // convert to integer the most efficient way
    currentVerArr[i] = ~~currentVerArr[i]
    targetVerArr[i] = ~~targetVerArr[i]
    if (currentVerArr[i] > targetVerArr[i]) return 1
    else if (currentVerArr[i] < targetVerArr[i]) return -1
  }
  return 0
}


export const toNewMusicInfo = (oldMusicInfo: any): LX.Music.MusicInfo => {
  const meta: Record<string, any> = {
    songId: oldMusicInfo.songmid, // 歌曲ID，local为文件路径
    albumName: oldMusicInfo.albumName, // 歌曲专辑名称
    picUrl: oldMusicInfo.img, // 歌曲图片链接
  }
  const newInfo = {
    id: `${oldMusicInfo.source as string}_${oldMusicInfo.songmid as string}`,
    name: oldMusicInfo.name,
    singer: oldMusicInfo.singer,
    source: oldMusicInfo.source,
    interval: oldMusicInfo.interval,
    meta: meta as LX.Music.MusicInfoOnline['meta'],
  }

  if (oldMusicInfo.source == 'local') {
    // An empty string is a missing path too: some old exports contain
    // `filePath: ''` while songmid still holds the real path. `??` would keep
    // the empty value, making the new id empty and dropping the song in
    // filterMusicList().
    meta.filePath = oldMusicInfo.filePath || oldMusicInfo.songmid || ''
    meta.ext = oldMusicInfo.ext ?? /\.(\w+)$/.exec(meta.filePath as string)?.[1] ?? ''
    // Current local songs use the file path as their id (buildLocalMusicInfo /
    // buildLocalMusicInfoByFilePath). Keep imported/migrated local songs on the
    // same id so duplicate checks and lyric/url caches match existing entries.
    newInfo.id = meta.filePath as string
  } else {
    // 旧版/导入数据可能缺少音质字段；拷贝一份，避免转换时修改原始数据
    const qualitys = Array.isArray(oldMusicInfo.types) ? oldMusicInfo.types.map((quality: any) => ({ ...quality })) : []
    const _qualitys = oldMusicInfo._types && typeof oldMusicInfo._types == 'object' ? { ...oldMusicInfo._types } : {}
    meta.qualitys = qualitys
    meta._qualitys = _qualitys
    meta.albumId = oldMusicInfo.albumId
    if (_qualitys.flac32bit && !_qualitys.flac24bit) {
      _qualitys.flac24bit = _qualitys.flac32bit
      delete _qualitys.flac32bit

      meta.qualitys = qualitys.map((quality: any) => {
        if (quality.type == 'flac32bit') quality.type = 'flac24bit'
        return quality
      })
    }

    switch (oldMusicInfo.source) {
      case 'kg':
        meta.hash = oldMusicInfo.hash
        newInfo.id = oldMusicInfo.songmid + '_' + oldMusicInfo.hash
        break
      case 'tx':
        meta.strMediaMid = oldMusicInfo.strMediaMid
        meta.albumMid = oldMusicInfo.albumMid
        meta.id = oldMusicInfo.songId
        break
      case 'mg':
        meta.copyrightId = oldMusicInfo.copyrightId
        meta.lrcUrl = oldMusicInfo.lrcUrl
        meta.mrcUrl = oldMusicInfo.mrcUrl
        meta.trcUrl = oldMusicInfo.trcUrl
        break
      case 'bili':
        meta.bvid = oldMusicInfo.bvid ?? oldMusicInfo.songmid
        meta.cid = oldMusicInfo.cid
        meta.aid = oldMusicInfo.aid
        meta.desc = oldMusicInfo.desc
        break
    }
  }

  return newInfo
}

export const toOldMusicInfo = (minfo: LX.Music.MusicInfo): any => {
  const oInfo: Record<string, any> = {
    name: minfo.name,
    singer: minfo.singer,
    source: minfo.source,
    songmid: minfo.meta.songId,
    interval: minfo.interval,
    albumName: minfo.meta.albumName,
    img: minfo.meta.picUrl ?? '',
    typeUrl: {},
  }
  if (minfo.source == 'local') {
    oInfo.filePath = minfo.meta.filePath
    oInfo.ext = minfo.meta.ext
    oInfo.albumId = ''
    oInfo.types = []
    oInfo._types = {}
  } else {
    oInfo.albumId = minfo.meta.albumId
    oInfo.types = minfo.meta.qualitys
    oInfo._types = minfo.meta._qualitys

    switch (minfo.source) {
      case 'kg':
        oInfo.hash = minfo.meta.hash
        break
      case 'tx':
        oInfo.strMediaMid = minfo.meta.strMediaMid
        oInfo.albumMid = minfo.meta.albumMid
        oInfo.songId = minfo.meta.id
        break
      case 'mg':
        oInfo.copyrightId = minfo.meta.copyrightId
        oInfo.lrcUrl = minfo.meta.lrcUrl
        oInfo.mrcUrl = minfo.meta.mrcUrl
        oInfo.trcUrl = minfo.meta.trcUrl
        break
      case 'bili':
        oInfo.bvid = minfo.meta.bvid ?? minfo.meta.songId
        oInfo.cid = minfo.meta.cid
        oInfo.aid = minfo.meta.aid
        oInfo.desc = minfo.meta.desc
        break
    }
  }

  return oInfo
}

/**
 * 修复2.0.0-dev.8之前的新列表数据音质
 * @param musicInfo
 */
export const fixNewMusicInfoQuality = (musicInfo: LX.Music.MusicInfo) => {
  if (musicInfo.source == 'local') {
    // Local songs are identified by their file path (buildLocalMusicInfo /
    // buildLocalMusicInfoByFilePath). Old v2 data may still carry the legacy
    // `local_<path>` id; normalize it here so imports/overwrites use the same
    // key as newly added local files.
    if (musicInfo.meta?.filePath && musicInfo.id !== musicInfo.meta.filePath) {
      musicInfo.id = musicInfo.meta.filePath
    }
    return musicInfo
  }

  // 旧版/导入数据可能缺少音质字段，避免直接解引用导致导入中断
  // 旧数据里的 flac32bit 已不在 LX.Quality 类型中，这里按历史键单独处理
  const qualitys = musicInfo.meta._qualitys as Record<string, { size: string | null } | undefined>
  if (!Array.isArray(musicInfo.meta.qualitys)) musicInfo.meta.qualitys = []
  // Older/partial backups may omit meta.songId; playback resolves the provider
  // id from it. Derive it from the standard `<source>_<songmid>[_<hash>]` id.
  if (musicInfo.meta.songId == null || String(musicInfo.meta.songId).trim() === '') {
    const id = String(musicInfo.id ?? '')
    const prefix = `${musicInfo.source}_`
    let songId = id.startsWith(prefix) ? id.slice(prefix.length) : id
    const hash = (musicInfo.meta as { hash?: string }).hash
    if (musicInfo.source === 'kg' && hash && songId.endsWith(`_${hash}`)) songId = songId.slice(0, -(hash.length + 1))
    musicInfo.meta.songId = songId
  }
  const legacyFlac32bit = qualitys?.flac32bit
  if (legacyFlac32bit && !qualitys.flac24bit) {
    qualitys.flac24bit = legacyFlac32bit
    delete qualitys.flac32bit

    if (Array.isArray(musicInfo.meta.qualitys)) {
      musicInfo.meta.qualitys = musicInfo.meta.qualitys.map(quality => {
        if ((quality.type as string) == 'flac32bit') quality.type = 'flac24bit'
        return quality
      })
    }
  }

  return musicInfo
}


export const filterMusicList = <T extends LX.Music.MusicInfo>(list: T[]): T[] => {
  const ids = new Set<string>()
  return list.filter(s => {
    if (!s.id || ids.has(s.id) || !s.name) return false
    if (s.singer == null) s.singer = ''
    ids.add(s.id)
    return true
  })
}


export const deduplicationList = <T extends LX.Music.MusicInfo>(list: T[]): T[] => {
  const ids = new Set<string>()
  return list.filter(s => {
    if (ids.has(s.id)) return false
    ids.add(s.id)
    return true
  })
}


/**
 * 时间格式化
 */
export const dateFormat2 = (time: number): string => {
  // A clock skew can make server timestamps slightly newer than Date.now();
  // never render a negative "N seconds ago".
  let differ = Math.max(0, Math.trunc((Date.now() - time) / 1000))
  if (differ < 60) {
    return global.i18n.t('date_format_second', { num: differ })
  } else if (differ < 3600) {
    return global.i18n.t('date_format_minute', { num: Math.trunc(differ / 60) })
  } else if (differ < 86400) {
    return global.i18n.t('date_format_hour', { num: Math.trunc(differ / 3600) })
  } else {
    return dateFormat(time)
  }
}

/**
 * 格式化播放数量
 * @param {*} num 数字
 */
export const formatPlayCount = (num: number): string => {
  const value = Number(num)
  if (!Number.isFinite(value) || value < 0) return '0'
  if (value >= 100000000) return `${Math.trunc(value / 10000000) / 10}亿`
  if (value >= 10000) return `${Math.trunc(value / 1000) / 10}万`
  return String(value)
}

export const decodeName = (str: string | null = '') => {
  if (!str) return ''
  return he.decode(str)
}
