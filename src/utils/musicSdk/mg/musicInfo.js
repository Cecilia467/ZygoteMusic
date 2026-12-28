import { sizeFormate, formatPlayTime } from '../../index'
import { createHttpFetch } from './utils'
import { formatSingerName } from '../utils'

const normalizeMgImg = (img) => {
  if (!img) return null
  return /^https?:/i.test(img) ? img : `http://d.musicapp.migu.cn${img}`
}

// Migu `length` may be `mm:ss` or `hh:mm:ss`; the list UI expects `mm:ss`
// (minutes are not capped at 59), so hours must be folded into minutes.
const parseMgLength = (value) => {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim())
  if (!match) return null
  const hours = match[1] ? parseInt(match[1], 10) : 0
  const minutes = parseInt(match[2], 10) + hours * 60
  return `${String(minutes).padStart(2, '0')}:${match[3]}`
}

const createGetMusicInfosTask = (ids) => {
  let list = ids
  let tasks = []
  while (list.length) {
    tasks.push(list.slice(0, 100))
    if (list.length < 100) break
    list = list.slice(100)
  }
  let url = 'https://c.musicapp.migu.cn/MIGUM2.0/v1.0/content/resourceinfo.do?resourceType=2'
  return Promise.all(tasks.map(task => createHttpFetch(url, {
    method: 'POST',
    form: {
      resourceId: task.join('|'),
    },
  }).then(data => data.resource)))
}

export const filterMusicInfoList = (rawList) => {
  let ids = new Set()
  const list = []
  rawList.forEach(item => {
    if (!item.songId || ids.has(item.songId)) return
    ids.add(item.songId)
    const types = []
    const _types = {}
    item.newRateFormats?.forEach(type => {
      let size
      switch (type.formatType) {
        case 'PQ':
          size = sizeFormate(type.size ?? type.androidSize)
          types.push({ type: '128k', size })
          _types['128k'] = {
            size,
          }
          break
        case 'HQ':
          size = sizeFormate(type.size ?? type.androidSize)
          types.push({ type: '320k', size })
          _types['320k'] = {
            size,
          }
          break
        case 'SQ':
          size = sizeFormate(type.size ?? type.androidSize)
          types.push({ type: 'flac', size })
          _types.flac = {
            size,
          }
          break
        case 'ZQ':
          size = sizeFormate(type.size ?? type.androidSize)
          types.push({ type: 'flac24bit', size })
          _types.flac24bit = {
            size,
          }
          break
      }
    })

    list.push({
      singer: formatSingerName(item.artists, 'name'),
      name: item.songName,
      albumName: item.album,
      albumId: item.albumId,
      songmid: item.songId,
      copyrightId: item.copyrightId,
      source: 'mg',
      interval: parseMgLength(item.length),
      img: item.albumImgs?.length ? normalizeMgImg(item.albumImgs[0].img) : null,
      lrc: null,
      lrcUrl: item.lrcUrl,
      mrcUrl: item.mrcUrl,
      trcUrl: item.trcUrl,
      otherSource: null,
      types,
      _types,
      typeUrl: {},
    })
  })
  return list
}

export const filterMusicInfoListV5 = (rawList) => {
  let ids = new Set()
  const list = []
  rawList.forEach(item => {
    if (!item.songId || ids.has(item.songId)) return
    ids.add(item.songId)
    const types = []
    const _types = {}
    item.audioFormats?.forEach(type => {
      let size
      switch (type.formatType) {
        case 'PQ':
          size = sizeFormate(type.size ?? type.androidSize)
          types.push({ type: '128k', size })
          _types['128k'] = {
            size,
          }
          break
        case 'HQ':
          size = sizeFormate(type.size ?? type.androidSize)
          types.push({ type: '320k', size })
          _types['320k'] = {
            size,
          }
          break
        case 'SQ':
          size = sizeFormate(type.size ?? type.androidSize)
          types.push({ type: 'flac', size })
          _types.flac = {
            size,
          }
          break
        case 'ZQ':
          size = sizeFormate(type.size ?? type.androidSize)
          types.push({ type: 'flac24bit', size })
          _types.flac24bit = {
            size,
          }
          break
      }
    })

    list.push({
      singer: formatSingerName(item.singerList, 'name'),
      name: item.songName,
      albumName: item.album,
      albumId: item.albumId,
      songmid: item.songId,
      copyrightId: item.copyrightId,
      source: 'mg',
      interval: formatPlayTime(item.duration),
      img: normalizeMgImg(item.img3 || item.img2 || item.img1),
      lrc: null,
      lrcUrl: item.lrcUrl,
      mrcUrl: item.mrcUrl,
      trcUrl: item.trcUrl,
      otherSource: null,
      types,
      _types,
      typeUrl: {},
    })
  })
  return list
}


export const getMusicInfo = async(copyrightId) => {
  return getMusicInfos([copyrightId]).then(data => data[0])
}

export const getMusicInfos = async(copyrightIds) => {
  return filterMusicInfoList(await Promise.all(createGetMusicInfosTask(copyrightIds)).then(data => data.flat()))
}
