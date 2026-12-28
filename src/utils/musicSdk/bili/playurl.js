import { fetchJson, fetchText } from './request'
import { getView } from './musicInfo'
import { normalizeMediaUrl } from './util'
import { parseM3u8, selectM3u8Audio, resolveUrl } from './m3u8'

const audioFrom = (value, list) => {
  if (!value) return
  for (const item of Array.isArray(value) ? value : [value]) {
    const url = normalizeMediaUrl(item?.baseUrl ?? item?.base_url ?? '')
    if (!url) continue
    list.push({
      url,
      id: item.id,
      bandwidth: Number(item.bandwidth) || 0,
      codecs: item.codecs ?? '',
      mimeType: item.mimeType ?? item.mime_type ?? '',
    })
  }
}

/** Pick the highest-bandwidth audio-only DASH track. Video tracks are never considered. */
export const pickDashAudio = (data) => {
  const dash = data?.dash
  if (!dash) return null
  const list = []
  audioFrom(dash.flac?.audio, list)
  audioFrom(dash.dolby?.audio, list)
  audioFrom(dash.audio, list)
  if (!list.length) return null
  list.sort((a, b) => b.bandwidth - a.bandwidth)
  return list[0]
}

export const resolveM3u8Audio = async(url, depth = 0) => {
  if (depth > 3) throw new Error('bilibili m3u8 playlist is too deep')
  const text = await fetchText(url)
  const playlist = parseM3u8(typeof text === 'string' ? text : '', url)
  if (!playlist.isMaster) {
    if (!playlist.segments.length) throw new Error('bilibili m3u8 has no audio segments')
    return { url, audioOnly: true, segments: playlist.segments, map: playlist.map, format: 'hls' }
  }
  const choice = selectM3u8Audio({ ...playlist, url })
  if (!choice?.url) throw new Error('bilibili m3u8 has no audio variant')
  if (!choice.audioOnly) {
    // Muxed variants contain video. Keep it only as a last-resort playback URL;
    // downloads reject non-audio-only streams before writing a file.
    return { url: choice.url, audioOnly: false, format: 'hls' }
  }
  const media = await resolveM3u8Audio(resolveUrl(url, choice.url), depth + 1)
  return media
}

export const resolveBiliAudio = async(songInfo) => {
  const bvid = String(songInfo?.bvid ?? songInfo?.songmid ?? '').trim()
  if (!bvid) throw new Error('bilibili bvid missing')
  const view = await getView(bvid)
  const cid = songInfo?.cid || view.cid
  const aid = songInfo?.aid || view.aid
  if (!cid) throw new Error('bilibili cid missing')
  const params = [
    `bvid=${encodeURIComponent(bvid)}`,
    `cid=${encodeURIComponent(cid)}`,
    `aid=${encodeURIComponent(aid ?? '')}`,
    'fnval=4048',
    'fnver=0',
    'fourk=1',
    'platform=pc',
    'high_quality=1',
  ]
  const body = await fetchJson(`https://api.bilibili.com/x/player/playurl?${params.join('&')}`)
  if (body?.code !== 0 || !body.data) throw new Error(body?.message || 'bilibili playurl failed')
  const audio = pickDashAudio(body.data)
  if (audio) {
    return {
      url: audio.url,
      type: '128k',
      format: 'dash',
      audioOnly: true,
      id: audio.id,
      bandwidth: audio.bandwidth,
      codecs: audio.codecs,
    }
  }
  // Some endpoints return an HLS playlist instead of DASH. Resolve it to the
  // audio rendition; never select a video stream.
  const durl = Array.isArray(body.data.durl) ? body.data.durl : []
  const m3u8 = durl.map(item => normalizeMediaUrl(item?.url ?? '')).find(url => /\.m3u8(?:[?#]|$)/i.test(url))
  if (m3u8) return resolveM3u8Audio(m3u8)
  throw new Error('bilibili video has no audio-only stream')
}
