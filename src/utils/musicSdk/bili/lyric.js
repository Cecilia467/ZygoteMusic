import { fetchText } from './request'
import { getPlayerInfo, getView } from './musicInfo'
import { selectSubtitle, subtitleToLrc } from './subtitle'

export const getLyric = async(songInfo) => {
  const bvid = String(songInfo?.bvid || songInfo?.songmid || '').trim()
  if (!bvid) return { lyric: '', tlyric: '' }
  let cid = songInfo?.cid ? String(songInfo.cid) : ''
  let aid = songInfo?.aid ? String(songInfo.aid) : ''
  let view = null
  if (!cid || !aid) {
    try {
      view = await getView(bvid)
      cid = cid || (view?.cid ? String(view.cid) : '')
      aid = aid || (view?.aid ? String(view.aid) : '')
    } catch (err) {
      console.log('bilibili view info failed:', err?.message ?? err)
      if (!cid) return { lyric: '', tlyric: '' }
    }
  }
  let subtitles = []
  if (cid) {
    try {
      const player = await getPlayerInfo({ bvid, cid, aid })
      subtitles = player?.subtitle?.subtitles ?? []
    } catch (err) {
      console.log('bilibili subtitle list failed:', err?.message ?? err)
    }
  }
  if (!subtitles.length) {
    try {
      if (!view) view = await getView(bvid)
      subtitles = view?.subtitle?.list ?? []
    } catch (err) {
      console.log('bilibili fallback subtitle list failed:', err?.message ?? err)
    }
  }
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
