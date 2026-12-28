import leaderboard from './leaderboard'
import lyric from './lyric'
import songList from './songList'
import musicSearch from './musicSearch'
import { apis } from '../api-source'
import hotSearch from './hotSearch'
import comment from './comment'
import tipSearch from './tipSearch'

const tx = {
  leaderboard,
  songList,
  musicSearch,
  hotSearch,
  comment,
  tipSearch,

  getMusicUrl(songInfo, type) {
    return apis('tx').getMusicUrl(songInfo, type)
  },
  getLyric(songInfo) {
    return lyric.getLyric(songInfo)
  },
  async getPic(songInfo) {
    const albumId = songInfo.albumId
    if (!albumId || albumId == '空') return Promise.reject(new Error('Pic get failed'))
    return `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumId}.jpg`
  },
  getMusicDetailPageUrl(songInfo) {
    return `https://y.qq.com/n/yqq/song/${songInfo.songmid}.html`
  },
}

export default tx
