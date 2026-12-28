import musicSearch from './musicSearch'
import userSearch from './userSearch'
import hotSearch from './hotSearch'
import { getView } from './musicInfo'
import { resolveBiliAudio } from './playurl'
import { getLyric } from './lyric'
import { normalizeImageUrl } from './util'

const getBvid = (songInfo) => String(songInfo?.bvid || songInfo?.songmid || '').trim()

const bili = {
  musicSearch,
  userSearch,
  hotSearch,
  // Bilibili has no search-suggestion endpoint; keep the shape expected by the
  // shared TipList so selecting this source never throws on `tipSearch.search`.
  tipSearch: {
    async search() { return [] },
    cancelTipSearch() {},
  },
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
    return getView(bvid).then(info => {
      const pic = normalizeImageUrl(info?.pic)
      if (!pic) return Promise.reject(new Error('bilibili cover missing'))
      return pic
    })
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
    const bvid = getBvid(songInfo)
    return bvid ? `https://www.bilibili.com/video/${bvid}` : ''
  },
}

export default bili
