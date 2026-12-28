import { getMusicInfo } from './musicInfo'
import musicSearch from './musicSearch'

const getSongId = async(mInfo) => {
  if (mInfo.songmid != mInfo.copyrightId) return mInfo.songmid
  // resourceinfo.do only accepts the songId. New songs store songId in
  // songmid; legacy saved songs stored copyrightId there, so try the direct
  // lookup first and then resolve the current songId through search by the
  // stable copyrightId.
  let musicInfo = await getMusicInfo(mInfo.songmid).catch(() => null)
  if (musicInfo?.songmid) return musicInfo.songmid
  try {
    const result = await musicSearch.search(mInfo.name ?? '', 1, 20)
    const match = (result?.list ?? []).find(item => (
      item.copyrightId != null && String(item.copyrightId) === String(mInfo.copyrightId)
    ))
    if (match?.songmid) return match.songmid
  } catch {}
  throw new Error('获取歌曲信息失败')
}

export default getSongId
