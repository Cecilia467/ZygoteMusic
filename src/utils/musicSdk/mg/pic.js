import { getMusicInfo } from './musicInfo'
import getSongId from './songId'

export default {
  async getPic(songInfo) {
    let info = await getMusicInfo(songInfo.songmid).catch(() => null)
    if (!info) {
      const songId = await getSongId(songInfo).catch(() => null)
      if (songId && songId !== songInfo.songmid) info = await getMusicInfo(songId).catch(() => null)
    }
    if (!info?.img) throw new Error('Pic get failed')
    return info.img
  },
}
