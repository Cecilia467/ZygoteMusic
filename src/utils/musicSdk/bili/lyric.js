import { fetchText } from './request'
import { getPlayerInfo, getView } from './musicInfo'
import { selectSubtitle, subtitleToLrc } from './subtitle'

export const getLyric = async(songInfo) => {
  const bvid = String(songInfo?.bvid ?? songInfo?.songmid ?? '').trim()
  if (!bvid) return { lyric: '', tlyric: '' }
  const view = await getView(bvid)
  let subtitles = []
  try {
    const player = await getPlayerInfo({ bvid, cid: view.cid, aid: view.aid })
    subtitles = player?.subtitle?.subtitles ?? []
  } catch (err) {
    console.log('bilibili subtitle list failed:', err?.message ?? err)
  }
  if (!subtitles.length) subtitles = view?.subtitle?.list ?? []
  const chosen = selectSubtitle(subtitles, global.i18n?.locale ?? 'zh_cn')
  if (!chosen) return { lyric: '', tlyric: '' }
  let url = String(chosen.subtitle_url ?? '').trim()
  if (!url) return { lyric: '', tlyric: '' }
  if (url.startsWith('//')) url = `https:${url}`
  const raw = await fetchText(url)
  let data = raw
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw)
    } catch {
      return { lyric: '', tlyric: '' }
    }
  }
  return { lyric: subtitleToLrc(data), tlyric: '' }
}
