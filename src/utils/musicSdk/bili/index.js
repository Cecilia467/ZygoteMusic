import musicSearch from './musicSearch'
import hotSearch from './hotSearch'
import { getView } from './musicInfo'
import { resolveBiliAudio } from './playurl'
import { getLyric } from './lyric'
import { normalizeImageUrl } from './util'

const getBvid = (songInfo) => String(songInfo?.bvid ?? songInfo?.songmid ?? '').trim()

const bili = {
  musicSearch,
  hotSearch,
  comment: {
    getComment() {
      return Promise.reject(new Error('bilibili comments are not supported'))
    },
    getHotComment() {
      return Promise.reject(new Error('bilibili comments are not supported'))
    },
  },
  getMusicUrl(songInfo, type, options) {
    return {
      promise: resolveBiliAudio(songInfo, type, options),
    }
  },
  getPic(songInfo) {
    const img = normalizeImageUrl(songInfo?.img)
    if (img) return Promise.resolve(img)
    const bvid = getBvid(songInfo)
    if (!bvid) return Promise.reject(new Error('bilibili bvid missing'))
    return getView(bvid).then(info => normalizeImageUrl(info?.pic))
  },
  getLyric(songInfo) {
    return {
      promise: getLyric(songInfo),
    }
  },
  getMusicInfo(songInfo) {
    return getView(getBvid(songInfo))
  },
  getMusicDetailPageUrl(songInfo) {
    return `https://www.bilibili.com/video/${getBvid(songInfo)}`
  },
}

export default bili
