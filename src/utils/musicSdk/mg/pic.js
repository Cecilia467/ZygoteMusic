import { getMusicInfo } from './musicInfo'

export default {
  async getPic(songInfo) {
    const info = await getMusicInfo(songInfo.songmid)
    if (!info?.img) throw new Error('Pic get failed')
    return info.img
  },
}
